import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.config import Settings
from app.consumer.handler import TaskEventHandler
from app.consumer.rabbitmq import TaskEventConsumer
from app.http.routes import health_routes, report_routes
from app.persistence.projection import (
    ProjectionUnavailableError,
    TaskProjection,
    create_pool,
)
from app.reports.formats import CsvReport, JsonReport, ReportFormat

REPORT_FORMATS: dict[str, ReportFormat] = {"json": JsonReport(), "csv": CsvReport()}


def create_app(settings: Settings) -> FastAPI:
    """Composition root: wires the consumer and the HTTP endpoint around the same projection."""
    pool = create_pool(settings)
    projection = TaskProjection(pool)
    consumer = TaskEventConsumer(settings, TaskEventHandler(projection))

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        # Neither waits for its dependency: the service starts and recovers when they come back.
        await pool.open(wait=False)
        consuming = asyncio.create_task(consumer.run())
        yield
        consuming.cancel()
        with suppress(asyncio.CancelledError):
            await consuming
        await pool.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(health_routes(projection, consumer))
    app.include_router(
        report_routes(projection, REPORT_FORMATS, settings.worker_token.get_secret_value())
    )
    register_error_handlers(app)
    return app


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, error: RequestValidationError) -> JSONResponse:
        fields = [".".join(str(part) for part in problem["loc"]) for problem in error.errors()]
        return JSONResponse({"detail": f"Invalid parameters: {', '.join(fields)}"}, status_code=400)

    @app.exception_handler(ProjectionUnavailableError)
    async def unavailable(_: Request, __: ProjectionUnavailableError) -> JSONResponse:
        return JSONResponse({"detail": "Database unavailable"}, status_code=503)
