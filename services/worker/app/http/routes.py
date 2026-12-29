import logging
import secrets
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Annotated, Protocol
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status

from app.domain.report import TaskMetrics, TaskReport
from app.reports.formats import ReportFormat

logger = logging.getLogger(__name__)


class MetricsSource(Protocol):
    async def metrics_for(self, user_id: UUID) -> TaskMetrics: ...

    async def is_available(self) -> bool: ...


class BrokerStatus(Protocol):
    connected: bool


def report_routes(
    source: MetricsSource, formats: Mapping[str, ReportFormat], service_token: str
) -> APIRouter:
    expected = f"Bearer {service_token}".encode()

    def require_service_token(authorization: Annotated[str, Header()] = "") -> None:
        # Constant time, so that the response time does not help to guess the token.
        if not secrets.compare_digest(authorization.encode(), expected):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid service token")

    router = APIRouter(prefix="/internal", dependencies=[Depends(require_service_token)])

    @router.get("/reports/tasks")
    async def task_report(
        user_id: Annotated[UUID, Query(alias="userId")],
        format_name: Annotated[str, Query(alias="format")] = "json",
        x_correlation_id: Annotated[str | None, Header()] = None,
    ) -> Response:
        report_format = formats.get(format_name)
        if report_format is None:
            supported = ", ".join(sorted(formats))
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Supported formats: {supported}")

        report = TaskReport.from_metrics(await source.metrics_for(user_id), datetime.now(UTC))
        logger.info(
            "report generated", extra={"format": format_name, "correlationId": x_correlation_id}
        )
        return Response(report_format.render(report), media_type=report_format.media_type)

    return router


def health_routes(source: MetricsSource, broker: BrokerStatus) -> APIRouter:
    router = APIRouter(prefix="/health")

    @router.get("/live")
    async def live() -> dict[str, str]:
        return {"status": "ok"}

    @router.get("/ready")
    async def ready(response: Response) -> dict[str, str]:
        database_up = await source.is_available()
        if not database_up:
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {
            "status": "ok" if database_up else "unavailable",
            "database": "up" if database_up else "down",
            # Informative only: without the broker, reports still work with the data received.
            "messageBroker": "up" if broker.connected else "down",
        }

    return router
