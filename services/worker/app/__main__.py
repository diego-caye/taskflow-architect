import os
import sys

import uvicorn
from pydantic import ValidationError

from app.config import Settings, load_settings
from app.logs import configure_logging
from app.main import create_app


def main() -> None:
    try:
        settings = load_settings(Settings, os.environ)
    except (ValidationError, OSError) as error:
        sys.exit(f"Invalid configuration: {error}")

    configure_logging(settings.log_level)
    uvicorn.run(
        create_app(settings),
        host="0.0.0.0",  # noqa: S104 - inside a container, reachable only from the internal network
        port=settings.port,
        log_config=None,
        access_log=False,
        timeout_graceful_shutdown=10,
    )


if __name__ == "__main__":
    main()
