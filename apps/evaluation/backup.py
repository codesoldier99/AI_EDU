"""本地演示版备份。仅恢复到新目录，不覆盖工作库。"""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
from tempfile import TemporaryDirectory
from uuid import UUID

LIVE = Path(__file__).resolve().parent / "var" / "demo-v06"
HOME = Path.home() / "AI_EDU-backups"
MAIN = "evaluation.db"
SINK = "platform-demo.db"
MANIFEST = "manifest.json"
TABLES = ("ev_project", "ev_plan", "ev_version", "ev_contribution", "ev_review",
          "ev_result", "ev_signal_outbox", "ev_blind_page", "ev_audit")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def checked_file(path):
    require(path.is_file() and not path.is_symlink(), f"缺少文件或发现链接：{path.name}")
    return path


def digest(path):
    with checked_file(path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def readonly(path):
    return closing(sqlite3.connect(checked_file(path).resolve().as_uri()+"?mode=ro",uri=True))


def snapshot(source, target):
    # backup() 包含 WAL 中已提交的记录，不能单独复制运行中的主文件。
    with readonly(source) as src, closing(sqlite3.connect(target)) as dst:
        src.backup(dst, pages=512)
        dst.execute("PRAGMA journal_mode=DELETE")


def check_db(db):
    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "数据库完整性检查失败")
    require(db.execute("PRAGMA foreign_key_check").fetchone() is None, "外键检查失败")


def inventory(directory):
    with readonly(directory/MAIN) as db:
        check_db(db)
        require(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ev_demo_student'")
                .fetchone(), "只接受本地演示数据库")
        revision = db.execute("SELECT version_num FROM alembic_version").fetchone()[0]
        counts = {name:db.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0] for name in TABLES}
        keys = {}
        for (files,) in db.execute("SELECT files FROM ev_version"):
            for item in json.loads(files):
                key = item["key"]
                require(str(UUID(key)) == key, "无效的附件编号")
                require(keys.setdefault(key,item["size"]) == item["size"], "附件元数据不一致")
        delivered = {"ev-"+r[0] for r in db.execute(
            "SELECT id FROM ev_signal_outbox WHERE status='delivered'")}
    return revision, counts, keys, delivered


def describe(directory):
    revision, counts, keys, delivered = inventory(directory)
    files = [MAIN]
    if (directory/SINK).exists() or delivered:
        with readonly(directory/SINK) as db:
            check_db(db)
            refs = {r[0] for r in db.execute("SELECT raw_ref FROM project_signal "
                        "WHERE signal_class='doc_delivery' AND metric='rubric_weighted_5'")}
            require(delivered <= refs, "演示回传库缺少已确认的交付记录")
        files.append(SINK)
    objects = directory/"objects"
    require(objects.is_dir() and objects.resolve().parent == directory.resolve(), "附件目录无效")
    for key, size in keys.items():
        require(checked_file(objects/key).stat().st_size == size, "附件长度不匹配")
        files.append("objects/"+key)
    return dict(format=1, revision=revision, counts=counts, attachments=len(keys),
                sha256={name:digest(directory/name) for name in files})


def verify(directory):
    manifest = json.loads(checked_file(directory/MANIFEST).read_text("utf-8"))
    for name in (MAIN,SINK):
        for suffix in ("-wal","-shm","-journal"):
            require(not (directory/(name+suffix)).exists(), "快照中存在活动数据库文件")
    require(digest(directory/MAIN)==manifest["sha256"][MAIN], "数据库摘要不符")
    require(describe(directory)==manifest, "备份清单不匹配，请检查文件是否损坏")
    return manifest


def backup(source=LIVE, root=HOME):
    source = source.resolve(strict=True)
    require(not root.resolve().is_relative_to(source), "备份目录应位于工作库之外")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    target = root / ("evaluation-"+stamp)
    staging = root / (".partial-"+stamp)
    staging.mkdir(mode=0o700,parents=True,exist_ok=False)
    try:
        snapshot(source/MAIN,staging/MAIN)
        _, _, keys, _ = inventory(staging)
        if (source/SINK).exists():
            snapshot(source/SINK,staging/SINK)
        (staging/"objects").mkdir()
        require((source/"objects").resolve().parent == source, "源附件目录无效")
        for key in keys:
            shutil.copyfile(checked_file(source/"objects"/key),staging/"objects"/key)
        manifest = describe(staging)
        (staging/MANIFEST).write_text(json.dumps(manifest,indent=2,sort_keys=True),encoding="utf8")
        verify(staging)
        staging.rename(target)
        return target
    except Exception:
        # 仅清理由本次调用在备份根目录下新建的暂存目录。
        if staging.resolve().parent == root.resolve() and staging.name == ".partial-"+stamp:
            shutil.rmtree(staging,ignore_errors=True)
        raise


def restore(source, target):
    manifest = verify(source)
    require(not target.resolve().is_relative_to(source.resolve()), "恢复位置不能位于备份中")
    target.mkdir(mode=0o700,parents=True,exist_ok=False)
    (target/"objects").mkdir()
    # 文件名来自复算结果，只复制校验过的文件。先复制附件，最后才让主库可见。
    for name in sorted(manifest["sha256"],key=lambda n:n==MAIN):
        path = target/name if name!=MAIN else target/"restoring.db"
        shutil.copyfile(checked_file(source/name),path)
        require(digest(path)==manifest["sha256"][name], "恢复时文件摘要不符")
    (target/"restoring.db").rename(target/MAIN)
    require(describe(target)==manifest, "恢复副本复核失败")
    (target/"restored-demo.txt").write_text(manifest["sha256"][MAIN],encoding="ascii")
    return manifest


def drill(source):
    """启动临时副本并读取授权工作台。测试产生的登录审计只在副本中。"""
    from fastapi.testclient import TestClient
    from .api import create_app
    require(not os.getenv("EV_DEMO_DATABASE_URL") and not os.getenv("EV_MINIO_ENDPOINT"),
            "演练需要隔离的本地存储")
    with TemporaryDirectory(prefix="evaluation-drill-") as folder:
        target = Path(folder)/"copy"
        manifest = restore(source,target)
        with TestClient(create_app(True,data_dir=target)) as client:
            api = "/api/evaluation"
            require(client.get(api+"/ready").json()["ready"],"恢复副本未就绪")
            require(client.get("/evaluation/").status_code==200,"前端页面不可用")
            token = client.post(api+"/demo/mentor",json={}).json()["data"]["token"]
            board = client.get(api+"/workspace?role=mentor",
                headers={"Authorization":"Bearer "+token}).json()["data"]
            require(len(board["projects"])==manifest["counts"]["ev_project"],"恢复后导师项目数量不一致")
            require(len(board["tasks"])==manifest["counts"]["ev_plan"],"恢复后里程碑数量不一致")
        require(verify(source)==manifest,"演练期间备份发生变化")
        return manifest


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    subs = cli.add_subparsers(dest="action",required=True)
    create = subs.add_parser("backup", help="备份默认本地演示库")
    create.add_argument("--drill",action="store_true",help="备份后在临时副本中演练恢复")
    for action in ("verify","restore","drill"):
        parser = subs.add_parser(action)
        parser.add_argument("snapshot",type=Path)
        if action=="restore":
            parser.add_argument("destination",type=Path)
    args = cli.parse_args()
    try:
        if args.action=="backup":
            require(not os.getenv("EV_DEMO_DATABASE_URL") and not os.getenv("EV_MINIO_ENDPOINT"),
                    "仅支持默认本地 SQLite 和本地附件目录")
            path = backup(LIVE,HOME)
            print(path)
            result = drill(path) if args.drill else verify(path)
        elif args.action=="verify":
            result = verify(args.snapshot)
        elif args.action=="drill":
            result = drill(args.snapshot)
        else:
            result = restore(args.snapshot,args.destination)
        print(json.dumps({k:v for k,v in result.items() if k!="sha256"}))
    except (OSError,ValueError,sqlite3.Error,KeyError,TypeError,IndexError,AttributeError,RuntimeError) as exc:
        cli.exit(1,f"操作未完成：{exc}\n")


if __name__=="__main__":
    main()
