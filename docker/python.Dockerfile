FROM ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f AS uv

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS base
ENV CITEVAULT_ROOT=/srv/citevault \
    CITEVAULT_MODEL_DIR=/srv/models \
    PATH=/opt/venv/bin:$PATH \
    HOME=/tmp \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=1 \
    RAYON_NUM_THREADS=2
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1=12.* \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/citevault/apps/api

FROM base AS dependencies
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY apps/api/pyproject.toml apps/api/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    UV_CACHE_DIR=/root/.cache/uv uv sync --frozen --no-dev --no-install-project --no-editable

FROM dependencies AS installed
COPY apps/api/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    UV_CACHE_DIR=/root/.cache/uv uv sync --frozen --no-dev --no-editable

FROM installed AS ranked
RUN python -m citevault.adapters.llm.flashrank \
    && python -c "from citevault.adapters.llm.flashrank import LocalReranker; LocalReranker()"

FROM base AS standard
COPY --from=installed /opt/venv /opt/venv
USER 10001:10001

# Only this short-lived job has the database administrator and migration settings.
FROM standard AS setup
COPY apps/api/alembic.ini ./
COPY apps/api/alembic ./alembic
COPY data/seed /srv/citevault/data/seed
COPY data/fixtures/embeddings.* /srv/citevault/data/fixtures/
CMD ["sh", "-ec", "python -m citevault.adapters.db.bootstrap && alembic upgrade head && python -m citevault.seed"]

FROM standard AS api
COPY --from=ranked /srv/models /srv/models
COPY data/fixtures /srv/citevault/data/fixtures
COPY data/eval /srv/citevault/data/eval
CMD ["uvicorn", "citevault.main:create_app", "--factory", "--host", "127.0.0.1", "--port", "8000", "--no-access-log", "--no-proxy-headers"]

FROM standard AS worker
CMD ["python", "-m", "citevault.worker.runner"]

FROM dependencies AS layout-dependencies
RUN --mount=type=cache,target=/root/.cache/uv \
    UV_CACHE_DIR=/root/.cache/uv uv sync --frozen --no-dev --group worker --no-install-project --no-editable
COPY apps/api/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    UV_CACHE_DIR=/root/.cache/uv uv sync --frozen --no-dev --group worker --no-editable
RUN python -m citevault.worker.models

FROM base AS docling
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0=2.74.* libgl1=1.6.* \
    && rm -rf /var/lib/apt/lists/*
COPY --from=layout-dependencies /opt/venv /opt/venv
COPY --from=layout-dependencies /srv/models /srv/models
USER 10001:10001
ENV CITEVAULT_WORKER_PARSER=docling
CMD ["python", "-m", "citevault.worker.runner"]
