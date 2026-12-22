# glassbowl-server

The Glassbowl API: FastAPI over Postgres (SQLAlchemy 2 async with asyncpg, Alembic migrations in `migrations/`). Layers are routes (`api/`), services (`services/`) and repositories (`repositories/`).

```sh
just db-up        # Postgres in Docker
just migrate      # apply migrations
just serve        # the API with reload on http://localhost:8000
just test-server  # the server tests, including those that need Postgres
```

Documentation:

- [Server](../docs/code/server.md): layers, code map and every route.
- [Configuration](../docs/operations/configuration.md): settings (`GB_DATABASE_URL`, `GB_EMAIL_*`, `GB_LIMITS_*`…).
- Behaviour: [draws](../docs/product/draws.md), [verification](../docs/product/verification.md), [live updates](../docs/product/live-updates.md), [entry lists](../docs/product/entry-lists.md), [plans and payments](../docs/product/plans-and-payments.md), [accounts and security](../docs/product/accounts-and-security.md).
- [Development](../docs/code/development.md) (migrations included), [testing](../docs/code/testing.md) and [deployment](../docs/operations/deployment.md).
