"""系统 Python 驱动 Edge，独立虚拟环境进程负责临时正式模式服务。"""
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]


def serve():
    import socket
    import time
    from threading import Thread

    import uvicorn
    from apps.evaluation.api import create_app
    from .test_platform_sync import PlatformSync

    fixture = PlatformSync("test_signed_transfer_and_project_scope")
    try:
        fixture.setUp()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            app = create_app(False, data_dir=fixture.tmp)
            server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="error"))
            worker = Thread(target=server.run, kwargs={"sockets":[sock]}, daemon=True)
            worker.start()
            try:
                deadline = time.monotonic()+15
                while not server.started:
                    if not worker.is_alive() or time.monotonic()>deadline:
                        raise RuntimeError("临时服务启动失败")
                    time.sleep(.05)
                # 仅向父测试进程的专用管道发送临时凭据。
                print(json.dumps([sock.getsockname()[1],fixture.admin]), flush=True)
                if sys.stdin.readline().strip() == "sync":
                    fixture.assertEqual(fixture.sink.scalar("SELECT count(*) FROM project_signal"),0)
                    result = fixture.command(fixture.command()["fingerprint"])
                    fixture.assertEqual(result["sent"],1)
                    print("done",flush=True)
                    sys.stdin.readline()
            finally:
                server.should_exit = True
                worker.join(timeout=10)
    finally:
        fixture.doCleanups()


def check(output=None):
    from playwright.sync_api import expect, sync_playwright
    from apps.evaluation.check_service import check as inspect_service
    out = Path(output) if output is not None else ROOT/"docs/ai-edu-03/output/platform"
    out.mkdir(parents=True,exist_ok=True)
    python = ROOT/"apps/evaluation/.venv"/("Scripts/python.exe" if os.name=="nt" else "bin/python")
    with subprocess.Popen([str(python),"-m","apps.evaluation.tests.browser_platform","--fixture"],
                          cwd=ROOT,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as child:
        try:
            port, token = json.loads(child.stdout.readline())
            assert inspect_service(port, False)["ready"]
            origin = f"http://127.0.0.1:{port}"
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="msedge" if os.name=="nt" else None)
                page = browser.new_page(viewport={"width":1360,"height":920})
                page.set_default_timeout(8000)
                page.route(origin+"/api/evaluation/**",lambda r:r.continue_(
                    headers={**r.request.headers,"Authorization":"Bearer "+token}))
                page.goto(origin+"/evaluation/")
                page.get_by_text("回传预检",exact=True).click()
                expect(page.get_by_text("本批 1 条 · 可核对 1 条")).to_be_visible()
                expect(page.get_by_text("回传至演示库")).to_have_count(0)
                page.screenshot(path=out/"preflight.png")
                child.stdin.write("sync\n")
                child.stdin.flush()
                assert child.stdout.readline().strip()=="done"
                page.get_by_text("更新队列").click()
                expect(page.get_by_text("已核对 1",exact=True)).to_be_visible()
                page.get_by_text("查看投递记录").click()
                expect(page.get_by_text("已回传",exact=True)).to_be_visible()
                expect(page.get_by_text("平台项目 P01")).to_be_visible()
                page.screenshot(path=out/"receipt.png")
                page.get_by_role("button", name="核对试用条件").click()
                expect(page.get_by_text("来源项目没有可发布的任务", exact=True)).to_be_visible()
                expect(page.get_by_text("已有两名初评，需准备一名可追加的评审", exact=True)).to_be_visible()
                page.get_by_role("region", name="试用前检查").screenshot(path=out/"pilot-readiness.png")
                page.set_viewport_size({"width":390,"height":844})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                browser.close()
        finally:
            child.stdin.close()
            child.wait(timeout=20)
    assert child.returncode==0
    print("PASS: formal admin > read-only preflight > isolated CLI sync > receipt > pilot readiness")


if __name__ == "__main__":
    if sys.argv[1:]==["--fixture"] and not sys.stdout.isatty():
        serve()
    else:
        check()
