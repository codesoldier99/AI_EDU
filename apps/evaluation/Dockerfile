FROM node:24-bookworm-slim AS frontend
WORKDIR /web
COPY apps/evaluation/web/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY apps/evaluation/web/ ./
RUN npm run build

FROM python:3.14-slim
WORKDIR /srv
COPY apps/evaluation/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY data/seed/projects.yaml data/seed/projects_dac.yaml ./data/seed/
COPY packages/__init__.py ./packages/
COPY packages/core ./packages/core
COPY packages/adapters/__init__.py packages/adapters/base.py packages/adapters/evaluation.py ./packages/adapters/
COPY migrations/*.sql ./migrations/
COPY packages/evaluation ./packages/evaluation
COPY apps/__init__.py ./apps/
COPY apps/evaluation/*.py ./apps/evaluation/
COPY apps/evaluation/migrations ./apps/evaluation/migrations
COPY --from=frontend /web/dist-v06 ./apps/evaluation/web/dist-v06
RUN useradd --system --uid 10001 evuser && mkdir -p apps/evaluation/var && chown evuser apps/evaluation/var
USER evuser
EXPOSE 8915
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8915/api/evaluation/ready', timeout=8).close()"]
CMD ["python", "-m", "apps.evaluation.run", "--container", "--port", "8915"]
