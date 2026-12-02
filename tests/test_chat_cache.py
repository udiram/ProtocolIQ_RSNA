"""The chat's request layout is what makes the prompt cache hit: it matches from the first byte, so the
documents a follow-up shares with the last question must come first and end in a breakpoint."""
from types import SimpleNamespace

from protocoliq import chat
from protocoliq.models import Passage


class FakeClient:
    def __init__(self):
        self.messages = self
        self.sent = None

    def stream(self, **kw):
        self.sent = kw
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def __iter__(self):
        return iter(())

    def get_final_message(self):
        return SimpleNamespace(stop_reason="end_turn", usage=SimpleNamespace(
            input_tokens=10, output_tokens=5, cache_read_input_tokens=0, cache_creation_input_tokens=0))


def P(pid):
    return Passage(id=pid, doc="d", text=f"text of {pid}")


PASSAGES = [P("patient:1:0"), P("patient:1:rules"), P("acrcm:metformin"), P("uw:liver:p10"), P("uw:liver:p11"),
            P("uw:pancreas:p40"), P("acr:x:v1"), P("acrcmp:33")]


def ask(history, stable=3):
    c = FakeClient()
    chat.answer("And the delay?", history, PASSAGES, chat.PATIENT_SYSTEM, lambda *_: None, client=c, stable=stable)
    return c.sent["messages"]


def marked(blocks):
    return [i for i, b in enumerate(blocks) if b.get("cache_control")]


def test_first_question_marks_the_record_and_the_main_protocol():
    (only,) = ask([])
    assert [b["type"] for b in only["content"]] == ["document"] * 8 + ["text"]
    assert marked(only["content"]) == [2, 4]  # end of record + rule excerpts, end of the first protocol's pages


def test_follow_up_keeps_the_documents_ahead_of_the_earlier_turns():
    first = ask([])[0]["content"][:8]
    msgs = ask([{"role": "user", "text": "Is contrast safe?"}, {"role": "assistant", "text": "Yes."}])
    assert msgs[0]["content"] == first  # the same bytes lead the request, so the cached prefix is read
    assert [m["role"] for m in msgs] == ["user", "user", "assistant", "user"] and msgs[-1]["content"] == "And the delay?"


def test_document_chat_marks_only_the_protocol_pages():
    assert marked(ask([], stable=0)[0]["content"]) == [4]
