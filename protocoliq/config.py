"""Settings, read once from the environment / .env."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

FHIR_BASE_URL = os.environ.get("FHIR_BASE_URL", "https://hackathon.siim.org/fhir").rstrip("/")
SIIM_API_KEY = os.environ.get("SIIM_API_KEY", "")
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-opus-5-5")

CORPUS_DIR = ROOT / os.environ.get("CORPUS_DIR", "corpus")  # source documents (gitignored)
DATA_DIR = ROOT / "data"  # built index, extracted cards, FHIR snapshot (gitignored)
UW_MANUAL_PDF = CORPUS_DIR / "Apex_Elite_Manual_V11.pdf"
UW_MANUAL_URL = "https://uwmadison.box.com/s/6lptomuvfrtfe6a260xfn5uku56bhcl9"
UW_MANUAL_NAME = "UW/GE CT Protocols, Revolution Apex Elite, Version 11 (2025)"
