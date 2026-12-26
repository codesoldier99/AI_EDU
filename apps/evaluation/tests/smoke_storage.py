"""仅访问临时 PostgreSQL 和本机 Moto 模拟的 S3，使用真实 MinIO Python 客户端。"""
import argparse
import io
import os
import secrets
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from minio import Minio
from PIL import Image

from apps.evaluation.api import create_app
from apps.evaluation.database import initialize
from packages.evaluation import demo
from .bench_env import AUDIENCE, ISSUER, PG_BIN, database, db_version, identities

API = "/api/evaluation"
SERVER = """
from moto.server import ThreadedMotoServer
import sys
server = ThreadedMotoServer(ip_address="127.0.0.1", port=0, verbose=False)
server.start()
try:
    print(server.get_host_and_port()[1], flush=True)
    sys.stdin.buffer.read()
finally:
    server.stop()
"""


@contextmanager
def local_bucket(python):
    with subprocess.Popen([str(python), "-c", SERVER], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as child:
        try:
            port = int(child.stdout.readline())
            endpoint = f"127.0.0.1:{port}"
            user, password = secrets.token_hex(8), secrets.token_hex(18)
            s3 = Minio(endpoint, access_key=user, secret_key=password, secure=False)
            bucket = "isolated-evaluation"
            s3.make_bucket(bucket)
            with patch.dict(os.environ, EV_MINIO_ENDPOINT=endpoint, EV_MINIO_TLS="0",
                            EV_MINIO_USER=user, EV_MINIO_PASSWORD=password, EV_MINIO_BUCKET=bucket,
                            EV_MINIO_CA_FILE="", EV_MINIO_CREATE_BUCKET="0"):
                yield s3, bucket
        finally:
            child.stdin.close()
            child.wait(timeout=15)


def verify(tmp, url, s3, bucket):
    engine = initialize(url)
    try:
        demo.seed(engine)
        print("PostgreSQL",db_version(engine))
    finally:
        engine.dispose()
    headers = identities(tmp, demo.IDENTITIES)
    public = str(tmp/"public.pem")
    with patch.dict(os.environ, EV_DATABASE_URL=url, EV_PUBLIC_KEY_FILE=public,
                    EV_ISSUER=ISSUER, EV_AUDIENCE=AUDIENCE), TestClient(
                        create_app(False, data_dir=tmp/"files")) as client:
        assert client.get(API+"/ready").status_code == 200
        assert client.get(API+"/mode").json()["data"]["demo"] is False
        assert client.post(API+"/demo/mentor", json={}).status_code == 404
        mentor, student = headers["mentor"], headers["student"]
        tasks = client.get(API+"/workspace?role=student", headers=student).json()["data"]["tasks"]
        plan = next(task["id"] for task in tasks if task["state"] == "open")
        path = API+"/milestones/"+plan
        data = dict(summary="模拟样本",checked="true",revision=0)
        image = io.BytesIO()
        Image.new("RGB",(100,80),"white").save(image, "PNG")
        content = image.getvalue()
        good = ("files", ("picture.png",content,"image/png"))
        bad = ("files", ("broken.pdf",b"%PDF-1.4","application/pdf"))
        result = client.post(path+"/versions", headers=student, data=data, files=[good,bad])
        assert result.status_code == 415, result.status_code
        assert not list(s3.list_objects(bucket))
        result = client.post(path+"/versions", headers=student, data=data, files=[good])
        assert result.status_code == 200, result.status_code
        version = API+"/versions/"+result.json()["data"]["id"]
        assert len(list(s3.list_objects(bucket))) == 1
        assert client.get(version+"/files/0?role=mentor", headers=mentor).content == content
        assert client.get(version+"/files/0?role=student",headers=headers["third"]).status_code == 403
        copy = dict(position=0,page=1,masks=[[0,0,20,20]],confirmed=True)
        assert client.post(version+"/pages",headers=mentor,json=copy).status_code == 200
        assert client.post(path+"/decision",headers=mentor,json=dict(
            revision=1,confirmed=True,action="dispatch")).status_code == 200
        jobs = [(headers[who], j) for who in ("alpha","beta","gamma")
                for j in client.get(API+"/reviews/mine",headers=headers[who]).json()["data"]]
        assert len(jobs) == 2
        for reviewer, job in jobs:
            assert set(job) == {"id","summary","rubric","pages"}
            url = API+"/reviews/"+job["id"]
            assert client.get(version+"/files/0?role=mentor",headers=reviewer).status_code == 403
            response = client.get(url+"/pages/1",headers=reviewer)
            with Image.open(io.BytesIO(response.content)) as img:
                assert img.getpixel((10,10)) == (21,38,52)
            assert client.post(url+"/scores",headers=reviewer,json=[
                dict(mark=3,reason="模拟依据")]*5).status_code == 200
        assert client.post(path+"/decision",headers=mentor,json=dict(
            revision=1,confirmed=True,action="accept")).status_code == 200
        print("PASS: RS256, Moto S3 rollback, object permissions, masking, independent reviews, acceptance")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--moto-python",type=Path,required=True)
    cli.add_argument("--pg-bin",type=Path,default=PG_BIN)
    args=cli.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder)
        with database(tmp,"postgresql",args.pg_bin) as url, local_bucket(args.moto_python) as storage:
            verify(tmp,url,*storage)
