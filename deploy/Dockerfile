# Build from the project folder: docker compose -f deploy/compose.yml build
FROM node:24-slim AS web
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npx vite build

FROM python:3.12-slim
RUN pip install --no-cache-dir uv && useradd --create-home --uid 10001 atlas && install -d -o atlas /data
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev
COPY atlas ./atlas
COPY fixtures ./fixtures
COPY --from=web /src/dist ./web/dist
ENV ATLAS_DATA=/data ATLAS_BIND=0.0.0.0 ATLAS_PORT=8000 ATLAS_BEHIND_PROXY=1 PATH=/app/.venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1
USER atlas
VOLUME /data
# The first start builds the synthetic data once. Later starts reuse it.
CMD ["sh", "-c", "test -f /data/atlas.sqlite || python -m atlas setup --data-only; exec python -m atlas serve"]
