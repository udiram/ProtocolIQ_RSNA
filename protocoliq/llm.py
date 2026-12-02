"""The language model behind the proposals, the scanner programs and the chat.

Every model call goes through this module: `MODEL` names the model and `client()` returns a ready client.
Set LLM_API_KEY and LLM_MODEL in .env. The provider SDK's own variable names are still read as a fallback, so an
existing deployment keeps working without changes.
"""

from __future__ import annotations

import os

import anthropic

from protocoliq import config  # noqa: F401  (loads .env before the variables below are read)

MODEL = os.environ.get("LLM_MODEL") or os.environ.get("ANTHROPIC_MODEL") or "claude-opus-5-5"

Client = anthropic.Anthropic


def client() -> Client:
    """A client for the configured model. Without LLM_API_KEY the SDK reads its own key variable."""
    key = os.environ.get("LLM_API_KEY")
    return anthropic.Anthropic(api_key=key) if key else anthropic.Anthropic()
