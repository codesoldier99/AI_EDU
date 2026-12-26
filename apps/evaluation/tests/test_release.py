"""正式模式只用一次性签名密钥和隔离的临时数据库。"""
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import jwt
import yaml
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from apps.evaluation.api import create_app
from apps.evaluation.run import configure_container

ROOT = Path(__file__).resolve().parents[1]
API = "/api/evaluation"


class ReleaseFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        key = self.tmp/"public.pem"
        key.write_bytes(self.private.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
        self.enterContext(patch.dict(os.environ, EV_DATABASE_URL="sqlite:///"+(self.tmp/"db").as_posix(),
            EV_ISSUER="test",EV_AUDIENCE="aiedu",EV_PUBLIC_KEY_FILE=str(key), EV_MINIO_ENDPOINT=""))
        os.environ.pop("EV_DATABASE_URL_FILE", None)


class Release(ReleaseFixture):
    def test_release_authentication(self):
        client = self.enterContext(TestClient(create_app(False,data_dir=self.tmp)))
        now = int(time.time())
        claims = dict(iss="test", aud="aiedu", sub="visitor", iat=now, exp=now+120)
        def session(values):
            token = jwt.encode(values, self.private, algorithm="RS256")
            return client.get(API+"/session", headers={"Authorization": "Bearer "+token})
        self.assertEqual(session(claims).json()["data"], {"roles":[]})
        for changes in [dict(iss="other"), dict(aud="other"), dict(sub="  "), dict(exp=now-1),
                        dict(iat=now+3600), dict(exp=None)]:
            self.assertEqual(session({**claims,**changes}).status_code,401)
        for k in claims:
            self.assertEqual(session({a:b for a,b in claims.items() if a!=k}).status_code,401)
        self.assertEqual(client.get(API+"/session").status_code,401)
        self.assertEqual(client.post(API+"/demo/mentor",json={}).status_code,404)
        self.assertEqual(client.get(API+"/openapi.json").status_code,404)
        self.assertEqual(client.get(API+"/mode").json()["data"]["choices"],[])
        self.assertEqual(client.post(API+"/signals/demo-dispatch",json={}).status_code,404)

    def test_headers_and_readiness(self):
        app = create_app(False,data_dir=self.tmp)
        client = self.enterContext(TestClient(app))
        self.assertEqual(client.get(API+"/ready").json(),{"ready":True})
        with patch.object(app.state.storage, "ready", side_effect=OSError("internal endpoint")):
            result = client.get(API+"/ready")
            self.assertEqual(result.status_code,503)
            self.assertEqual(result.json(),{"ready":False})
        denied=client.post(API+"/milestones",headers={"Content-Length":str(66*1024**2)})
        self.assertEqual(denied.status_code,413)
        for response in [denied,result,client.get(API+"/session")]:
            self.assertEqual(response.headers["cache-control"],"no-store")
            self.assertEqual(response.headers["x-content-type-options"],"nosniff")
            self.assertIn("frame-ancestors 'none'",response.headers["content-security-policy"])
        self.assertIn("default-src 'self'",client.get("/evaluation/").headers["content-security-policy"])

    def test_pilot_preflight_is_formal_only(self):
        with patch.dict(os.environ, EV_DEMO_DATABASE_URL="",
                        EV_MINIO_ENDPOINT=""), TestClient(create_app(True, data_dir=self.tmp/"demo")) as client:
            self.assertEqual(client.get(API+"/pilot/preflight").status_code, 404)

    def test_invalid_configuration(self):
        with patch.dict(os.environ, EV_AUDIENCE=" "):
            with self.assertRaises(ValueError):
                create_app(False,data_dir=self.tmp)
        with patch.dict(os.environ, EV_MINIO_USER="local", EV_MINIO_PASSWORD="placeholder",
                        EV_MINIO_ENDPOINT="local",EV_MINIO_BUCKET="local"):
            with self.assertRaisesRegex(ValueError,"PostgreSQL"):
                configure_container()
            with patch.dict(os.environ,EV_DATABASE_URL="postgresql+psycopg://local/db",EV_MINIO_TLS="0"):
                with self.assertRaisesRegex(ValueError,"TLS"):
                    configure_container()

    def test_secrets_and_compose(self):
        overlay = yaml.safe_load((ROOT/"compose.roster.yaml").read_text("utf-8"))
        roster = overlay["services"]["evaluation"]
        mount, = roster["volumes"]
        self.assertTrue(mount["read_only"])
        self.assertFalse(mount["bind"]["create_host_path"])
        self.assertEqual(mount["target"], roster["environment"]["EV_PLATFORM_SQLITE"])
        self.assertIn("student_map", roster["secrets"])
        config = yaml.safe_load((ROOT/"compose.campus.yaml").read_text("utf-8"))
        app = config["services"]["evaluation"]
        self.assertNotIn("--demo",app["command"])
        self.assertTrue(app["read_only"])
        self.assertEqual(app["ports"],["127.0.0.1:8918:8915"])
        self.assertEqual(set(app["secrets"]), set(config["secrets"]))
        env=dict(EV_MINIO_ENDPOINT="local", EV_MINIO_BUCKET="local", EV_PUBLIC_KEY_FILE="key",
                 EV_ISSUER="issuer", EV_AUDIENCE="audience")
        for k, value in dict(EV_DATABASE_URL="postgresql+psycopg://local/db",
                             EV_MINIO_USER="test",EV_MINIO_PASSWORD="test").items():
            path=self.tmp/k
            path.write_text(value+"\n",encoding="utf-8")
            env[k+"_FILE"]=str(path)
            self.assertIn(k+"_FILE", app["environment"])
            self.assertNotIn(k, app["environment"])
        with patch.dict(os.environ,env,clear=True):
            configure_container()
            self.assertEqual(os.environ["EV_MINIO_CREATE_BUCKET"],"0")
            self.assertEqual(os.environ["EV_DATABASE_URL"],"postgresql+psycopg://local/db")
            with self.assertRaises(ValueError):
                configure_container()
