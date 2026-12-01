"""UW/GE CT protocol manual (Revolution Apex Elite, v11): split into protocols.

The manual's table of contents (pages 2-8) lists every protocol with its GE
protocol number(s) and start page. A protocol runs until the next one starts.
For each protocol we keep:
  * clinical_instructions - the "Clinical Instructions" block (indications), used for matching
  * pages - full text per page, each a citable Passage

The PDF stays in corpus/ (gitignored); only this script is in the repo.

    uv run python -m protocoliq.kb.uw_manual
"""

from __future__ import annotations

import re
from functools import lru_cache

import pymupdf
from pydantic import BaseModel

from protocoliq.config import UW_MANUAL_NAME, UW_MANUAL_PDF, UW_MANUAL_URL
from protocoliq.kb.pdf import LOCK
from protocoliq.models import Passage

TOC_PAGES = range(1, 9)  # 0-based PDF pages holding the table of contents
_TOC_LINE = re.compile(r"^(?P<name>.+?):?\s*#\s*(?P<nums>[\d./ ]+?)\s*\.{2,}\s*(?P<page>\d+)\s*$")
_SECTION_END = re.compile(r"\n(Video for this protocol|Indication\n|Oral Contrast\n|Series \d)", re.I)


class UwProtocol(BaseModel):
    id: str  # slug of the name
    name: str  # "Abd - Pancreas Cancer (Neoplasm Screening) (Over 250 lbs)"
    ge_numbers: str  # "6.40/6.41/6.42"
    first_page: int  # 1-based, as printed
    last_page: int
    clinical_instructions: str = ""

    def search_text(self) -> str:
        return f"{self.name}. {self.clinical_instructions}"


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


@lru_cache(maxsize=1)
def _doc() -> pymupdf.Document:
    return pymupdf.open(UW_MANUAL_PDF)


@lru_cache(maxsize=None)
def page_text(page: int) -> str:
    """1-based page number, as printed in the manual. Read once (under the PDF lock), then served from memory."""
    with LOCK:
        return _doc()[page - 1].get_text()


@lru_cache(maxsize=1)
def load_protocols() -> list[UwProtocol]:
    entries: list[tuple[str, str, int]] = []
    with LOCK:
        doc = _doc()
        page_count = doc.page_count
        toc = [doc[i].get_text() for i in TOC_PAGES]
    for text in toc:
        for line in text.splitlines():
            m = _TOC_LINE.match(line.strip())
            if m:
                entries.append((m["name"].strip(), m["nums"].strip(), int(m["page"])))

    entries.sort(key=lambda e: e[2])
    protocols: list[UwProtocol] = []
    seen: set[str] = set()
    for idx, (name, nums, start) in enumerate(entries):
        end = entries[idx + 1][2] - 1 if idx + 1 < len(entries) else page_count
        end = max(start, min(end, start + 15))  # guard against out-of-order TOC entries
        pid = _slug(name)
        if pid in seen:
            pid = f"{pid}-p{start}"
        seen.add(pid)
        protocols.append(
            UwProtocol(
                id=pid,
                name=name,
                ge_numbers=nums,
                first_page=start,
                last_page=end,
                clinical_instructions=_clinical_instructions(start, end),
            )
        )
    return protocols


def _clinical_instructions(first: int, last: int) -> str:
    for p in range(first, last + 1):
        text = page_text(p)
        i = text.find("Clinical Instructions")
        if i < 0:
            continue
        block = text[i + len("Clinical Instructions") :]
        m = _SECTION_END.search(block)
        return re.sub(r"\s+", " ", block[: m.start()] if m else block[:800]).strip()
    return ""


def protocol_passages(p: UwProtocol) -> list[Passage]:
    return [
        Passage(
            id=f"uw:{p.id}:p{pg}",
            doc=UW_MANUAL_NAME,
            section=f"{p.name} (GE #{p.ge_numbers})",
            page=pg,
            url=UW_MANUAL_URL,
            text=page_text(pg),
        )
        for pg in range(p.first_page, p.last_page + 1)
    ]


def instructions_passage(p: UwProtocol) -> Passage:
    return Passage(
        id=f"uw:{p.id}:clinical",
        doc=UW_MANUAL_NAME,
        section=f"{p.name} (GE #{p.ge_numbers}) - Clinical Instructions",
        page=p.first_page,
        url=UW_MANUAL_URL,
        text=p.clinical_instructions,
    )


if __name__ == "__main__":
    ps = load_protocols()
    with_ci = [p for p in ps if p.clinical_instructions]
    print(f"{len(ps)} protocols, {len(with_ci)} with clinical instructions")
    for p in ps:
        if "ancrea" in p.name:
            print(p.id, p.ge_numbers, p.first_page, p.last_page, "|", p.clinical_instructions[:200])
