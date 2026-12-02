"""Refresh the offline snapshot the app falls back to when the SIIM server cannot be reached
(the hackathon key expires Dec 2, 2026 at 6 PM CT; uploads are wiped nightly).

    uv run python -m protocoliq.snapshot            # FHIR records + image lists, thumbnails and pixel data
    uv run python -m protocoliq.snapshot --plan     # only count what would be fetched
    uv run python -m protocoliq.snapshot --proposals  # save a fallback proposal per demo order (one model call each)

FHIR: every patient who has a CT order (record, kidney labs, reports) -> data/fhir_cache/.
DICOM: their studies, series and thumbnails, and the pixel data of every series up to MAX_FRAMES images
-> data/dicom_cache/.

The host limits the size of an upload, so scripts/deploy.sh ships data/dicom_snapshot/: every study list,
series description, thumbnail, report and colour image, plus the pixel data of as many whole series as fit
in SHIP_BYTES (CT first). The deployed app fetches the rest itself after it starts (`warm_images`), while
the key still works, and keeps it on its own disk.
"""

from __future__ import annotations

import sys
from concurrent.futures import ThreadPoolExecutor

MAX_FRAMES = 80  # per series; longer stacks keep their thumbnail and metadata only
MAX_STITCH = 1  # whole-slide and photo series: first image only
SHIP_BYTES = 62_000_000  # grayscale pixel data shipped with a deploy (the upload must stay under the host's limit)


def image_jobs(patients: dict) -> tuple[list[tuple], int]:
    """Everything the viewer can ask for, as ("thumb"|"gray"|"color", study, series, instance, frame, slope,
    intercept, modality) jobs, one series after another. -> (jobs, number of image series)."""
    from protocoliq import imaging, server

    jobs: list[tuple] = []
    series_n = 0
    for pid, p in patients.items():
        try:
            studies = server._patient_studies(p)
        except Exception as e:  # noqa: BLE001
            print(f"  ! studies for {pid}: {e}")
            continue
        for st in studies:
            for se in st["series"]:
                if not se["image"]:
                    continue
                series_n += 1
                try:
                    meta = imaging.series_meta(st["uid"], se["uid"])
                except Exception as e:  # noqa: BLE001 - e.g. a document filed under an image modality
                    print(f"  ! {p.display_name} {se['modality']} {se['description']}: {e}")
                    continue
                jobs.append(("thumb", st["uid"], se["uid"], None, None, None, None, se["modality"]))
                slices = meta["slices"]
                if meta["kind"] == "color":
                    slices = slices[:MAX_STITCH] if not meta.get("document") else slices
                elif len(slices) > MAX_FRAMES:
                    continue
                jobs += [(meta["kind"], st["uid"], se["uid"], sl["instance"], sl["frame"], sl["slope"], sl["intercept"], se["modality"]) for sl in slices]
    return jobs, series_n


def _fetch(job) -> int:
    from protocoliq import imaging

    try:
        if job[0] == "thumb":
            imaging.series_thumb(job[1], job[2])
        elif job[0] == "gray":
            imaging.gray_frame(job[1], job[2], job[3], job[4], float(job[5]), float(job[6]))
        else:
            imaging.color_frame(job[1], job[2], job[3], job[4])
        return 1
    except Exception as e:  # noqa: BLE001
        print(f"  ! {job[0]} {job[2][-12:]}: {str(e)[:80]}")
        return 0


def _slot_of(job):
    from protocoliq import imaging

    if job[0] == "thumb":
        return imaging._slot("thumb", job[1], job[2])
    if job[0] == "gray":
        return imaging._slot("gray", job[1], job[2], job[3], job[4], float(job[5]), float(job[6]))
    return imaging._slot("color", job[1], job[2], job[3], job[4])


def ship(jobs: list[tuple]) -> None:
    """Build data/dicom_snapshot/ (what a deploy uploads) from data/dicom_cache/."""
    import shutil

    from protocoliq import imaging

    out = imaging.CACHE.with_name("dicom_snapshot")
    shutil.rmtree(out, ignore_errors=True)
    for kind in ("studies", "meta", "thumb", "pdf", "color"):  # small: all of it
        if (imaging.CACHE / kind).is_dir():
            shutil.copytree(imaging.CACHE / kind, out / kind)
    by_series: dict[tuple, list] = {}
    for j in jobs:
        if j[0] == "gray":
            by_series.setdefault((j[1], j[2], j[7]), []).append(_slot_of(j))
    rank = {"CT": 0, "MR": 1}
    spent = kept = 0
    (out / "gray").mkdir(parents=True, exist_ok=True)
    for (_st, _se, _mod), files in sorted(by_series.items(), key=lambda kv: (rank.get(kv[0][2], 2), len(kv[1]))):
        files = [f for f in files if f.exists()]
        size = sum(f.stat().st_size for f in files)
        if not files or spent + size > SHIP_BYTES:
            continue
        for f in files:
            shutil.copy2(f, out / "gray" / f.name)
        spent += size
        kept += 1
    total = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    print(f"ship: {kept}/{len(by_series)} grayscale series with pixel data, {total / 1e6:.0f} MB in {out}")


def warm_images(pause: float = 0.35) -> None:
    """Run by the deployed app after it starts: fetch whatever the shipped snapshot left out, slowly, so the
    viewer keeps working on every study after the key expires. Does nothing once the key is refused."""
    import time

    from protocoliq import server, siim

    patients = {}
    for pid in sorted({o.patient_id for o in server.all_orders() if not o.patient_id.startswith("ext-")}):
        hit = server._patient_cache.get(pid)
        if hit:
            patients[pid] = hit[1]
    jobs, _ = image_jobs(patients)
    todo = [j for j in jobs if not _slot_of(j).exists()]
    done = 0
    for j in todo:
        if siim.denied():
            break
        done += _fetch(j)
        time.sleep(pause)  # leave the request budget to people using the app
    print(f"image snapshot: fetched {done} of {len(todo)} missing images ({len(jobs) - len(todo)} were shipped)")


def main(plan_only: bool = False) -> None:
    from protocoliq import imaging, server
    from protocoliq.fhir.seed import seed

    if not plan_only:
        print(f"seeded {len(seed(server.fhir))} FHIR resources (so the snapshot has today's worklist)")
    pids = sorted({o.patient_id for o in server.all_orders() if not o.patient_id.startswith("ext-")})
    patients = {}
    for pid in pids:
        try:
            patients[pid] = server.build_patient_summary(server.fhir, pid)
            if not plan_only:
                server._labs(pid)
                server._reports(pid)
        except Exception as e:  # noqa: BLE001
            print(f"  ! {pid}: {e}")
    print(f"FHIR: {len(patients)}/{len(pids)} patient records")

    jobs, series_n = image_jobs(patients)
    frames = sum(1 for j in jobs if j[0] != "thumb")
    print(f"DICOM: {series_n} image series, {len(jobs) - frames} thumbnails, {frames} images to keep")
    if plan_only:
        return
    with ThreadPoolExecutor(max_workers=4) as pool:
        ok = sum(pool.map(_fetch, jobs))
    size = sum(f.stat().st_size for f in imaging.CACHE.rglob("*") if f.is_file())
    print(f"DICOM: {ok}/{len(jobs)} stored, {size / 1e6:.0f} MB in {imaging.CACHE}")
    ship(jobs)


def proposals() -> None:
    """Save one proposal per demo order (data/rec_fallback/). The app shows it, labelled as saved, only when a
    live run fails because the model cannot be reached. Costs one model call per order."""
    from protocoliq import server
    from protocoliq.engine.recommend import recommend, save_fallback

    orders = [o for o in server.all_orders() if not o.patient_id.startswith("ext-") and not o.order_id.startswith(("piq-", "ehr-"))]

    def one(o) -> str:
        try:
            r = recommend(o, server.build_patient_summary(server.fhir, o.patient_id), use_cache=False)
            save_fallback(o, r)
            return f"  saved {o.order_id}: {(r.recommendation.protocol.value or {}).get('name')}"
        except Exception as e:  # noqa: BLE001
            return f"  ! {o.order_id}: {str(e)[:120]}"

    with ThreadPoolExecutor(max_workers=4) as pool:
        for line in pool.map(one, orders):
            print(line)


if __name__ == "__main__":
    if "--proposals" in sys.argv:
        proposals()
    else:
        main(plan_only="--plan" in sys.argv)
