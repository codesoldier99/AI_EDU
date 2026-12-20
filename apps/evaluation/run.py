"""从仓库根目录启动 python -m apps.evaluation.run --demo。"""
import argparse
import os
from pathlib import Path

import uvicorn
from sqlalchemy.engine import make_url

from .api import create_app


def configure_container():
    """校内容器只使用指定的外部数据库及对象桶。"""
    for name in ("EV_DATABASE_URL", "EV_MINIO_USER", "EV_MINIO_PASSWORD"):
        path = os.getenv(name + "_FILE")
        if path:
            if os.getenv(name):
                raise ValueError(f"{name} 请仅选择一种配置方式")
            os.environ[name] = Path(path).read_text("utf-8-sig").rstrip("\r\n")
    for name in ("EV_DATABASE_URL", "EV_MINIO_USER", "EV_MINIO_PASSWORD", "EV_MINIO_ENDPOINT",
                 "EV_MINIO_BUCKET", "EV_PUBLIC_KEY_FILE", "EV_ISSUER", "EV_AUDIENCE"):
        if not os.getenv(name, "").strip():
            raise ValueError(f"缺少配置项 {name}")
    db = make_url(os.environ["EV_DATABASE_URL"])
    if db.drivername != "postgresql+psycopg" or not db.database or not db.host:
        raise ValueError("校内部署需配置独立的 PostgreSQL 数据库。")
    if os.getenv("EV_MINIO_TLS", "1") != "1":
        raise ValueError("校内部署需开启对象存储 TLS。")
    os.environ["EV_MINIO_CREATE_BUCKET"] = "0"


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--demo", action="store_true", help="虚构账号与隔离的演示库")
    cli.add_argument("--demo-dir", type=Path, help="使用本机恢复演练产生的演示副本")
    cli.add_argument("--port", type=int, default=8917)
    cli.add_argument("--container", action="store_true", help="容器网络，配合仅绑定本机的端口映射")
    options = cli.parse_args()
    if options.container and not options.demo:
        configure_container()
    if options.demo_dir:
        if (not options.demo or options.container or os.getenv("EV_DEMO_DATABASE_URL")
                or os.getenv("EV_MINIO_ENDPOINT") or not (options.demo_dir/"restored-demo.txt").is_file()
                or not (options.demo_dir/"evaluation.db").is_file()):
            cli.error("请在本地演示模式下选择已恢复的独立副本。")
    uvicorn.run(create_app(options.demo, data_dir=options.demo_dir), host="0.0.0.0" if options.container else "127.0.0.1",
                port=options.port, proxy_headers=False)


if __name__ == "__main__":
    main()
