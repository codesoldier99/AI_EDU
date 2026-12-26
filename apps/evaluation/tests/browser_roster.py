"""在临时库验证 CSV 导入、项目授权与学生身份切换。"""
import os

from .browser_flow import expect, isolated_demo, sync_playwright


if __name__ == "__main__":
    with isolated_demo() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge" if os.name == "nt" else None, headless=True)
        page = browser.new_page()
        page.set_default_timeout(6000)
        page.goto(url+"/evaluation/")

        def click(name):
            page.get_by_role("button", name=name, exact=True).click()

        click("进入工作台")
        click("项目与团队")
        page.locator("summary").first.click()
        with page.expect_download() as download:
            click("下载模板")
        page.locator('input[type=file]').set_input_files(str(download.value.path()))
        click("确认导入 2 人")
        expect(page.get_by_text("已新增 2 人", exact=False)).to_be_visible()
        page.get_by_label("搜索学生").fill("EV-D001")
        expect(page.get_by_text("示例甲 · EV-D001", exact=True)).to_be_visible()
        click("新建立项")
        page.locator('[name=title]').fill("名单验证")
        page.locator('[name=team]').fill("测试团队")
        page.get_by_role("checkbox", name="学生 A").uncheck()
        page.get_by_role("checkbox", name="学生 B").uncheck()
        page.get_by_role("checkbox", name="示例甲 · EV-D001").check()
        page.get_by_label("示例甲 · EV-D001分工").fill("研发")
        click("创建项目")
        expect(page.get_by_text("名单验证", exact=True)).to_be_visible()
        page.locator("section").filter(has_text="名单验证").get_by_text("调整成员与分工").click()
        page.get_by_label("查找候选学生").fill("EV-D002")
        page.get_by_role("checkbox", name="示例乙 · EV-D002").check()
        page.get_by_label("示例乙 · EV-D002分工").fill("测试")
        page.get_by_role("checkbox", name="示例甲 · EV-D001").click()
        expect(page.get_by_label("指定提交人")).to_have_value("EV-D002")
        click("确认调整成员")
        expect(page.get_by_text("学号 EV-D002", exact=False)).to_be_visible()
        click("切换身份")
        page.locator("select").first.select_option("EV-D001")
        click("进入工作台")
        click("项目与团队")
        expect(page.get_by_text("你还没有加入项目。")).to_be_visible()
        click("切换身份")
        page.locator("select").first.select_option("EV-D002")
        click("进入工作台")
        click("项目与团队")
        expect(page.get_by_text("名单验证", exact=True)).to_be_visible()
        expect(page.get_by_text("学号 EV-D002", exact=False)).to_be_visible()
        browser.close()
        print("PASS: CSV > preview > import > search > project > student login")
