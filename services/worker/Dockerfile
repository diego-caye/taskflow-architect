FROM python:3.14.11-slim AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app

FROM base AS deps
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

FROM deps AS test
RUN uv sync --frozen
ENV PATH="/app/.venv/bin:$PATH" CONTRACTS_DIR=/contracts
COPY --from=contracts . /contracts
COPY . .
CMD ["sh", "-c", "ruff check . && ruff format --check . && mypy && pytest"]

FROM base AS runtime
ENV PATH="/app/.venv/bin:$PATH"
# Fixed UID: secrets-init assigns the secret files to it.
RUN useradd --system --uid 10001 --user-group --no-create-home worker
COPY --from=deps /app/.venv ./.venv
COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "app"]
