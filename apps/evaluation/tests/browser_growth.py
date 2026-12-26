"""独立数据库测试学生档案和演示切换。"""
import os
from pathlib import Path
from .browser_flow import expect, isolated_demo, sync_playwright


if __name__ == "__main__":
    with isolated_demo() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge" if os.name == "nt" else None)
        page = browser.new_page(viewport={"width":1360,"height":940})
        page.set_default_timeout(5000)
        page.goto(url+"/evaluation/")

        def click(name):
            page.get_by_role("button", name=name, exact=True).click()

        page.locator("select").first.select_option("student")
        click("进入工作台")
        click("成长档案")
        expect(page.locator(".growth-plot")).to_be_visible()
        picker = page.get_by_label("选择项目")
        picker.select_option(index=1)
        expect(page.locator(".growth-detail").first).to_be_visible()
        assert page.locator(".growth-plot circle").count() == 0
        click("预览示例档案")
        expect(page.locator(".growth-plot circle")).to_have_count(3)
        expect(page.locator(".growth-detail")).to_have_count(3)
        if os.getenv("EV_GROWTH_SCREEN"):
            page.screenshot(path=Path(os.environ["EV_GROWTH_SCREEN"]), full_page=True)
        page.get_by_label("筛选档案测点").select_option("T5")
        expect(page.locator(".growth-detail")).to_have_count(1)
        expect(page.get_by_text("演示录像 02:15", exact=False)).to_be_visible()
        for width in (1360, 390):
            page.set_viewport_size({"width":width, "height":900})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        click("返回我的档案")
        expect(page.locator(".growth-plot circle")).to_have_count(0)
        page.get_by_role("button", name="查看里程碑").first.click()
        expect(page.locator(".growth-plot")).to_have_count(0)
        browser.close()
        print("PASS: growth, project, empty scores, sample, filters, mobile, details")
