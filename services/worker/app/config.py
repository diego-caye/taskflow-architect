from collections.abc import Mapping
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr

_SECRETS = ("DB_PASSWORD", "RABBITMQ_PASSWORD", "WORKER_TOKEN")


class DatabaseSettings(BaseModel):
    # Validation errors end up in the logs, so they must not include the rejected values.
    model_config = ConfigDict(frozen=True, extra="ignore", hide_input_in_errors=True)

    db_host: str = Field(alias="DB_HOST")
    db_port: int = Field(alias="DB_PORT", default=5432, ge=1, le=65535)
    db_name: str = Field(alias="DB_NAME")
    db_user: str = Field(alias="DB_USER")
    db_password: SecretStr = Field(alias="DB_PASSWORD", min_length=1)


class Settings(DatabaseSettings):
    port: int = Field(alias="PORT", default=8000, ge=1, le=65535)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = Field(
        alias="LOG_LEVEL", default="INFO"
    )
    rabbitmq_host: str = Field(alias="RABBITMQ_HOST")
    rabbitmq_port: int = Field(alias="RABBITMQ_PORT", default=5672, ge=1, le=65535)
    rabbitmq_user: str = Field(alias="RABBITMQ_USER")
    rabbitmq_password: SecretStr = Field(alias="RABBITMQ_PASSWORD", min_length=1)
    rabbitmq_tls: bool = Field(alias="RABBITMQ_TLS", default=False)
    worker_token: SecretStr = Field(alias="WORKER_TOKEN", min_length=32)


def load_settings[T: DatabaseSettings](model: type[T], env: Mapping[str, str]) -> T:
    """Reads each secret from NAME or from the file in NAME_FILE.

    Compose mounts secrets as files and ECS injects them as variables.
    """
    values = {name: value for name, value in env.items() if value}
    for name in _SECRETS:
        file = values.get(f"{name}_FILE")
        if name not in values and file:
            values[name] = Path(file).read_text(encoding="utf-8").strip()
    return model.model_validate(values)
