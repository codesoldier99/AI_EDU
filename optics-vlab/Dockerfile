FROM python:3.12-slim
WORKDIR /app
COPY web ./web
COPY server ./server
COPY config.example.json ./config.json
RUN useradd -r vlab && mkdir -p var && chown vlab var
USER vlab
EXPOSE 8910
ENV PYTHONUNBUFFERED=1
CMD ["python", "server/app.py", "--config", "config.json", "--port", "8910"]
