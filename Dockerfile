FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS assets

WORKDIR /build

COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm ci
COPY frontend ./frontend
RUN cd frontend && npm run build

COPY mcp/package.json mcp/package-lock.json ./mcp/
RUN cd mcp && npm ci
COPY mcp ./mcp
RUN cd mcp && npm run build && npm prune --omit=dev

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY backend/requirements-runtime.lock ./backend/requirements-runtime.lock
RUN python -m pip install --no-cache-dir -r backend/requirements-runtime.lock \
    && useradd --create-home --uid 10001 pesalens

COPY --from=assets /usr/local/bin/node /usr/local/bin/node
COPY --from=assets /build/frontend/dist ./frontend/dist
COPY --from=assets /build/mcp/dist ./mcp/dist
COPY --from=assets /build/mcp/node_modules ./mcp/node_modules
COPY --from=assets /build/mcp/package.json ./mcp/package.json
COPY backend ./backend

RUN chown -R pesalens:pesalens /app
USER pesalens

EXPOSE 10000
CMD ["sh", "-c", "exec python -m uvicorn pesalens.main:app --app-dir /app/backend --host 0.0.0.0 --port ${PORT:-10000} --workers 1 --proxy-headers --forwarded-allow-ips='*'"]
