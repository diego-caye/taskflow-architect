from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class TaskMetrics:
    pending: int
    in_progress: int
    completed: int
    average_resolution_seconds: float | None


@dataclass(frozen=True)
class TaskReport:
    generated_at: datetime
    total: int
    pending: int
    in_progress: int
    completed: int
    completion_rate: float | None
    average_resolution_seconds: float | None

    @classmethod
    def from_metrics(cls, metrics: TaskMetrics, generated_at: datetime) -> TaskReport:
        total = metrics.pending + metrics.in_progress + metrics.completed
        average = metrics.average_resolution_seconds
        return cls(
            generated_at=generated_at,
            total=total,
            pending=metrics.pending,
            in_progress=metrics.in_progress,
            completed=metrics.completed,
            # Without data there is no rate: 0 would read as "nothing gets completed".
            completion_rate=round(metrics.completed / total, 4) if total else None,
            average_resolution_seconds=None if average is None else round(average, 3),
        )
