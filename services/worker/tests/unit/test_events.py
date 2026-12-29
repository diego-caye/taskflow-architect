"""The consumer is checked against the same examples that document the contract."""

import json
import os
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.domain.events import TaskEvent

EXAMPLES = Path(os.environ.get("CONTRACTS_DIR", "../../contracts")) / "events" / "examples"
VALID = sorted((EXAMPLES / "valid").glob("*.json"))
INVALID = sorted((EXAMPLES / "invalid").glob("*.json"))


def test_the_examples_are_found() -> None:
    assert len(VALID) == 4
    assert len(INVALID) == 3


@pytest.mark.parametrize("path", VALID, ids=lambda path: path.stem)
def test_accepts_the_valid_examples(path: Path) -> None:
    expected = json.loads(path.read_text(encoding="utf-8"))
    event = TaskEvent.model_validate_json(path.read_bytes())
    assert event.type == expected["type"]
    assert event.task.version == expected["task"]["version"]


@pytest.mark.parametrize("path", INVALID, ids=lambda path: path.stem)
def test_rejects_the_invalid_examples(path: Path) -> None:
    with pytest.raises(ValidationError):
        TaskEvent.model_validate_json(path.read_bytes())


def test_ignores_fields_added_by_a_newer_producer() -> None:
    payload = json.loads(VALID[0].read_text(encoding="utf-8"))
    payload["task"]["priority"] = "high"
    assert TaskEvent.model_validate(payload).task.status == "pending"
