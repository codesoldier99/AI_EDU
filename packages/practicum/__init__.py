"""专周（集中实训周）：把一周实训办成一次可复算的掌握认定研究。

这一层只做四件确定性的事，**不引用任何大模型**（判分与抽样一旦掺进模型就不可复算）：

1. `config`  读专周规格（知识点、迁移任务、试卷代码、日程）与学生名单；
2. `gitee`   按名单拉取学生在 Gitee 上的私有仓库，按截止时刻定位提交；
3. `runner`  在隔离环境里跑教师端隐藏测试，判迁移任务，结果经 tracker 落事件流；
4. `oral` / `export`  口述抽审的随机抽样与记分、按论文口径导出数据包。

与现有系统的关系：
- 练习走学习工作台（quiz / solve），前测、复检、后测走在线考试（exam），
  这些模块已经把事件写进 learning_event，这里**不重复造轮子**；
- 本层新写入的事件只有两类：迁移任务判分（event_type='lab'，source='practicum'）
  与口述抽审（event_type='oral_audit'，is_correct=NULL，不改掌握度，只作审计证据）；
- 四层认定（作答/保持/迁移/解释）是**派生视图**，在 export/分析阶段从事件流现算，
  不落第二份真相（与 verification.py 同一条规矩）。

隐私与泄题：仓库是公开的。隐藏测试、试卷、练习题答案一律放在
`data/practicum/private/`（已 gitignore），名单放在 `data/practicum/roster.local.yaml`。
"""
