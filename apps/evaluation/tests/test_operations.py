"""用临时目录和随机回环端口验证恢复入口，原机工作库不参与。"""
from contextlib import redirect_stdout
from io import StringIO
import os
from pathlib import Path
import socket
import sys
import tempfile
from threading import Thread
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import uvicorn

from apps.evaluation import backup, check_service, run
from apps.evaluation.api import create_app


class Operations(unittest.TestCase):
    def test_backup_cli_and_recovered_service(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ,EV_DEMO_DATABASE_URL="",EV_MINIO_ENDPOINT=""))
        self.enterContext(patch.object(backup,"LIVE",tmp/"live"))
        self.enterContext(patch.object(backup,"HOME",tmp/"snapshots"))
        with TestClient(create_app(True,data_dir=backup.LIVE)) as client:
            self.assertTrue(client.get("/api/evaluation/ready").json()["ready"])
            self.command("backup","--drill")
        snap, = backup.HOME.iterdir()
        copy = tmp/"copy"
        self.command("verify",snap)
        self.command("restore",snap,copy)
        with (patch.object(sys,"argv",["run","--demo","--demo-dir",str(copy)]),
              patch.object(uvicorn,"run",side_effect=self.inspect_copy)):
            run.main()
        self.command("drill",snap)

    def command(self,*args):
        with patch.object(sys,"argv",["backup",*map(str,args)]), redirect_stdout(StringIO()) as output:
            backup.main()
        self.assertIn('"ev_project": 2',output.getvalue())

    def inspect_copy(self,app,**options):
        self.assertEqual(options["host"],"127.0.0.1")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port = sock.getsockname()[1]
            server = uvicorn.Server(uvicorn.Config(app,log_level="error"))
            worker = Thread(target=server.run,kwargs={"sockets":[sock]},daemon=True)
            worker.start()
            try:
                deadline = time.monotonic()+12
                while not server.started:
                    self.assertTrue(worker.is_alive() and time.monotonic()<deadline)
                    time.sleep(.05)
                self.assertTrue(check_service.check(port,True)["ready"])
                with self.assertRaisesRegex(ValueError,"登录模式"):
                    check_service.check(port,False)
                with self.assertRaisesRegex(ValueError,"404"):
                    check_service.fetch(port,"/api/evaluation/not-found")
            finally:
                server.should_exit = True
                worker.join(timeout=10)
