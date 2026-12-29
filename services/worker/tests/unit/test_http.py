from collections.abc import Mapping
from dataclasses import dataclass
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.domain.report import TaskMetrics, TaskReport
from app.http.routes import health_routes, report_routes
from app.main import REPORT_FORMATS, register_error_handlers
from app.persistence.projection import ProjectionUnavailableError
from app.reports.formats import ReportFormat

TOKEN = "t" * 64
USER_ID = uuid4()
AUTHORIZED = {"Authorization": f"Bearer {TOKEN}"}


class StubSource:
    def __init__(self, *, available: bool = True) -> None:
        self._available = available

    async def metrics_for(self, user_id: UUID) -> TaskMetrics:
        if not self._available:
            raise ProjectionUnavailableError
        return TaskMetrics(0, 0, 3, 60.0) if user_id == USER_ID else TaskMetrics(0, 0, 0, None)

    async def is_available(self) -> bool:
        return self._available


@dataclass
class StubBroker:
    connected: bool = False


def client(
    *, available: bool = True, formats: Mapping[str, ReportFormat] = REPORT_FORMATS
) -> TestClient:
    app = FastAPI()
    source = StubSource(available=available)
    app.include_router(report_routes(source, formats, TOKEN))
    app.include_router(health_routes(source, StubBroker()))
    register_error_handlers(app)
    return TestClient(app)


URL = f"/internal/reports/tasks?userId={USER_ID}"


@pytest.mark.parametrize(
    "headers", [{}, {"Authorization": "Bearer nope"}, {"Authorization": TOKEN}]
)
def test_requires_the_service_token(headers: dict[str, str]) -> None:
    assert client().get(URL, headers=headers).status_code == 401


def test_returns_the_report_of_the_requested_user() -> None:
    assert client().get(URL, headers=AUTHORIZED).json()["total"] == 3
    other = client().get(f"/internal/reports/tasks?userId={uuid4()}", headers=AUTHORIZED)
    assert other.json()["total"] == 0


def test_returns_csv_when_asked() -> None:
    response = client().get(f"{URL}&format=csv", headers=AUTHORIZED)
    assert response.headers["content-type"].startswith("text/csv")
    assert response.text.startswith("generatedAt,total,")


@pytest.mark.parametrize("url", [f"{URL}&format=xml", "/internal/reports/tasks?userId=1"])
def test_rejects_invalid_parameters(url: str) -> None:
    assert client().get(url, headers=AUTHORIZED).status_code == 400


def test_a_new_format_only_needs_to_be_registered() -> None:
    class TextReport:
        media_type = "text/plain"

        def render(self, report: TaskReport) -> str:
            return f"{report.completed} done"

    extended = client(formats={**REPORT_FORMATS, "text": TextReport()})
    assert extended.get(f"{URL}&format=text", headers=AUTHORIZED).text == "3 done"


def test_without_database_it_is_alive_but_not_ready_and_reports_fail_cleanly() -> None:
    down = client(available=False)
    assert down.get("/health/live").status_code == 200
    assert down.get("/health/ready").status_code == 503
    assert down.get(URL, headers=AUTHORIZED).status_code == 503


def test_stays_ready_without_the_broker() -> None:
    response = client().get("/health/ready")
    assert response.status_code == 200
    assert response.json()["messageBroker"] == "down"
