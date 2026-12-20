import os
from .browser_flow import expect, isolated_demo, sync_playwright

with isolated_demo() as url, sync_playwright() as pw:
    browser = pw.chromium.launch(channel="msedge" if os.name == "nt" else None)
    page = browser.new_page(viewport={"width":1440, "height":960})
    page.set_default_timeout(5000)
    page.goto(url+"/evaluation/")

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    click("进入工作台")
    click("成绩看板")
    expect(page.get_by_text("暂无个人成绩", exact=False)).to_be_visible()
    click("预览示例数据")
    expect(page.get_by_role("img", name="五维评分雷达图")).to_be_visible()
    page.locator(".score-item").last.click()
    expect(page.get_by_text("样例学生 9")).to_be_visible()
    page.get_by_label("筛选项目").select_option("1")
    expect(page.locator(".score-item")).to_have_count(1)
    page.get_by_label("筛选测点").select_option("T5")
    expect(page.get_by_text("当前筛选范围没有里程碑。")).to_be_visible()
    page.get_by_label("筛选测点").select_option("T3")
    for width in (1440, 390):
        page.set_viewport_size({"width":width,"height":900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    click("返回工作台数据")
    expect(page.get_by_text("暂无个人成绩", exact=False)).to_be_visible()
    click("打开里程碑")
    expect(page.locator(".score-item")).to_have_count(0)
    browser.close()
    print("PASS: dashboard, filters, mobile, sample isolation, detail")
