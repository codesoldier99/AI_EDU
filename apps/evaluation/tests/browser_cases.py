"""十条独立 UI 场景。每条均启用新的演示库，不使用现有演示会话。"""
import os
import re
import unittest
from playwright.sync_api import sync_playwright, expect
from browser_flow import APP, isolated_demo, run_flow

LIBRARY = "检索方案对比"
OPEN = "原型与异常验证"


class BrowserCases(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel="msedge" if os.name=="nt" else None, headless=True)
        cls.output = APP/"var"/"verification"/"screens"
        cls.output.mkdir(parents=True,exist_ok=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.url = self.enterContext(isolated_demo())
        if self._testMethodName=="test_full_workflow":
            return
        self.p=self.browser.new_page(viewport={"width":1300,"height":900})
        self.addCleanup(self.p.close)
        self.p.set_default_timeout(5000)
        self.errors=[]
        self.p.on("pageerror",lambda e:self.errors.append(str(e)))
        self.p.goto(self.url+"/evaluation/")

    def tearDown(self):
        self.assertFalse(getattr(self,"errors",[]))

    def button(self,name):
        return self.p.get_by_role("button",name=name,exact=True)

    def field(self,name):
        return self.p.locator('[name="'+name+'"]')

    def login(self,who):
        if self.p.locator("header").count():
            self.button("切换身份").click()
        self.p.locator("select").first.select_option(who)
        self.button("进入工作台").click()
        expect(self.p.locator("article h1")).to_be_visible()

    def open(self,who,name=LIBRARY):
        self.login(who)
        self.p.locator(".entryrow").filter(has_text=name).click()
        expect(self.p.get_by_role("heading",name=name,exact=True)).to_be_visible()

    def submit(self,n=1):
        self.field("summary").fill("两轮实验使用相同设备，分开记录误报与漏报。")
        if n>1:
            self.field("changes").fill("补充失效说明")
        self.field("checked").check()
        self.button("确认提交 V"+str(n)).click()
        expect(self.p.get_by_text("交付回执 · V"+str(n),exact=True)).to_be_visible()

    def decide(self,action):
        self.button(action).click()
        if action=="退回补交":
            self.p.get_by_label("退回原因",exact=False).fill("需要补充边界条件")
        self.p.get_by_role("checkbox",name=re.compile("本人已核对")).check()
        self.button("提交决定").click()
        expect(self.button("提交决定")).to_have_count(0)

    def dispatch(self):
        self.open("mentor")
        self.decide("确认送审")

    def has_work(self,who):
        self.login(who)
        expect(self.p.get_by_text("暂无待评任务").or_(self.p.get_by_text("五维评价",exact=True))).to_be_visible()
        return self.p.locator("fieldset").count()==5

    def rate(self,score):
        for row in self.p.locator("fieldset").all():
            row.get_by_role("button",name=str(score),exact=True).click()
            row.locator("textarea").fill("可根据附表复算")
        self.button("确认提交评分").click()
        expect(self.p.get_by_text("本次操作已保存。",exact=False)).to_be_visible()

    def test_full_workflow(self):
        run_flow(self.browser,self.url,self.output)

    def test_return_and_resubmit(self):
        self.open("mentor")
        self.decide("退回补交")
        self.open("student")
        expect(self.p.get_by_text("需要补充边界条件",exact=False)).to_be_visible()
        self.submit(2)
        self.open("mentor")
        expect(self.p.get_by_text("补充失效说明",exact=False)).to_be_visible()
        self.p.locator("summary").filter(has_text=re.compile("^V1")).click()
        expect(self.p.get_by_text("需要补充边界条件",exact=False)).to_be_visible()

    def test_automatic_third_reviewer(self):
        self.dispatch()
        completed=set()
        for _ in range(2):
            for who in ("alpha","beta","gamma"):
                if who not in completed and self.has_work(who):
                    if len(completed)==2:
                        expect(self.p.locator("body")).not_to_contain_text("第三评审")
                    self.rate([2,4,3][len(completed)])
                    completed.add(who)
        self.assertEqual(len(completed),3)
        self.open("mentor")
        expect(self.p.get_by_text("已收 3 份评审")).to_be_visible()
        expect(self.p.get_by_text("平均分",exact=False)).to_contain_text("3.00")

    def test_anonymity_report(self):
        self.dispatch()
        for who in ("alpha","beta","gamma"):
            if self.has_work(who):
                self.p.get_by_text("报告身份线索",exact=True).click()
                self.p.locator("details input[type=checkbox]").check()
                self.button("报告并停止本轮").click()
                expect(self.p.get_by_text("暂无待评任务")).to_be_visible()
                break
        self.open("student")
        expect(self.p.get_by_text("匿名核查退回",exact=False)).to_be_visible()
        self.submit(2)
        self.open("mentor")
        expect(self.button("确认送审")).to_be_visible()

    def test_change_representative(self):
        self.login("mentor")
        self.button("项目与团队").click()
        self.p.locator("section").filter(has_text="自习室余位看板").get_by_text("调整成员与分工").click()
        self.p.get_by_label("指定提交人").select_option("member")
        self.button("保存分工").click()
        expect(self.p.get_by_text("已保存团队信息",exact=False)).to_be_visible()
        self.open("student",OPEN)
        expect(self.p.get_by_text("由本组提交人统一交付",exact=False)).to_be_visible()
        self.open("member",OPEN)
        self.submit()

    def test_unlisted_student_cannot_see_new_project(self):
        self.login("mentor")
        self.button("新建立项").click()
        self.field("title").fill("图像采集工具")
        self.field("team").fill("北斗")
        for index in range(3):
            self.p.locator(".person input[type=checkbox]").nth(index).click()
        self.p.get_by_label("学生 C分工").fill("实现工具")
        self.button("创建项目").click()
        self.p.locator("section").filter(has_text="北斗").get_by_text("发布里程碑").click()
        self.field("title").fill("采集任务")
        self.field("instructions").fill("记录难例")
        self.button("发布任务").click()
        expect(self.p.get_by_text("等待学生提交")).to_be_visible()
        self.open("third","采集任务")
        self.submit()
        self.login("student")
        expect(self.p.locator(".entryrow").filter(has_text="采集任务")).to_have_count(0)
        self.open("mentor","采集任务")
        expect(self.button("确认送审")).to_be_visible()

    def test_pdf_second_page_withdrawal(self):
        temp=self.browser.new_page()
        temp.set_content('<p style="break-after:page">First page</p><p>Second page</p>')
        pdf=temp.pdf()
        temp.close()
        self.open("student",OPEN)
        self.field("files").set_input_files(dict(name="work.pdf",mimeType="application/pdf",buffer=pdf))
        self.submit()
        self.open("mentor",OPEN)
        self.button("附件 1 · PDF").click()
        self.button("下一页").click()
        expect(self.p.get_by_text("2 / 2",exact=True)).to_be_visible()
        self.p.get_by_label("我已核对本页",exact=False).check()
        self.button("加入送审页").click()
        expect(self.p.get_by_text("附件 1 第 2 页",exact=False)).to_be_visible()
        self.button("撤销副本").click()
        expect(self.p.get_by_text("尚未加入页面",exact=False)).to_be_visible()
        self.decide("确认送审")
        self.assertTrue(any(self.has_work(user) for user in ("alpha","beta","gamma")))
        expect(self.p.get_by_text("匿名送审页",exact=True)).to_have_count(0)

    def test_reject_wrong_type_then_resubmit(self):
        self.open("student",OPEN)
        self.field("files").set_input_files(dict(name="broken.png",mimeType="image/png",buffer=b"not a png"))
        self.field("summary").fill("模拟样例")
        self.field("checked").check()
        self.button("确认提交 V1").click()
        expect(self.p.get_by_role("alert")).to_contain_text("文件类型不符")
        self.field("files").set_input_files([])
        self.submit()
        self.open("member",OPEN)
        expect(self.p.get_by_text("交付回执 · V1",exact=True)).to_be_visible()

    def test_t5_filter_and_download(self):
        self.login("mentor")
        self.button("发布里程碑").click()
        self.field("title").fill("终期测评")
        self.field("point").select_option("T5")
        self.field("instructions").fill("准备一份报告")
        self.button("发布任务").click()
        expect(self.p.get_by_text("等待学生提交")).to_be_visible()
        self.login("research")
        self.button("T5").click()
        expect(self.p.locator("tbody tr")).to_have_count(2)
        with self.p.expect_download() as dl:
            self.button("下载 CSV").click()
        data=dl.value.path().read_text("utf-8-sig")
        self.assertEqual(data.count("未提交"),2)
        self.assertNotIn("终期测评",data)
        self.assertNotIn("T3",data)

    def test_return_after_two_reviews(self):
        self.dispatch()
        for user in ("alpha","beta","gamma"):
            if self.has_work(user):
                self.rate(3)
        self.open("mentor")
        self.decide("退回补交")
        self.open("student")
        self.submit(2)
        self.open("mentor")
        self.p.locator("summary").filter(has_text=re.compile("^V1")).click()
        expect(self.p.get_by_text("已收 2 份评审")).to_be_visible()
        expect(self.button("确认送审")).to_be_visible()
        self.login("admin")
        expect(self.p.get_by_text("暂无已送审作品",exact=False)).to_be_visible()
        expect(self.button("回传至演示库")).to_be_disabled()


if __name__=="__main__":
    unittest.main(verbosity=2)
