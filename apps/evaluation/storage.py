"""本地或 MinIO 存储。仅经授权的下载接口提供原件。"""
import io
import os
import subprocess
import sys
from pathlib import Path
from threading import BoundedSemaphore
from uuid import uuid4

from packages.evaluation.repository import RuleError

MAX_FILE = 20 * 1024 * 1024
_slots = BoundedSemaphore(2)


def process_material(contents, kind, operation):
    with _slots:
        return subprocess.run([sys.executable, "-m", "apps.evaluation.raster", kind, str(operation)],
            cwd=Path(__file__).resolve().parents[2], input=contents, capture_output=True,
            timeout=12, check=True).stdout


TYPES = {"pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg", "mp4": "video/mp4"}


def read_material(upload):
    contents = upload.file.read(MAX_FILE + 1)
    if len(contents) > MAX_FILE:
        raise RuleError("单个文件不得超过 20 MB。", 413)
    ext = Path(upload.filename or "").suffix.lower().lstrip(".")
    kind = "jpg" if ext == "jpeg" else ext
    valid = {"pdf": contents.startswith(b"%PDF-"), "png": contents.startswith(b"\x89PNG\r\n\x1a\n"),
             "jpg": contents.startswith(b"\xff\xd8\xff"), "mp4": contents[4:8] == b"ftyp"}
    if not valid.get(kind) or upload.content_type not in (TYPES.get(kind), "application/octet-stream"):
        raise RuleError("文件类型不符，只能提交 PDF、PNG、JPEG 或 MP4。", 415)
    try:
        process_material(contents, kind, "validate")
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuleError("文件内容无法验证，请核对格式、文件完整性或加密状态。", 415) from exc
    return {"key": str(uuid4()), "kind": kind, "size": len(contents)}, contents


class Storage:
    def __init__(self, directory):
        self.directory = directory
        self.client = None
        self.bucket = os.getenv("EV_MINIO_BUCKET", "evaluation-originals")
        if endpoint := os.getenv("EV_MINIO_ENDPOINT"):
            from minio import Minio
            from urllib3 import PoolManager, Timeout
            options = {}
            if os.getenv("EV_MINIO_CA_FILE"):
                options["ca_certs"] = os.environ["EV_MINIO_CA_FILE"]
            self.client = Minio(endpoint, access_key=os.environ["EV_MINIO_USER"],
                secret_key=os.environ["EV_MINIO_PASSWORD"], secure=os.getenv("EV_MINIO_TLS", "1") != "0",
                http_client=PoolManager(timeout=Timeout(connect=3, read=15), retries=False, **options))
            if not self.client.bucket_exists(self.bucket):
                if os.getenv("EV_MINIO_CREATE_BUCKET", "1") != "1":
                    raise RuntimeError("请先配置已授权的附件桶。")
                self.client.make_bucket(self.bucket)
        else:
            directory.mkdir(parents=True, exist_ok=True)

    def ready(self):
        if self.client:
            return self.client.bucket_exists(self.bucket)
        return self.directory.is_dir() and os.access(self.directory, os.R_OK | os.W_OK)

    def put(self, item, contents):
        key = item["key"]
        if self.client:
            self.client.put_object(self.bucket, key, io.BytesIO(contents), len(contents),
                                   content_type=TYPES[item["kind"]])
        else:
            with (self.directory / key).open("xb") as out:
                out.write(contents)

    def get(self, key):
        if self.client:
            result = self.client.get_object(self.bucket, key)
            try:
                return result.read()
            finally:
                result.close()
                result.release_conn()
        return (self.directory / key).read_bytes()

    def discard_uncommitted(self, key):
        if self.client:
            self.client.remove_object(self.bucket, key)
        else:
            (self.directory / key).unlink(missing_ok=True)
