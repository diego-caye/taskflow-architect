import csv
import io
import json
from datetime import datetime
from typing import Protocol

from app.domain.report import TaskReport


class ReportFormat(Protocol):
    """A way to render the report. To add one, implement this and register it in `app.main`."""

    media_type: str

    def render(self, report: TaskReport) -> str | bytes: ...


def _timestamp(value: datetime) -> str:
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class JsonReport:
    media_type = "application/json"

    def render(self, report: TaskReport) -> str:
        return json.dumps(
            {
                "generatedAt": _timestamp(report.generated_at),
                "total": report.total,
                "byStatus": {
                    "pending": report.pending,
                    "inProgress": report.in_progress,
                    "completed": report.completed,
                },
                "completionRate": report.completion_rate,
                "averageResolutionSeconds": report.average_resolution_seconds,
            }
        )


class CsvReport:
    # It only has numbers and a date generated here. Any column with user text would need
    # protection against formula injection.
    media_type = "text/csv"

    def render(self, report: TaskReport) -> str:
        row = {
            "generatedAt": _timestamp(report.generated_at),
            "total": report.total,
            "pending": report.pending,
            "inProgress": report.in_progress,
            "completed": report.completed,
            "completionRate": _number(report.completion_rate),
            "averageResolutionSeconds": _number(report.average_resolution_seconds),
        }
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=list(row))
        writer.writeheader()
        writer.writerow(row)
        return output.getvalue()


def _number(value: float | None) -> str:
    """An empty cell means "no data". Whole numbers go without decimals, as in the JSON format."""
    if value is None:
        return ""
    return str(int(value)) if value.is_integer() else str(value)
