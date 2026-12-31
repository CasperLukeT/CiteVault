"""Provision a dedicated PostgreSQL cluster before running migrations.

Use an isolated cluster. Never change the permissions or passwords of existing roles.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import asyncpg
import structlog

from citevault.core.config import BootstrapSettings

log = structlog.get_logger(__name__)


@asynccontextmanager
async def admin(config: BootstrapSettings, database: str) -> AsyncIterator[asyncpg.Connection]:
    connection = await asyncpg.connect(
        database=database,
        user="postgres",
        password=config.postgres_password.get_secret_value(),
        host=config.db_host,
        port=config.db_port,
        timeout=10,
    )
    try:
        yield connection
    finally:
        await connection.close()


async def bootstrap(config: BootstrapSettings) -> None:
    credentials = {
        "citevault_owner": config.owner_password,
        "citevault_app": config.app_password,
        "citevault_intake": config.intake_password,
        "citevault_audit": config.audit_password,
        "citevault_worker": config.worker_password,
    }
    if len({*credentials.values(), config.postgres_password}) != len(credentials) + 1:
        raise ValueError("Each database role requires a different password")
    database = config.db_name
    async with admin(config, "postgres") as connection:
        async with connection.transaction():
            for role, secret in credentials.items():
                flags = await connection.fetchrow(
                    """SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication,
                              EXISTS(SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
                       FROM pg_roles WHERE rolname = $1""",
                    role,
                )
                if flags is not None:
                    if any(flags):
                        raise RuntimeError(f"Unexpected privileges for {role}")
                    continue
                # Utility statements cannot bind passwords. Let PostgreSQL quote the literal.
                value = await connection.fetchval(
                    "SELECT quote_literal($1::text)", secret.get_secret_value()
                )
                await connection.execute(
                    f"CREATE ROLE {role} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD {value}"
                )
        owner = await connection.fetchval(
            "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=$1", database
        )
        if owner is None:
            await connection.execute(f"CREATE DATABASE {database} OWNER citevault_owner")
        elif owner != "citevault_owner":
            raise RuntimeError("Refusing to modify a database owned by another user")

    async with admin(config, database) as connection, connection.transaction():
        await connection.execute(f"REVOKE ALL ON DATABASE {database} FROM PUBLIC")
        await connection.execute(
            f"GRANT CONNECT ON DATABASE {database} TO citevault_app, citevault_worker"
        )
        # A local user import must never become part of a replay or benchmark run.
        if database == "citevault_study":
            await connection.execute(
                f"REVOKE CONNECT ON DATABASE {database} FROM citevault_intake,citevault_audit"
            )
        else:
            await connection.execute(
                f"GRANT CONNECT ON DATABASE {database} TO citevault_intake,citevault_audit"
            )
        await connection.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
        await connection.execute("CREATE EXTENSION IF NOT EXISTS vector")
        vector = await connection.fetchval(
            "SELECT extversion FROM pg_extension WHERE extname='vector'"
        )
        if tuple(map(int, vector.split("."))) < (0, 8, 7):
            raise RuntimeError("pgvector 0.8.7 or later is required")
    log.info("database_ready", database=database, pgvector=vector)


if __name__ == "__main__":
    asyncio.run(bootstrap(BootstrapSettings()))
