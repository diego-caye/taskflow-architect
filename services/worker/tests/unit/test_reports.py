import csv
import io
import json
from dataclasses import replace
from datetime import UTC, datetime

from app.domain.report import TaskMetrics, TaskReport
from app.reports.formats import CsvReport, JsonReport

NOW = datetime(2026, 1, 10, 11, 0, tzinfo=UTC)
REPORT = TaskReport.from_metrics(
    TaskMetrics(pending=1, in_progress=1, completed=2, average_resolution_seconds=5400.0), NOW
)
EMPTY = TaskReport.from_metrics(TaskMetrics(0, 0, 0, None), NOW)


def test_calculates_total_and_completion_rate() -> None:
    assert (REPORT.total, REPORT.completion_rate) == (4, 0.5)


def test_rounds_as_the_contract_says() -> None:
    report = TaskReport.from_metrics(TaskMetrics(2, 0, 1, 10.123456), NOW)
    assert (report.completion_rate, report.average_resolution_seconds) == (0.3333, 10.123)


def test_without_tasks_there_is_no_rate_instead_of_zero() -> None:
    assert (EMPTY.total, EMPTY.completion_rate, EMPTY.average_resolution_seconds) == (0, None, None)


def test_without_completed_tasks_the_rate_is_zero_and_there_is_no_average() -> None:
    report = TaskReport.from_metrics(TaskMetrics(3, 0, 0, None), NOW)
    assert (report.completion_rate, report.average_resolution_seconds) == (0, None)


def test_json_matches_the_contract() -> None:
    assert json.loads(JsonReport().render(REPORT)) == {
        "generatedAt": "2026-01-10T11:00:00.000Z",
        "total": 4,
        "byStatus": {"pending": 1, "inProgress": 1, "completed": 2},
        "completionRate": 0.5,
        "averageResolutionSeconds": 5400,
    }


def test_csv_matches_the_contract() -> None:
    assert CsvReport().render(REPORT) == (
        "generatedAt,total,pending,inProgress,completed,completionRate,averageResolutionSeconds\r\n"
        "2026-01-10T11:00:00.000Z,4,1,1,2,0.5,5400\r\n"
    )


def test_csv_leaves_missing_values_empty_and_keeps_decimals() -> None:
    def cells(report: TaskReport) -> tuple[str, str]:
        row = next(csv.DictReader(io.StringIO(CsvReport().render(report))))
        return row["completionRate"], row["averageResolutionSeconds"]

    assert cells(EMPTY) == ("", "")
    assert cells(replace(REPORT, average_resolution_seconds=1.5)) == ("0.5", "1.5")
