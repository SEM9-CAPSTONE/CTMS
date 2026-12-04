"""Controlled provider tests only; not used as evidence for live retrieval quality."""
import json

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app import evidence_selection as selection


def payload():
    return selection.SelectionInput(question="An independently worded information need", locale="vi", topK=5,
                                    candidates=[{"index": 0, "heading": "Label", "excerpt": "An original excerpt, not an answer supplied by a query rewriter."}])


def test_rejects_reordered_or_fabricated_indices():
    with pytest.raises(ValidationError):
        selection.SelectionInput(question="Question", locale="vi", topK=5,
                                 candidates=[{"index": 7, "heading": "", "excerpt": "Text"}])


def test_model_reply_requires_integer_indices():
    with pytest.raises(ValidationError):
        selection.SelectionReply.model_validate_json('{"indices":[true]}')


@pytest.mark.parametrize("production", [False, True])
def test_opt_in_and_production_guard(monkeypatch, production):
    monkeypatch.setenv("AI_EVIDENCE_SELECTION_ENABLED", "true" if production else "false")
    monkeypatch.setenv("NODE_ENV", "production" if production else "development")
    coroutine = selection.select(payload(), 1000)
    try:
        # This guard must fail before its first await and before constructing an event loop/client.
        with pytest.raises(HTTPException) as error:
            coroutine.send(None)
    finally:
        coroutine.close()
    assert error.value.status_code == 503


@pytest.mark.parametrize("indices,accepted", [([0], True), ([], True), ([0, 0], False), ([4], False)])
def test_preserves_selection_contract_and_uses_one_nonretrying_call(monkeypatch, indices, accepted):
    import asyncio
    monkeypatch.setenv("AI_EVIDENCE_SELECTION_ENABLED", "true")
    monkeypatch.setenv("NODE_ENV", "development")
    monkeypatch.setenv("AI_SURVIVAL_PROVIDER", "gemini")
    monkeypatch.setenv("AI_SURVIVAL_MODEL", "gemini-3.1-flash-lite")
    monkeypatch.setenv("GEMINI_API_KEY", "unit-key")
    calls = []

    async def completion(_client, _provider, _model, _key, prompt, message, output, retry, stage):
        calls.append(stage)
        assert retry is None and output == 128 and prompt == selection.PROMPT
        assert json.loads(message)["question"] == payload().question
        return {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps({"indices": indices})}}]}

    monkeypatch.setattr(selection, "request_completion", completion)
    if accepted:
        result = asyncio.run(selection.select(payload(), 1000))
        assert result["indices"] == indices and result["version"] == selection.VERSION
    else:
        with pytest.raises(HTTPException):
            asyncio.run(selection.select(payload(), 1000))
    assert calls == ["evidence_selection"]


def test_optional_fallback_budget_and_actual_model_are_preserved(monkeypatch):
    import asyncio
    monkeypatch.setenv("AI_EVIDENCE_SELECTION_ENABLED", "true")
    monkeypatch.setenv("NODE_ENV", "development")
    monkeypatch.setenv("AI_SURVIVAL_PROVIDER", "gemini")
    monkeypatch.setenv("AI_SURVIVAL_MODEL", "primary-model")
    monkeypatch.setenv("GEMINI_API_KEY", "unit-key")
    monkeypatch.setenv("AI_SURVIVAL_FALLBACK_MODEL", "backup-model")

    async def completion(_client, _provider, _model, _key, _prompt, _message, _output, retry, _stage):
        assert retry is not None
        assert 0 < retry.deadline - asyncio.get_running_loop().time() <= 1
        retry.active_model = "backup-model"
        return {"choices": [{"finish_reason": "stop", "message": {"content": '{"indices":[0]}'}}]}

    monkeypatch.setattr(selection, "request_completion", completion)
    result = asyncio.run(selection.select(payload(), 1000))
    assert result["indices"] == [0]
    assert result["model"] == "backup-model"
