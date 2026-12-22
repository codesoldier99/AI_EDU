"""专周运维命令行（Python 程序设计专周 · 掌握认定研究）。

    python3 scripts/practicum.py init     [SPEC]                 核对知识点、登记学生、导入私有试卷与练习草案
    python3 scripts/practicum.py tickets  ROLE [SPEC] [--exp-only] [--out F.csv]
                                                                 给名单内学生签发准考口令（ROLE=pre/review/post_t1/post_t2）
    python3 scripts/practicum.py assign   N [SPEC]               下发第 N 批迁移任务（练习选点随之切换到这几个任务的知识点）
    python3 scripts/practicum.py sync     [SPEC]                 拉取/更新全部学生的 Gitee 仓库（需 GITEE_USER / GITEE_TOKEN）
    python3 scripts/practicum.py grade    [SPEC] [--task T] [--allow-local] [--dry-run]
                                                                 按截止时刻判迁移任务，结果写入事件流
    python3 scripts/practicum.py status   [SPEC]                 每个实验班学生的进度（练习、提示、复检、迁移）
    python3 scripts/practicum.py oral-sample SALT [SPEC] [--k 3]  抽口述审查名单（盐在抽签现场给出）
    python3 scripts/practicum.py oral-score SID KP SCORE RATER [SPEC] [--q 问题] [--note 备注]
    python3 scripts/practicum.py export   [OUT_DIR] [SPEC]        按论文口径导出数据包

    # —— 通用课程包 / 审计 / PR 关卡（向后兼容，旧命令不变）——
    python3 scripts/practicum.py validate-course [COURSE]
    python3 scripts/practicum.py init-course CODE [--name N] [--language py] [--template PY-WEEK-2026W52]
    python3 scripts/practicum.py audit [COURSE] [--repos CSV] [--out DIR]
    python3 scripts/practicum.py ieee-export [COURSE] [--out DIR]
    python3 scripts/practicum.py pr-gate-open SID [--diff FILE] [--pr REF] [--course CODE]
    python3 scripts/practicum.py pr-gate-answer GATE_ID ANSWER

SPEC 缺省为 py-week-2026w52；名单缺省为 data/practicum/roster.local.yaml（可用 --roster 指定）。
COURSE 缺省为 PY-WEEK-2026W52（data/courses/<CODE>/course.yaml）。
"""
from __future__ import annotations

import csv
import sys
from pathlib import Path

import _bootstrap  # noqa: F401

from packages.practicum import bootstrap, export, gitee, oral, runner
from packages.practicum.config import WORK_DIR, load_roster, load_spec

DEFAULT_SPEC = "py-week-2026w52"
DEFAULT_COURSE = "PY-WEEK-2026W52"


def _opt(args: list[str], name: str, default=None, flag: bool = False):
    if name not in args:
        return default
    i = args.index(name)
    if flag:
        args.pop(i)
        return True
    val = args[i + 1]
    del args[i:i + 2]
    return val


def _ctx(args: list[str]):
    roster_path = _opt(args, "--roster")
    spec = load_spec(args[0] if args else DEFAULT_SPEC)
    return spec, load_roster(roster_path)


def cmd_init(args):
    spec, roster = _ctx(args)
    r = bootstrap.init(spec, roster)
    print(f"专周 {spec.code}：{spec.name}")
    print(f"  名单 {len(roster)} 人（实验班 {sum(e.klass == 'exp' for e in roster)}，"
          f"对照班 {sum(e.klass == 'ctrl' for e in roster)}）")
    print(f"  新登记 {len(r.new_students)} 人；系统中已有 {len(r.existing_students)} 人（只读未改）")
    for role, msg in r.papers.items():
        print(f"  试卷 {role:8s} {spec.papers[role]}：{msg}")
    print(f"  练习题：新增 {r.practice_added} 道。{r.practice_note}")
    for w in r.warnings:
        print("  ⚠ " + w)


def cmd_tickets(args):
    role = args.pop(0)
    exp_only = _opt(args, "--exp-only", flag=True)
    out = _opt(args, "--out")
    spec, roster = _ctx(args)
    rows = bootstrap.issue_tickets(spec, roster, role, ("exp",) if exp_only else ("exp", "ctrl"))
    out = out or str(WORK_DIR / spec.code / f"tickets_{role}.local.csv")
    from pathlib import Path

    Path(out).parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["学号", "姓名", "班级", "准考口令", "座位号"])
        for t in rows:
            w.writerow([t["sid"], t["name"], t["klass"], t["ticket"], t.get("seat_no", "")])
    print(f"已签发 {len(rows)} 张（{role} = {spec.papers[role]}），口令表：{out}")
    print("提醒：口令表含个人信息，打印后删除电子版；考前再 publish 试卷。")


def cmd_assign(args):
    idx = int(args.pop(0))
    spec, roster = _ctx(args)
    codes = bootstrap.assign_batch(spec, roster, idx)
    names = {t.code: f"{t.code}（{t.kp} {t.title}）" for t in spec.tasks}
    print(f"第 {idx} 批已下发给实验班：")
    for c in codes:
        print("  " + names[c])


def cmd_sync(args):
    spec, roster = _ctx(args)
    ok = 0
    for e in roster:
        if e.klass != "exp":
            continue
        r = gitee.sync_one(spec.code, e)
        ok += r.ok
        mark = "✓" if r.ok else "✗"
        print(f"  {mark} {e.sid} {e.gitee_repo or '-':40s} "
              + (f"HEAD {r.head} 提交 {r.n_commits} 次 最近 {r.last_commit_at}" if r.ok else r.error))
    print(f"同步完成 {ok} 个仓库。截止时刻当场跑一次 sync 并保存这份输出，即为截止快照。")


def cmd_grade(args):
    task = _opt(args, "--task")
    allow_local = _opt(args, "--allow-local", flag=True)
    dry = _opt(args, "--dry-run", flag=True)
    spec, roster = _ctx(args)
    sandbox = "docker" if runner.docker_available() else "local"
    if sandbox == "local" and not allow_local:
        raise SystemExit("本机没有可用的 Docker。学生代码是不可信代码；确认要在本机跑请加 --allow-local")
    res = runner.grade_all(spec, roster, sandbox=sandbox, only_task=task, write=not dry)
    count: dict[str, int] = {}
    for r in res:
        count[r.status] = count.get(r.status, 0) + 1
        if r.status != "passed":
            print(f"  {r.sid} {r.task:12s} {r.status:12s} {r.commit or '-':12s} {r.detail[:80]}")
    print(f"沙箱：{sandbox}；结果：{count}" + ("（演练，未写入事件流）" if dry else ""))
    if count.get("undetermined"):
        print("⚠ 有判不了的提交：未写入事件流。排查沙箱/隐藏测试后重跑 grade（已判的不会重复记）。")


def cmd_status(args):
    spec, roster = _ctx(args)
    data = export.build(spec, roster)
    by: dict[str, dict] = {}
    for ev in data["events"]:
        s = by.setdefault(ev["student_id"], {"attempt": 0, "indep_ok": 0, "hint": 0,
                                             "review": 0, "transfer_ok": 0, "transfer": 0})
        t = ev["event_type"]
        if t == "attempt":
            s["attempt"] += 1
            s["indep_ok"] += int(ev["correct"] == 1 and ev["hint_level"] == 0)
        elif t == "hint":
            s["hint"] += 1
        elif t == "review":
            s["review"] += 1
        elif t == "transfer":
            s["transfer"] += 1
            s["transfer_ok"] += int(ev["correct"] == 1)
    print("化名  作答  独立做对  求助  复检题  迁移(通过/提交)")
    for st in data["students"]:
        if st["class"] != "exp":
            continue
        s = by.get(st["student_id"], {})
        print(f"{st['student_id']:5s} {s.get('attempt', 0):5d} {s.get('indep_ok', 0):8d} "
              f"{s.get('hint', 0):5d} {s.get('review', 0):6d}   "
              f"{s.get('transfer_ok', 0)}/{s.get('transfer', 0)}")
    print("说明：这张表只用于发现「没在系统里学」或「没交迁移任务」的学生，不用于排名或考核。")


def cmd_oral_sample(args):
    salt = args.pop(0)
    k = _opt(args, "--k")
    spec, roster = _ctx(args)
    picks = oral.sample(spec, roster, salt, k=int(k) if k else None)
    out = WORK_DIR / spec.code / f"oral_sample_{salt}.local.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    names = {e.sid: e.name for e in roster}
    with open(out, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["学号", "姓名", "知识点", "迁移任务", "代码目录", "得分0-4", "评分人", "所问问题"])
        for p in picks:
            w.writerow([p.sid, names.get(p.sid, ""), p.kp, p.task, p.path, "", "", ""])
    print(f"盐 = {salt}；抽中 {len(picks)} 个（学生×知识点）。抽审单：{out}")
    print("抽审单不含系统认定结果——评分时请不要去看该生的掌握度页面。")


def cmd_oral_score(args):
    sid, kp, score, rater = args[:4]
    rest = args[4:]
    q = _opt(rest, "--q", "")
    note = _opt(rest, "--note", "")
    spec, _ = _ctx(rest)
    eid = oral.record_score(spec, sid, kp, int(score), rater, question=q, note=note)
    print(f"已记录 event #{eid}")


def cmd_export(args):
    out = args.pop(0) if args and not args[0].startswith("py-") else None
    spec, roster = _ctx(args)
    out = out or str(WORK_DIR / spec.code / "export")
    m = export.write(spec, roster, out)
    print(f"已导出到 {out}")
    for name, v in m["files"].items():
        print(f"  {name:14s} {v['rows']:6d} 行  sha256 {v['sha256'][:16]}…")
    print(f"后测截断时刻（UTC）：{m['posttest_cutoff_utc'] or '尚无后测，未截断'}")
    print("分析：python3 scripts/practicum_analyze.py --data " + out)


def cmd_validate_course(args):
    from packages.coursepack.loader import load_course, validate_course

    code = args[0] if args else DEFAULT_COURSE
    pkg = load_course(code)
    warnings = validate_course(pkg)
    print(f"课程包 {pkg.code}：{pkg.name}（language={pkg.language}）")
    print(f"  队列 {len(pkg.cohorts)}："
          + ", ".join(f"{c.id}/{'工作台开' if c.workbench_enabled else '工作台关'}"
                      for c in pkg.cohorts))
    print(f"  知识点 {len(pkg.kps)} · 迁移任务 {len(pkg.tasks)} · 批次 {len(pkg.batches)}")
    print(f"  Git 审计：公开仓={'允许' if pkg.git_audit.allow_public_repo else '禁止'}，"
          f"小组上限 {pkg.git_audit.max_group_size}")
    if warnings:
        for w in warnings:
            print("  ⚠ " + w)
    else:
        print("  校验通过，无警告。")


def cmd_init_course(args):
    from packages.coursepack.loader import init_course_dir

    code = args.pop(0)
    name = _opt(args, "--name", "")
    language = _opt(args, "--language", "python")
    template = _opt(args, "--template", DEFAULT_COURSE)
    if _opt(args, "--blank", flag=True):
        template = None
    path = init_course_dir(code, name=name, language=language, template=template)
    print(f"已创建 {path}")
    print("下一步：编辑 course.yaml → validate-course → 配 roster / 私有试卷。")


def cmd_audit(args):
    from packages.core.db import get_db
    from packages.practicum.audit import exception_digest

    get_db().migrate(verbose=False)
    repos = _opt(args, "--repos")
    out = _opt(args, "--out")
    course = args[0] if args else DEFAULT_COURSE
    digest = exception_digest.build_digest(course, repos_csv=repos)
    written = exception_digest.write_digest(digest, out)
    m = digest["metrics"]
    print(f"例外摘要 · {course}")
    print(f"  催促 {m['n_nudges']} · 升级 {m['n_escalations']} · "
          f"自动处理占比 {m['auto_handled_ratio']:.0%} · Git 仓 {m['n_git_repos']}")
    print(f"  四象限 红{digest['quadrant_counts']['red']} "
          f"黄{digest['quadrant_counts']['yellow']} "
          f"绿{digest['quadrant_counts']['green']} "
          f"蓝{digest['quadrant_counts']['blue']}")
    print(f"  JSON {written['json']}")
    print(f"  MD   {written['md']}")


def cmd_ieee_export(args):
    from packages.core.db import get_db
    from packages.practicum.audit import ieee_export

    get_db().migrate(verbose=False)
    out = _opt(args, "--out")
    course = args[0] if args else DEFAULT_COURSE
    written = ieee_export.write_research_export(course, out)
    print(f"IEEE Access 导出 · {written['out_dir']}")
    for name, v in written["files"].items():
        print(f"  {name:18s} {v['rows']:6d} 行  {v['path']}")


def cmd_pr_gate_open(args):
    from packages.agents import pr_gate
    from packages.core.db import get_db

    get_db().migrate(verbose=False)
    sid = args.pop(0)
    diff_path = _opt(args, "--diff")
    pr_ref = _opt(args, "--pr", "")
    course = _opt(args, "--course", DEFAULT_COURSE)
    language = _opt(args, "--language", "python")
    if diff_path:
        diff = Path(diff_path).read_text(encoding="utf-8")
    elif args:
        diff = args.pop(0)
    else:
        raise SystemExit("请用 --diff FILE 或直接传入代码片段")
    g = pr_gate.open_gate(student_sid=sid, pr_ref=pr_ref, diff_excerpt=diff,
                          course_code=course, language=language)
    print(f"关卡 #{g.id}  status={g.status}  pattern={g.pattern_hit}  source={g.question_source}")
    print(g.question)


def cmd_pr_gate_answer(args):
    from packages.agents import pr_gate
    from packages.core.db import get_db

    get_db().migrate(verbose=False)
    gid = int(args.pop(0))
    answer = " ".join(args) if args else ""
    if not answer:
        raise SystemExit("请提供作答文本")
    g = pr_gate.answer_gate(gid, answer)
    ev = g.evaluation or {}
    print(f"关卡 #{g.id} → {g.status}  score={ev.get('score')}")
    print(ev.get("feedback") or "")


COMMANDS = {
    "init": cmd_init, "tickets": cmd_tickets, "assign": cmd_assign, "sync": cmd_sync,
    "grade": cmd_grade, "status": cmd_status, "oral-sample": cmd_oral_sample,
    "oral-score": cmd_oral_score, "export": cmd_export,
    "validate-course": cmd_validate_course, "init-course": cmd_init_course,
    "audit": cmd_audit, "ieee-export": cmd_ieee_export,
    "pr-gate-open": cmd_pr_gate_open, "pr-gate-answer": cmd_pr_gate_answer,
}


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in COMMANDS:
        print(__doc__)
        return
    COMMANDS[argv[0]](argv[1:])


if __name__ == "__main__":
    main(sys.argv[1:])
