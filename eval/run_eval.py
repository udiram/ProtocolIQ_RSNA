"""Answer-key eval: run ProtocolIQ on the 20-case worklist and score the protocol it picks.

Each case's patient is read from the SIIM FHIR server (seeded by protocoliq.fhir.seed), exactly as the
app does, and the recommendation is made live (no cache). A pick is correct when it is the expected UW
protocol; picking the right protocol family in the wrong size version is reported separately.

    uv run python -m eval.run_eval            # all 20
    uv run python -m eval.run_eval E05 E18    # a few
"""

from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from protocoliq import worklist
from protocoliq.engine.recommend import recommend
from protocoliq.fhir.client import FhirClient
from protocoliq.fhir.patient_summary import build_patient_summary
from protocoliq.kb.search import size_pairs

OUT = Path(__file__).with_name("results.json")


def run_case(case: dict, order) -> dict:
    t0 = time.monotonic()
    patient = build_patient_summary(FhirClient(), worklist.patient_id(case))
    try:
        res = recommend(order, patient, use_cache=False)
    except Exception as e:  # noqa: BLE001
        return {"id": case["id"], "error": str(e)}
    rec = res.recommendation
    picked = (rec.protocol.value or {}).get("id") if isinstance(rec.protocol.value, dict) else None
    want = worklist.expected_ids(case)
    fam = lambda pid: size_pairs().get(pid, (pid,))[0]  # noqa: E731
    return {
        "id": case["id"],
        "exam_ordered": order.text,
        "weight_lb": case["patient"]["weight_lb"],
        "expected": case["expected"]["protocol"],
        "expected_ids": sorted(want),
        "picked": picked,
        "picked_name": (rec.protocol.value or {}).get("name") if isinstance(rec.protocol.value, dict) else None,
        "correct": picked in want,
        "right_family_wrong_size": picked not in want and picked is not None and any(fam(picked) == fam(w) for w in want),
        "protocol_cited": rec.protocol.status == "supported" if hasattr(rec.protocol, "status") else None,
        "acr_exam": (rec.exam.value or {}).get("procedure") if isinstance(rec.exam.value, dict) else None,
        "contrast": rec.contrast.decision,
        "seconds": round(time.monotonic() - t0, 1),
    }


def main(ids: list[str]) -> None:
    pairs = [(c, o) for c, o in zip(worklist.cases(), worklist.orders(), strict=True) if not ids or c["id"] in ids]
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(lambda co: run_case(*co), pairs))
    ok = sum(1 for r in rows if r.get("correct"))
    size = sum(1 for r in rows if r.get("right_family_wrong_size"))
    for r in rows:
        mark = "✓" if r.get("correct") else ("~" if r.get("right_family_wrong_size") else "✗")
        print(f"{mark} {r['id']}  {r.get('exam_ordered', '')[:44]:44}  expected: {r.get('expected', '')[:46]:46}  picked: {r.get('picked_name') or r.get('error')}")
    print(f"\nProtocol correct: {ok}/{len(rows)}  (right protocol, wrong size version: {size})")
    OUT.write_text(json.dumps({"correct": ok, "total": len(rows), "ran": time.strftime("%Y-%m-%d"), "rows": rows}, indent=1))
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main([a.upper() for a in sys.argv[1:]])
