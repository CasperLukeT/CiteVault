API = uv run --frozen --directory apps/api
WEB = pnpm --dir apps/web
TEST_DB = CITEVAULT_DB_NAME=citevault_test
export NEXT_TELEMETRY_DISABLED = 1

.PHONY: setup db migrate seed api web demo replay contracts lint test test-db test-web e2e

setup:
	python scripts/configure.py
	uv sync --frozen --directory apps/api
	$(WEB) install --frozen-lockfile

db:
	docker compose up --wait postgres

migrate:
	$(API) python -m citevault.adapters.db.bootstrap
	$(API) alembic upgrade head

seed: migrate
	$(API) python -m citevault.seed

api:
	$(API) uvicorn citevault.main:create_app --factory --host 127.0.0.1 --port 8000

web:
	$(WEB) run dev

demo: setup db seed replay
	python scripts/preview.py

replay:
	$(API) python -m citevault.export replay
	CITEVAULT_REPLAY=1 $(WEB) run build

contracts:
	$(API) python -m citevault.export openapi
	$(WEB) run contracts

lint:
	$(API) ruff check src tests alembic ../../scripts ../../data/seed/build_seed_pdfs.py
	$(API) ruff format --check src tests alembic ../../scripts ../../data/seed/build_seed_pdfs.py
	$(API) mypy src tests alembic ../../scripts ../../data/seed/build_seed_pdfs.py
	$(WEB) run lint
	$(WEB) run typecheck

test-db:
	$(TEST_DB) $(API) python -m citevault.adapters.db.bootstrap
	$(TEST_DB) $(API) alembic upgrade head
	$(TEST_DB) $(API) pytest -q

test-web:
	$(WEB) test

test: test-db test-web

e2e:
	$(WEB) run test:e2e
