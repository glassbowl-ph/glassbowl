# The API image. Build from the repository root: docker build -f server/Dockerfile .

# glassbowl-draw's engine is the Rust core (crates/glassbowl-py), so its wheel is built here and
# only the wheel reaches the image. Keep the tag at rust-toolchain.toml's version.
FROM rust:1.98.1-slim-bookworm AS engine
COPY --from=ghcr.io/astral-sh/uv:0.12 /uv /usr/local/bin/uv
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY .cargo .cargo
COPY crates crates
COPY packages/glassbowl-draw packages/glassbowl-draw
RUN uv build --wheel --python 3.12 packages/glassbowl-draw -o /wheels

FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.12 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never

WORKDIR /app
COPY pyproject.toml uv.lock ./
# Every workspace member, so uv can read the workspace; --package installs only the server's,
# and glassbowl-draw comes from the wheel built above rather than from its sources.
COPY packages/glassbowl-draw packages/glassbowl-draw
COPY packages/glassbowl-verify packages/glassbowl-verify
COPY server server
RUN uv sync --locked --no-dev --package glassbowl-server --no-install-package glassbowl-draw
COPY --from=engine /wheels /tmp/wheels
RUN uv pip install --python /app/.venv/bin/python --no-deps /tmp/wheels/*.whl && rm -r /tmp/wheels

ENV PATH="/app/.venv/bin:$PATH"
WORKDIR /app/server
EXPOSE 8000
# Migrate, then serve. Render sets PORT; locally it defaults to 8000.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn --factory glassbowl_server.app:create_app --no-access-log --host 0.0.0.0 --port ${PORT:-8000}"]
