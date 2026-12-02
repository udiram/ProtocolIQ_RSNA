from protocoliq.engine.scan_program import without_contrast


def leaf(v):
    return {"value": v, "page": 1, "verified": True}


def program(groups, recons=(), contrast=True, notes=()):
    series: dict[str, list] = {}
    for name, timing in groups:
        g = {"name": name, "kv": leaf("120")}
        if timing:
            g["timing"] = leaf(timing)
        series.setdefault(name.split(",")[0].split(" - ")[0], []).append(g)
    return {
        "protocol": {"id": "x"}, "pages": [1], "patient": {}, "prep": {}, "scout": {},
        "contrast": {"agent": leaf("Iohexol"), "rate": leaf("2 mL/sec")} if contrast else {},
        "series": [{"name": k, "groups": v} for k, v in series.items()],
        "recons": [{"name": n, **({"applies_to": leaf(a)} if a else {})} for n, a in recons],
        "reformats": [], "notes": list(notes),
    }


def names(prog):
    return [g["name"] for s in prog["series"] for g in s["groups"]]


def test_head_without_contrast_drops_the_post_contrast_series_and_injector():
    """Brain - Routine covers both exams; a non-contrast head order gets only the non-contrast half."""
    full = program(
        [("Series 2, Group 1 - Non-Con", None), ("Series 3, Group 1 - Post Con", "Begin scanning 5 minutes after end of injection")],
        recons=[("Recon 1 (ST W/O)", "Series 2"), ("Recon 2 (BONE W/O)", "Series 2"), ("Recon 1 (ST W/C)", "Series 3")],
        notes=["Contrast: Option 1 (350 mgI/mL) smallest weight row used.", "Preferred DFOV 22 cm."],
    )
    out = without_contrast(full)
    assert names(out) == ["Series 2, Group 1 - Non-Con"]
    assert [r["name"] for r in out["recons"]] == ["Recon 1 (ST W/O)", "Recon 2 (BONE W/O)"]
    assert out["contrast"] == {} and out["notes"] == ["Preferred DFOV 22 cm."]
    assert out["omitted"] == {"groups": ["Series 3, Group 1 - Post Con"], "recons": 1, "injector": True, "untimed": []}
    assert names(full) == ["Series 2, Group 1 - Non-Con", "Series 3, Group 1 - Post Con"]  # the cached program is untouched


def test_single_acquisition_protocol_keeps_its_scan():
    """Low-dose chest has one acquisition for both exams: it stays, without the injection delay."""
    out = without_contrast(program([("Series 2 - Helical Inspiration", "Scanned 60 second after injection."),
                                    ("Series 3 (optional) - Helical Supine Expiration", None)], recons=[("Recon 1 (THIN LUNG)", "")]))
    assert names(out) == ["Series 2 - Helical Inspiration", "Series 3 (optional) - Helical Supine Expiration"]
    assert "timing" not in out["series"][0]["groups"][0] and len(out["recons"]) == 1
    assert out["omitted"]["groups"] == [] and out["omitted"]["untimed"] == ["Series 2 - Helical Inspiration"]


def test_plain_non_contrast_protocol_is_unchanged():
    full = program([("Series 2, Group 1 - W/O IV Contrast", None)], recons=[("Recon 1 (ST)", "")], contrast=False)
    out = without_contrast(full)
    assert names(out) == names(full) and out["recons"] == full["recons"]
    assert out["omitted"] == {"groups": [], "recons": 0, "injector": False, "untimed": []}


def test_unlabelled_recons_survive_and_labels_win():
    out = without_contrast(program(
        [("Series 2 - CT C-Spine without", None), ("Series 3 - CT C-Spine with", None)],
        recons=[("Recon 1 (THIN ST W/O)", ""), ("Recon 2 (BONE)", ""), ("Recon 3 (ST W/C)", "")]))
    assert names(out) == ["Series 2 - CT C-Spine without"]
    assert [r["name"] for r in out["recons"]] == ["Recon 1 (THIN ST W/O)", "Recon 2 (BONE)"]
