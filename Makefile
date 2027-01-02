API = uv run --frozen --directory apps/api
WEB = pnpm --dir apps/web
TEST_DB = CITEVAULT_DB_NAME=citevault_test
STUDY = CITEVAULT_DB_NAME=citevault_study $(API)
COMPOSE = docker compose -f compose.yaml
WITH_IMPORTS = $(COMPOSE) -f compose.imports.yaml
WITH_LAYOUT = $(WITH_IMPORTS) -f compose.layout.yaml
READY = up --build --wait --wait-timeout 180
export NEXT_TELEMETRY_DISABLED = 1

.PHONY: setup db migrate seed api web demo replay contracts lint test test-db test-web e2e e2e-api e2e-imports models eval-smoke eval-answers evaluate refresh-study study worker worker-models worker-docling worker-check mcp mcp-example

.PHONY: configure up browse up-layout check-layout-image stop verify-local e2e-browsers

configure:
	python3 scripts/configure.py

up: STACK = $(WITH_IMPORTS)
browse: STACK = $(COMPOSE)
up-layout: STACK = $(WITH_LAYOUT)
up browse up-layout: configure
	$(STACK) $(READY)
	@echo "Open http://$$($(COMPOSE) port web 8080)/ or run make verify-local"

verify-local:
	$(COMPOSE) exec -T api python -I - < scripts/verify_local.py

check-layout-image: configure
	$(WITH_LAYOUT) build worker
	$(WITH_LAYOUT) run --rm --no-deps -T --volume "./data/seed/docs:/samples:ro" worker python -I - /samples < apps/api/tests/layout_probe.py

stop:
	$(WITH_IMPORTS) stop

setup: configure
	uv sync --frozen --directory apps/api
	$(WEB) install --frozen-lockfile

db:
	docker compose up --wait postgres

migrate:
	$(API) python -m citevault.adapters.db.bootstrap
	$(API) alembic upgrade head

seed: migrate
	$(API) python -m citevault.seed

study:
	$(STUDY) python -m citevault.adapters.db.bootstrap
	$(STUDY) alembic upgrade head
	$(STUDY) python -m citevault.seed

worker:
	$(API) python -m citevault.worker.runner

worker-models:
	$(API) --group worker python -m citevault.worker.models

worker-docling: worker-models
	CITEVAULT_WORKER_PARSER=docling $(API) --group worker python -m citevault.worker.runner

worker-check: worker-models
	CITEVAULT_TEST_DOCLING=1 $(API) --group worker pytest -q tests/test_layout.py

api: models
	$(API) uvicorn citevault.main:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log --no-proxy-headers

web:
	$(WEB) run dev

mcp:
	@$(API) --no-sync python -I -m citevault.mcp.server

mcp-example: models study
	$(API) python ../../scripts/mcp_walkthrough.py

.PHONY: traces verify-public transfer-plan transfer transfer-db vector-replay vector-study passage-check passage-study interval-study
traces:
	$(API) python -m citevault.traces

verify-public:
	$(API) python ../../scripts/verify_pages.py

transfer-plan:
	$(API) python -m citevault.evaluation.transfer --plan

transfer:
	$(API) python -m citevault.evaluation.transfer
	$(API) python -m citevault.evaluation.transfer.reader --check

transfer-db: models study
	$(STUDY) python -m citevault.evaluation.transfer.recheck

interval-study: models study
	$(STUDY) python -m citevault.evaluation.intervals

vector-replay:
	$(API) python -m citevault.evaluation.scale

vector-study:
	$(TEST_DB) $(API) python -m citevault.adapters.db.bootstrap
	$(TEST_DB) $(API) python -m citevault.evaluation.scale --measure

passage-check:
	$(API) python -m citevault.evaluation.passages

passage-study: models
	$(TEST_DB) $(API) python -m citevault.adapters.db.bootstrap
	$(TEST_DB) $(API) python -m citevault.evaluation.passages --measure

demo: setup db replay
	$(API) python ../../scripts/preview.py

replay: models study
	$(STUDY) python -m citevault.export replay
	CITEVAULT_REPLAY=1 $(WEB) run build
	$(API) python -m citevault.site

contracts:
	$(API) python -m citevault.export openapi
	$(WEB) run contracts

lint:
	$(API) ruff check src tests alembic ../../scripts ../../data/seed/build_seed_pdfs.py ../../data/claims/publish.py
	$(API) ruff format --check src tests alembic ../../scripts ../../data/seed/build_seed_pdfs.py ../../data/claims/publish.py
	$(API) mypy src tests alembic ../../scripts ../../data/seed/build_seed_pdfs.py ../../data/claims/publish.py
	$(WEB) run lint
	$(WEB) run typecheck

test-db: models
	$(TEST_DB) $(API) python -m citevault.adapters.db.bootstrap
	$(TEST_DB) $(API) alembic upgrade head
	$(TEST_DB) $(API) pytest -q

test-web:
	$(WEB) test

test: test-db test-web

models:
	$(API) python -m citevault.adapters.llm.flashrank

eval-smoke: models study
	$(STUDY) python -m citevault.record_embeddings
	$(STUDY) python -m citevault.evaluation.runner --smoke

eval-answers:
	$(API) python -m citevault.evaluation.check

evaluate: models study
	$(STUDY) python -m citevault.evaluation.runner --development
	$(STUDY) python -m citevault.evaluation.runner --repeat 3
	$(STUDY) python -m citevault.evaluation.check

refresh-study: models study
	$(STUDY) python -m citevault.evaluation.runner --development --write
	$(STUDY) python -m citevault.evaluation.runner --repeat 3 --write
	$(STUDY) python -m citevault.evaluation.contexts
	$(STUDY) python -m citevault.record_rewrites --write
	$(STUDY) python -m citevault.evaluation.release

e2e:
	$(WEB) run test:e2e

e2e-browsers:
	CITEVAULT_TEST_ENGINES=1 $(WEB) run test:e2e --workers=2 --grep @compat

e2e-api: models
	# Each browser suite has its own server and the normal per-peer search limit.
	CITEVAULT_TEST_LIVE=1 $(WEB) run test:e2e --workers=2 --project=desktop
	CITEVAULT_TEST_LIVE=1 $(WEB) run test:e2e --workers=2 --project=mobile

e2e-imports: models
	$(TEST_DB) $(API) python -m citevault.adapters.db.bootstrap
	# Publication replaces a seed document. Start a fresh schema for each viewport.
	CITEVAULT_TEST_LIVE=1 CITEVAULT_TEST_IMPORTS=1 $(WEB) run test:e2e imports.spec.ts publication.spec.ts --workers=1 --project=desktop
	CITEVAULT_TEST_LIVE=1 CITEVAULT_TEST_IMPORTS=1 $(WEB) run test:e2e imports.spec.ts publication.spec.ts --workers=1 --project=mobile
