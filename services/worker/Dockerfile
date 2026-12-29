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
# Explicit modes: a restrictive umask in the checkout must not make the code unreadable here.
COPY --chmod=0644 alembic.ini ./
COPY --chmod=0755 migrations ./migrations
COPY --chmod=0755 app ./app
# Only used on AWS, to verify the identity of RDS.
COPY --from=certs --chmod=0644 rds-global-bundle.pem /etc/ssl/certs/
USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "app"]
