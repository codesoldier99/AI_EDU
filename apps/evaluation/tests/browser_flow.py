"""对已构建前端使用临时数据库，Edge 运行独立无头会话。"""
import os
from contextlib import contextmanager
from pathlib import Path
import re
import subprocess
import tempfile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[3]
APP = ROOT / "apps/evaluation"


def run_flow(browser, url, output):
    page = browser.new_page(viewport={"width": 1440, "height": 1024})
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("response", lambda r: errors.append((r.status, r.url)) if r.status >= 400 else None)
    page.goto(url+"/evaluation/")
    def btn(text):
        return page.get_by_role("button", name=text, exact=True)

    def field(name):
        return page.locator('[name="'+name+'"]')

    def login(key):
        if page.locator("header").count():
            btn("切换身份").click()
        page.locator("select").first.select_option(value=key)
        btn("进入工作台").click()
        expect(page.locator("article h1")).to_be_visible()

    def check_width():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "horizontal overflow"

    def capture(name):
        check_width()
        page.evaluate("window.scrollTo(0, 0)")
        page.screenshot(path=str(output/(name+".png")),full_page=True,animations="disabled")

    def open_task():
        page.get_by_text("障碍物识别模型",exact=True).first.click()
        expect(page.get_by_role("heading",name="障碍物识别模型")).to_be_visible()

    def decide(action):
        btn(action).click()
        page.get_by_role("checkbox", name=re.compile("本人已核对")).check()
        btn("提交决定").click()
        expect(btn("提交决定")).to_have_count(0)

    try:
        login("mentor")
        btn("新建立项").click()
        page.get_by_label("项目来源").select_option("PRJ-AGV")
        field("team").fill("星河小组")
        page.get_by_label("学生 A分工").fill("数据整理")
        page.get_by_label("学生 B分工").fill("采样核对")
        page.get_by_label("指定提交人").select_option("member")
        btn("创建项目").click()
        card = page.locator("section").filter(has_text="星河小组")
        expect(card).to_have_count(1)
        capture("team")
        card.get_by_role("button",name="发布里程碑").click()
        page.get_by_label("关联任务").select_option("T-AGV-3")
        field("instructions").fill("记录样本数、误检和失效情形，并保留匿名问答。")
        page.get_by_label("维度 1 权重").fill("20")
        expect(btn("发布任务")).to_be_disabled()
        page.get_by_label("维度 4 权重").fill("20")
        btn("问题定义与需求拆解").click()
        page.get_by_label("5 分",exact=True).fill("说明雨雾影响并解释取舍")
        capture("rubric")
        page.set_viewport_size({"width":390,"height":844})
        check_width()
        page.set_viewport_size({"width":1440,"height":1024})
        btn("发布任务").click()
        expect(page.get_by_text("等待学生提交")).to_be_visible()
        login("student")
        open_task()
        field("work").fill("归类 3 批样本")
        field("evidence").fill("报告附表 2")
        btn("保存贡献").click()
        expect(page.get_by_text("已保存到下一版")).to_be_visible()
        expect(btn("确认提交 V1")).to_have_count(0)
        login("member")
        open_task()
        field("summary").fill("三组测试均采用相同样本。低照度出现两次漏检。问答中提出补充夜间数据。")
        example = browser.new_page(viewport={"width":800,"height":360})
        example.set_content("""<body style="padding:24px;color:#193346;font:20px sans-serif">
        <p>星河小组 · 学生 B · 演示身份</p><hr>
        <h2>障碍物识别模型 · 采样记录</h2>
        <p>日间　██████████████　14 / 14</p>
        <p>夜间　████████████　　 12 / 14</p></body>""")
        field("files").set_input_files(dict(name="student-b.png",mimeType="image/png",buffer=example.screenshot()))
        example.close()
        field("checked").check()
        btn("确认提交 V1").click()
        expect(page.get_by_text("交付回执 · V1")).to_be_visible()
        page.get_by_text("提交时的分工与贡献 · V1").click()
        expect(page.get_by_text("归类 3 批样本",exact=False)).to_be_visible()
        login("mentor")
        open_task()
        btn("附件 1 · PNG").click()
        surface = page.locator(".mask-surface")
        expect(surface).to_be_visible()
        surface.scroll_into_view_if_needed()
        surface.locator("img").evaluate("img=>img.decode()")
        bounds = surface.bounding_box()
        page.mouse.move(bounds["x"]+3,bounds["y"]+3)
        page.mouse.down()
        page.mouse.move(bounds["x"]+bounds["width"]*.63,bounds["y"]+bounds["height"]*.27)
        page.mouse.up()
        expect(page.get_by_text("已遮挡 1 处")).to_be_visible()
        page.get_by_label("我已核对本页",exact=False).check()
        btn("加入送审页").click()
        expect(page.get_by_alt_text("送审副本第 1 页")).to_be_visible()
        decide("确认送审")
        done = 0
        for key in ("alpha","beta","gamma"):
            login(key)
            expect(page.get_by_text("暂无待评任务").or_(page.get_by_text("五维评价",exact=True))).to_be_visible()
            rows = page.locator("fieldset")
            if not rows.count():
                continue
            assert "星河小组" not in page.locator("body").inner_text()
            expect(page.get_by_alt_text("送审副本第 1 页")).to_be_visible()
            if not done:
                capture("anonymous")
            for i in range(5):
                rows.nth(i).get_by_role("button",name="4",exact=True).click()
                rows.nth(i).locator("textarea").fill("有对照，有待补充夜间样本。")
            btn("确认提交评分").click()
            expect(page.get_by_text("本次操作已保存。",exact=False)).to_be_visible()
            done += 1
        assert done == 2
        login("mentor")
        open_task()
        decide("验收通过")
        field("advice").fill("补充低照度下的对照组。")
        btn("发布建议").click()
        expect(page.get_by_text("补充低照度下的对照组。",exact=True)).to_be_visible()
        field("room").fill("研讨室 201")
        btn("确认排期").click()
        expect(page.get_by_text("研讨室 201",exact=True)).to_be_visible()
        page.get_by_label("确认学生 A",exact=True).check()
        page.get_by_label("学生 A个人分").fill("4.25")
        page.get_by_label("给学生 A写个人反馈").check()
        page.get_by_label("学生 A贡献亮点").fill("逐条标记了夜间样本。")
        page.get_by_label("学生 A下一步建议").fill("补上漏检率的统计。")
        page.get_by_label("本次确认依据").fill("对照样本表逐条核验")
        page.get_by_label("我已核对 1 人",exact=False).check()
        btn("确认并加入队列").click()
        expect(page.get_by_text("管理员可核对回传状态",exact=False)).to_be_visible()
        capture("accepted")
        page.set_viewport_size({"width":390,"height":844})
        login("judge")
        btn("5").click()
        field("question").fill("为什么会漏检？")
        field("answer").fill("夜间照明不足，后续补充样本。")
        capture("judge")
        btn("确认现场记录").click()
        expect(page.get_by_text("已记录 5 分")).to_be_visible()
        login("student")
        open_task()
        expect(page.get_by_text("4.25 / 5")).to_be_visible()
        expect(page.get_by_text("补上漏检率的统计。", exact=False)).to_be_visible()
        expect(page.get_by_text("对照样本表逐条核验", exact=False)).to_have_count(0)
        capture("personal-feedback")
        expect(page.get_by_text("补充低照度下的对照组。",exact=True)).to_be_visible()
        check_width()
        btn("全部里程碑").click()
        btn("成长档案").click()
        picker = page.get_by_label("选择项目")
        picker.select_option(label=picker.locator("option").filter(has_text="星河小组").inner_text())
        expect(page.get_by_text("补上漏检率的统计。",exact=False)).to_be_visible()
        page.set_viewport_size({"width":1360,"height":940})
        capture("growth-feedback")
        page.set_viewport_size({"width":390,"height":844})
        login("admin")
        expect(page.get_by_text("至少需要两份不同作品。")).to_be_visible()
        expect(page.get_by_text("平均绝对分差", exact=True)).to_be_visible()
        expect(page.get_by_text("最大绝对分差", exact=True)).to_be_visible()
        btn("回传至演示库").click()
        expect(page.get_by_text("本次已核对 1 条",exact=False)).to_be_visible()
        check_width()
        login("research")
        expect(page.get_by_text("4.25",exact=True)).to_be_visible()
        check_width()
        page.set_viewport_size({"width":1440,"height":1024})
        capture("study")
        btn("T3").click()
        expect(page.locator("tbody tr")).to_have_count(2)
        with page.expect_download() as download:
            btn("下载 CSV").click()
        contents = download.value.path().read_text("utf-8-sig")
        assert "4.25000000" in contents and "学生 A" not in contents and "星河" not in contents
        assert not errors, errors
        print("PASS: project > work > copy > review x2 > acceptance > feedback > allocation > defense > transfer > CSV")
    except Exception:
        print(errors)
        page.screenshot(path=str(output/"error.png"),full_page=True)
        raise
    finally:
        page.close()


@contextmanager
def isolated_demo():
    with tempfile.TemporaryDirectory() as folder:
        python = APP/".venv"/("Scripts/python.exe" if os.name=="nt" else "bin/python")
        env = dict(os.environ, EV_DEMO_DATABASE_URL="sqlite:///"+(Path(folder)/"ui.db").as_posix(),
                   EV_MINIO_ENDPOINT="")
        child = subprocess.Popen([str(python),"-m","apps.evaluation.tests.isolated_server"],
            cwd=ROOT, env=env, stdin=subprocess.PIPE, stderr=subprocess.PIPE, stdout=subprocess.DEVNULL,
            text=True,errors="replace")
        try:
            for line in child.stderr:
                match = re.search(r"http://127[.]0[.]0[.]1:[0-9]+",line)
                if match:
                    break
            else:
                raise RuntimeError("Test server unavailable")
            yield match.group(0)
        finally:
            child.stdin.close()
            child.wait(timeout=20)
            child.stderr.close()


if __name__ == "__main__":
    out = APP/"var"/"verification"/"screens"
    out.mkdir(parents=True,exist_ok=True)
    with isolated_demo() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge" if os.name=="nt" else None,headless=True)
        try:
            run_flow(browser, url, out)
        finally:
            browser.close()
