"""ACR Appropriateness Criteria: fetch the "Ratings & Appendix" pages and parse them.

Each topic page lists variants (clinical scenarios); each variant has a table of
procedures with an appropriateness category and a 1-9 rating. Every procedure row
becomes one citable Passage.

Raw HTML is cached under corpus/acr/ (gitignored): ACR's terms restrict
redistribution, so only this script goes in the repo.

    uv run python -m protocoliq.kb.acr          # fetch (polite, cached) + parse + summary
"""

from __future__ import annotations

import json
import re
import time
from functools import lru_cache
from pathlib import Path

import httpx
from bs4 import BeautifulSoup
from pydantic import BaseModel

from protocoliq.config import CORPUS_DIR
from protocoliq.models import Passage

APPENDIX_URL = "https://acsearch.acr.org/list/GetAppendix?TopicId={id}&PanelName={panel}"

# Adult diagnostic topics where CT is a candidate exam (ProtocolIQ is CT-only).
TOPICS: dict[int, str] = {
    # Bleeding and oncology additions
    115: "Interventional Radiology", 302: "Vascular", 235: "Breast",
    # Cardiac
    62: "Cardiac", 64: "Cardiac", 325: "Cardiac", 190: "Cardiac", 61: "Cardiac", 191: "Cardiac",
    # Gastrointestinal
    288: "Gastrointestinal", 350: "Gastrointestinal", 125: "Gastrointestinal", 126: "Gastrointestinal", 229: "Gastrointestinal", 352: "Gastrointestinal", 127: "Gastrointestinal", 130: "Gastrointestinal", 72: "Gastrointestinal", 131: "Gastrointestinal", 277: "Gastrointestinal", 21: "Gastrointestinal", 132: "Gastrointestinal", 238: "Gastrointestinal", 349: "Gastrointestinal", 348: "Gastrointestinal", 305: "Gastrointestinal", 353: "Gastrointestinal", 328: "Gastrointestinal", 327: "Gastrointestinal", 134: "Gastrointestinal", 178: "Gastrointestinal", 20: "Gastrointestinal",
    # Neurologic
    280: "Neurologic", 139: "Neurologic", 140: "Neurologic", 307: "Neurologic", 162: "Neurologic", 233: "Neurologic", 314: "Neurologic", 279: "Neurologic",
    # Polytrauma
    270: "Polytrauma", 334: "Polytrauma", 333: "Polytrauma",
    # Thoracic
    284: "Thoracic", 256: "Thoracic", 343: "Thoracic", 114: "Thoracic", 109: "Thoracic", 369: "Thoracic", 297: "Thoracic",
    # Urologic
    26: "Urologic", 147: "Urologic", 30: "Urologic", 148: "Urologic", 31: "Urologic", 40: "Urologic", 34: "Urologic", 28: "Urologic", 29: "Urologic", 150: "Urologic", 36: "Urologic", 358: "Urologic", 183: "Urologic", 359: "Urologic",
    # Vascular
    174: "Vascular", 192: "Vascular", 73: "Vascular", 380: "Vascular", 237: "Vascular", 308: "Vascular",
}


# The rest of ACR's adult panels (neurologic, musculoskeletal, gyn, more thoracic / vascular / GI / GU ...), so an
# order outside the first 70 topics still finds its scenario. Ids and panel names only; the pages are fetched.
MORE_TOPICS: dict[int, str] = {
    int(k): v for k, v in json.loads(Path(__file__).with_name("acr_topics.json").read_text())["topics"].items()
}
ALL_TOPICS: dict[int, str] = {**MORE_TOPICS, **TOPICS}


class AcrProcedure(BaseModel):
    procedure: str
    category: str  # Usually appropriate | May be appropriate | Usually not appropriate
    rating: int | None
    soe: str | None = None
    adult_rrl: str | None = None
    passage_id: str


class AcrVariant(BaseModel):
    topic_id: int
    topic: str
    number: int
    text: str  # "Adult. Clinically suspected pancreatic ductal adenocarcinoma. ..."
    url: str
    procedures: list[AcrProcedure]

    @property
    def id(self) -> str:
        return f"acr:{self.topic_id}:v{self.number}"

    def search_text(self) -> str:
        return f"{self.topic}. {self.text}"


def _cache_path(topic_id: int) -> Path:
    return CORPUS_DIR / "acr" / f"{topic_id}.html"


def fetch(topics: dict[int, str] = ALL_TOPICS, delay_s: float = 1.0) -> None:
    """Download any appendix page not already cached. One request per second."""
    out = CORPUS_DIR / "acr"
    out.mkdir(parents=True, exist_ok=True)
    with httpx.Client(timeout=60, follow_redirects=True) as client:
        for tid, panel in topics.items():
            path = _cache_path(tid)
            if path.exists():
                continue
            r = client.get(APPENDIX_URL.format(id=tid, panel=panel))
            r.raise_for_status()
            path.write_text(r.text, encoding="utf-8")
            time.sleep(delay_s)


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60]


def parse(html: str, topic_id: int, panel: str) -> list[AcrVariant]:
    soup = BeautifulSoup(html, "html.parser")
    title_el = soup.find("input", id="hdnTopicName")
    topic = _clean(title_el.get("value", "")) if title_el else ""
    topic = topic or f"ACR topic {topic_id}"
    url = APPENDIX_URL.format(id=topic_id, panel=panel)

    variants: list[AcrVariant] = []
    for h5 in soup.find_all("h5"):
        m = re.match(r"\s*Variant\s+(\d+):\s*(.+)", h5.get_text(" "), re.S)
        if not m:
            continue
        number, vtext = int(m.group(1)), _clean(m.group(2))
        table = h5.find_next("table", class_="appendexTable")
        procs: list[AcrProcedure] = []
        if table is not None:
            for tr in table.select("tr.procedurestr"):
                cell = lambda cls, tr=tr: tr.find("td", class_=cls)  # noqa: E731
                name_td, cat_td, rating_td = cell("Procedure"), cell("ratingResult"), cell("rating")
                if not (name_td and cat_td):
                    continue
                soe_td, rrl_td = cell("SOE"), cell("RRL")
                name = _clean(name_td.get_text())
                rating_txt = _clean(rating_td.get_text()) if rating_td else ""
                soe = _clean(soe_td.get_text(" ")).replace("References", "").strip() if soe_td else None
                procs.append(
                    AcrProcedure(
                        procedure=name,
                        category=_clean(cat_td.get_text()),
                        rating=int(rating_txt) if rating_txt.isdigit() else None,
                        soe=soe or None,
                        adult_rrl=_clean(rrl_td.get_text()) if rrl_td else None,
                        passage_id=f"acr:{topic_id}:v{number}:{_slug(name)}",
                    )
                )
        variants.append(
            AcrVariant(topic_id=topic_id, topic=topic, number=number, text=vtext, url=url, procedures=procs)
        )
    return variants


def load_variants(topics: dict[int, str] | None = None) -> list[AcrVariant]:
    """Every variant of the cached topics. The default set is parsed once and reused (search and chat both need it)."""
    return list(_load_default()) if topics is None else _load(topics)


def _load(topics: dict[int, str]) -> list[AcrVariant]:
    out: list[AcrVariant] = []
    for tid, panel in topics.items():
        path = _cache_path(tid)
        if path.exists():
            out.extend(parse(path.read_text(encoding="utf-8"), tid, panel))
    return out


PARSED = CORPUS_DIR / "acr" / "_variants.json"  # parsed tables, so a start does not re-read 230 HTML pages


@lru_cache(maxsize=1)
def _load_default() -> tuple[AcrVariant, ...]:
    pages = sorted(p for p in (_cache_path(t) for t in ALL_TOPICS) if p.exists())
    stamp = f"{len(pages)}:{sum(p.stat().st_size for p in pages)}"  # sizes, not times: a deploy copies the files
    try:
        saved = json.loads(PARSED.read_text())
        if saved.get("stamp") == stamp:
            return tuple(AcrVariant.model_validate(v) for v in saved["variants"])
    except (OSError, ValueError):
        pass
    variants = _load(ALL_TOPICS)
    try:
        tmp = PARSED.with_suffix(".tmp")
        tmp.write_text(json.dumps({"stamp": stamp, "variants": [v.model_dump() for v in variants]}))
        tmp.replace(PARSED)
    except OSError:
        pass  # read-only corpus: parse on every start
    return tuple(variants)


def to_passages(variants: list[AcrVariant]) -> list[Passage]:
    """One passage per (variant, procedure) row; the text is what the UI quotes."""
    passages = []
    for v in variants:
        for p in v.procedures:
            text = (
                f"Variant {v.number}: {v.text}\n"
                f"Procedure: {p.procedure}\n"
                f"Appropriateness Category: {p.category}\n"
                f"Rating: {p.rating if p.rating is not None else 'n/a'}"
                + (f"\nStrength of evidence: {p.soe}" if p.soe else "")
                + (f"\nAdult relative radiation level: {p.adult_rrl}" if p.adult_rrl else "")
            )
            passages.append(
                Passage(
                    id=p.passage_id,
                    doc=f"ACR Appropriateness Criteria: {v.topic}",
                    section=f"Variant {v.number}",
                    url=v.url,
                    text=text,
                )
            )
    return passages


if __name__ == "__main__":
    fetch()
    vs = load_variants()
    print(f"{len(vs)} variants, {sum(len(v.procedures) for v in vs)} procedure rows")
    for v in vs[:3]:
        print(v.id, v.topic, "|", v.text[:80], "|", len(v.procedures), "procedures")
