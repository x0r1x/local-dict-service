# syntax=docker/dockerfile:1.7

FROM node:22.14.0-bookworm-slim AS frontend
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install
COPY frontend/ ./
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.14.0-python3.12-trixie-slim AS backend
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_DEV=1 \
    UV_PYTHON_DOWNLOADS=0 \
    UV_TLS_CA_STORE=bundled
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable

FROM python:3.12-slim-trixie AS runtime
RUN groupadd --system --gid 999 app && useradd --system --gid 999 --uid 999 --create-home app
WORKDIR /app
COPY --from=backend --chown=app:app /app/.venv /app/.venv
COPY --from=frontend --chown=app:app /ui/dist /app/static
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    STATIC_DIR=/app/static \
    AWS_EC2_METADATA_DISABLED=true
USER app
EXPOSE 8080
CMD ["uvicorn", "dict_service.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8080"]
