from pathlib import Path

import pytest
from pydantic import ValidationError

from app.config import Settings, load_settings

SECRET = "s" * 64
ENV = {
    "DB_HOST": "postgres",
    "DB_NAME": "taskflow_worker",
    "DB_USER": "taskflow_worker",
    "DB_PASSWORD": SECRET,
    "RABBITMQ_HOST": "rabbitmq",
    "RABBITMQ_USER": "taskflow",
    "RABBITMQ_PASSWORD": SECRET,
    "WORKER_TOKEN": SECRET,
}


def test_reads_secrets_from_files(tmp_path: Path) -> None:
    file = tmp_path / "token"
    file.write_text("f" * 64 + "\n")
    env = {name: value for name, value in ENV.items() if name != "WORKER_TOKEN"}

    settings = load_settings(Settings, env | {"WORKER_TOKEN_FILE": str(file)})
    assert settings.worker_token.get_secret_value() == "f" * 64


def test_fails_naming_every_problem_but_not_the_values() -> None:
    with pytest.raises(ValidationError) as error:
        load_settings(Settings, ENV | {"DB_HOST": "", "WORKER_TOKEN": "too-short"})
    message = str(error.value)
    assert "DB_HOST" in message
    assert "WORKER_TOKEN" in message
    assert "too-short" not in message
