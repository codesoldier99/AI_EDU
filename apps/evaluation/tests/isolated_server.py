"""UI 测试专用。调用方关闭管道后让 Uvicorn 正常释放数据库连接。"""
import os
import sys
from threading import Thread

import uvicorn

from apps.evaluation.api import create_app


def wait_for_parent(server):
    sys.stdin.buffer.read()
    server.should_exit = True


if __name__ == "__main__":
    if not os.environ.get("EV_DEMO_DATABASE_URL", "").endswith("/ui.db"):
        raise RuntimeError("需要独立测试库")
    server = uvicorn.Server(uvicorn.Config(create_app(True), host="127.0.0.1", port=0,
                                           proxy_headers=False, access_log=False))
    Thread(target=wait_for_parent, args=(server,), daemon=True).start()
    server.run()
