"""项目评价独立 HTTP 入口。"""
import logging
import os
from datetime import datetime, timezone
from decimal import Decimal
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from anyio import CapacityLimiter, to_thread
from fastapi import APIRouter, Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, HttpUrl, TypeAdapter, ValidationError
from sqlalchemy import select

from packages.evaluation import demo, outcomes, rules
from packages.evaluation.agreement import agreement
from packages.evaluation.repository import RuleError, Store
from packages.evaluation.schema_v2 import contributions, grants, projects, versions
from .database import initialize
from .identity import Identity
from .storage import Storage, TYPES, read_material
from .transfer import deliver as transfer_batch
from . import blind, roster

HERE = Path(__file__).resolve().parent
Role = Literal["mentor", "student"]
Text = Annotated[str, Field(min_length=1, max_length=1500)]


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class RosterUpload(Input):
    text: str = Field(min_length=1, max_length=65536)
    confirm: bool = False


class Team(Input):
    duties: dict[str, Annotated[str, Field(min_length=1, max_length=100)]] = Field(min_length=1, max_length=3)
    lead: str


class Project(Team):
    title: str = Field(default="", max_length=100)
    team: str = Field(min_length=1, max_length=80)
    source_code: str = Field(default="", max_length=64)


class TeamUpdate(Team):
    revision: int = Field(ge=1)


Anchor = Annotated[str, Field(min_length=1, max_length=120)]
Dimension = tuple[Anchor, Annotated[int, Field(ge=1, le=100, strict=True)], Anchor, Anchor, Anchor]


class Plan(Input):
    project_id: str
    title: str = Field(min_length=1, max_length=80)
    due: AwareDatetime
    point: Literal["T3", "T4", "T5"]
    instructions: Text
    threshold: int = Field(default=50, ge=0, le=400, strict=True)
    dims: list[Dimension] | None = Field(default=None, min_length=5, max_length=5)
    task_code: str = Field(default="", max_length=roster.SOURCE_TASK_CODE_LIMIT)


class Contribution(Input):
    number: int = Field(ge=1)
    work: Text
    evidence: Text


class Advice(Input):
    dimension: int = Field(ge=0, le=4, strict=True)
    advice: Text


class BlindPage(Input):
    position: int = Field(ge=0,le=2)
    page: int = Field(ge=1)
    masks: list[tuple[int,int,int,int]] = Field(max_length=80)
    confirmed: Literal[True]


class Flag(Input):
    kind: Literal["summary","page"]
    confirmed: Literal[True]


class PersonalFeedback(Input):
    strength: str = Field(min_length=1, max_length=300)
    next_step: str = Field(min_length=1, max_length=300)


class Individual(Input):
    member_key: str = Field(min_length=1, max_length=96)
    personal_feedback: PersonalFeedback | None = None
    value: Decimal = Field(ge=1, le=5, max_digits=3, decimal_places=2)


class Allocation(Input):
    items: list[Individual] = Field(min_length=1, max_length=100)
    rule: str = Field(min_length=1, max_length=300)
    confirmed: Literal[True]


class Schedule(Input):
    starts: AwareDatetime
    ends: AwareDatetime
    room: str = Field(min_length=1, max_length=96)
    judge: str = Field(min_length=1, max_length=96)


class DefenseRecord(Input):
    mark: int = Field(ge=1, le=5, strict=True)
    question: Text
    answer: Text


def utc(value):
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds")


class Decision(Input):
    revision: int = Field(ge=1)
    action: Literal["dispatch", "return", "accept"]
    note: str = Field(default="", max_length=1000)
    confirmed: Literal[True]


class Mark(Input):
    mark: int = Field(ge=1, le=5, strict=True)
    reason: Text


def envelope(data):
    return {"data": data, "confidence": None, "evidence_count": len(data) if isinstance(data, list) else 0}


def create_app(demo_mode=False, *, data_dir: Path | None = None):
    auth = Identity(demo_mode)
    folder = data_dir or HERE / "var" / ("demo-v06" if demo_mode else "platform")
    folder.mkdir(parents=True, exist_ok=True)
    url = (os.getenv("EV_DEMO_DATABASE_URL") or "sqlite:///" + (folder / "evaluation.db").as_posix()
           ) if demo_mode else os.environ["EV_DATABASE_URL"]

    @asynccontextmanager
    async def lifespan(app):
        engine = initialize(url)
        try:
            app.state.engine = engine
            # SQLite 只有一个写入者。等待评分写入时不占用数据库连接和工作线程。
            app.state.score_limit = CapacityLimiter(1) if engine.dialect.name == "sqlite" else None
            directory = folder
            if demo_mode and engine.dialect.name == "sqlite" and engine.url.database not in (None,":memory:"):
                directory = Path(engine.url.database).resolve().parent
            app.state.storage = Storage(directory / "objects")
            if demo_mode:
                app.state.demo_sink = directory
                demo.seed(engine)
            yield
        finally:
            engine.dispose()

    app = FastAPI(title="AI_EDU 项目评价", version="0.7", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url="/api/evaluation/openapi.json" if demo_mode else None)
    router = APIRouter(prefix="/api/evaluation")
    actor_dep = Depends(auth.subject)

    @app.exception_handler(RuleError)
    async def rejected(request, exc):
        return JSONResponse({**envelope(None), "message": str(exc)}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({**envelope(None), "message": "请核对必填内容、分数或时间格式。"}, status_code=422)

    @app.middleware("http")
    async def protect(request: Request, call_next):
        api_request = request.url.path.startswith("/api/")
        length = request.headers.get("content-length", "")
        if (api_request and request.method == "POST" and
                (len(length) > 10 or not length.isdecimal() or int(length) > 65 * 1024 * 1024)):
            response = JSONResponse({**envelope(None), "message": "请求体大小异常或超过 65 MB。"}, 413)
        else:
            response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
            "form-action 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'")
        if api_request:
            response.headers["Cache-Control"] = "no-store"
        return response

    @router.get("/ready")
    def readiness():
        try:
            with app.state.engine.connect() as db:
                db.execute(select(projects.c.id).limit(1)).first()
            available = app.state.storage.ready() and (HERE / "web/dist-v06/index.html").is_file()
        except Exception:
            available = False
        return JSONResponse({"ready": available}, status_code=200 if available else 503)

    @router.get("/mode")
    def mode():
        choices = [{"key": k, "name": label, "role": role}
                   for k, (label, role) in demo.IDENTITIES.items()] if demo_mode else []
        if demo_mode:
            with app.state.engine.connect() as db:
                choices.extend(dict(key=sid, name="演示学生 · "+sid, role="student")
                               for sid in demo.directory(db))
        return envelope({"demo": demo_mode, "choices": choices, "version": app.version})

    if demo_mode:
        @router.post("/demo/{identity}")
        def login(identity: str):
            with app.state.engine.begin() as db:
                token = auth.sign_demo(identity, identity in demo.directory(db))
                Store(db, identity).log("演示登录", identity)
            return envelope({"token": token})

        @router.post("/students/import")
        def import_students(payload: RosterUpload, actor: str = actor_dep):
            with app.state.engine.begin() as db:
                return envelope(demo.import_students(Store(db, actor), payload.text, payload.confirm))

        @router.post("/projects")
        def create_project(payload: Project, actor: str = actor_dep):
            with app.state.engine.begin() as db:
                key = demo.new_project(Store(db, actor), **payload.model_dump())
                return envelope({"id": key})

        @router.post("/projects/{project_id}/team")
        def edit_team(project_id: str, payload: TeamUpdate, actor: str = actor_dep):
            with app.state.engine.begin() as db:
                repo = Store(db, actor)
                demo.require_mentor(repo)
                members = demo.roster(payload.duties, payload.lead, db)
                repo.reassign(project_id, payload.revision, members, payload.lead)
                return envelope({"saved": True})

        @router.post("/signals/demo-dispatch")
        def sync(actor: str = actor_dep):
            return envelope(transfer_batch(app.state.engine, actor, app.state.demo_sink))

        @router.get("/study/preview")
        def preview(point: str = "all", actor: str = actor_dep):
            with app.state.engine.connect() as db:
                rows = outcomes.export_rows(Store(db,actor),demo.STUDY,point)
                return envelope({"columns":outcomes.COLUMNS,"rows":rows})

        @router.get("/study/exports", response_class=Response,
                    responses={200:{"content":{"text/csv":{}}}})
        def export_csv(study_key: Literal["demo-edu03"], point: Literal["T3","T4","T5","all"],
                       actor: str = actor_dep):
            with app.state.engine.begin() as db:
                data = outcomes.csv_bytes(Store(db,actor),study_key,point)
            return Response(data, media_type="text/csv; charset=utf-8",headers={
                "Content-Disposition": f'attachment; filename="evaluation-{point}.csv"'})

    if not demo_mode:
        from .pilot import preflight as preview_pilot
        from .platform_sync import preview as preview_signals

        @router.get("/pilot/preflight")
        def pilot_preflight(actor: str = actor_dep):
            with app.state.engine.connect() as db:
                return envelope(preview_pilot(Store(db, actor)))

        @router.get("/signals/preflight")
        def preflight(actor: str = actor_dep):
            with app.state.engine.connect() as db:
                return envelope(preview_signals(Store(db, actor), actor))

    @router.get("/signals")
    def queue(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(outcomes.queue(Store(db,actor)))

    @router.get("/results/{key}/allocations")
    def result_info(key: str, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(outcomes.allocation_view(Store(db,actor),key))

    @router.post("/results/{key}/allocations")
    def allocate(key: str, payload: Allocation, actor: str = actor_dep):
        with app.state.engine.begin() as db:
            return envelope(outcomes.allocate(Store(db,actor),key,payload.items,payload.rule))

    @router.get("/results/{key}/mine")
    def personal(key: str, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(outcomes.student_result(Store(db,actor),key))

    @router.get("/session")
    def session(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            roles = list(db.scalars(select(grants.c.role).where(grants.c.subject == actor).distinct()))
            return envelope({"roles": roles})

    @router.get("/growth")
    def growth(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(outcomes.growth(Store(db, actor)))

    @router.get("/dashboard")
    def dashboard(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(outcomes.dashboard(Store(db, actor)))

    @router.get("/workspace")
    def workspace(role: Role, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            repo = Store(db, actor)
            data = repo.board(role)
            roster.enrich(data["projects"], role, actor, demo_mode, demo.directory(db) if demo_mode else None)
            if role == "mentor" and data["projects"]:
                data["rubric"] = rules.RUBRIC
                if demo_mode:
                    data["catalog"] = demo.catalog()
                    data["students"] = demo.labels(db)
                else:
                    try:
                        data["catalog"] = roster.task_catalog(p["source_code"] for p in data["projects"])
                    except RuleError:
                        data["catalog"] = []
                        logging.warning("主平台任务树暂不可用，保留已有里程碑的访问。")
                for p in data["projects"]:
                    if demo_mode:
                        p["team_limits"] = repo.team_limits(p["id"])
                    p["judges"] = list(db.scalars(select(grants.c.subject).where(
                        grants.c.project_id == p["id"], grants.c.role == "judge")))
            return envelope(data)

    @router.post("/milestones")
    def publish(payload: Plan, actor: str = actor_dep):
        if payload.due <= datetime.now(timezone.utc):
            raise RuleError("截止时间必须晚于现在。", 422)
        with app.state.engine.begin() as db:
            repo = Store(db, actor)
            repo.require("mentor", payload.project_id)
            source = repo.one(projects, payload.project_id)["source_code"]
            task = None
            if source or payload.task_code:
                catalog = demo.catalog() if demo_mode else roster.task_catalog([source])
                task = next((t for p in catalog if p["code"] == source
                             for t in p["tasks"] if t["code"] == payload.task_code), None)
                if not task:
                    raise RuleError("请选择该项目任务树中的任务。", 422)
                if len(task["code"])+len(task["name"])+3 > roster.SOURCE_TASK_LABEL_LIMIT:
                    raise RuleError("来源任务编号与名称过长，请在主平台核实。",422)
            key = rules.publish(repo, payload.project_id, payload.title, payload.point, utc(payload.due),
                payload.instructions, payload.threshold, payload.dims,
                f"{task['code']} · {task['name']}" if task else None)
            return envelope({"id": key})

    @router.get("/milestones/{plan_id}/contributions/me")
    def my_work(plan_id: str, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            task = Store(db, actor).authorized_plan(plan_id, "student")
            row = db.execute(select(contributions).where(contributions.c.subject == actor,
                contributions.c.plan_id == plan_id, contributions.c.number == task["revision"]+1)).mappings().first()
            return envelope(dict(row) if row else None)

    @router.post("/milestones/{plan_id}/contributions/me")
    def contribute(plan_id: str, payload: Contribution, actor: str = actor_dep):
        with app.state.engine.begin() as db:
            Store(db, actor).contribute(plan_id, **payload.model_dump())
            return envelope({"saved": True})

    @router.post("/versions/{key}/feedback")
    def advise(key: str, payload: Advice, actor: str = actor_dep):
        with app.state.engine.begin() as db:
            Store(db, actor).advise(key, **payload.model_dump())
            return envelope({"saved": True})

    @router.post("/versions/{key}/defenses")
    def arrange(key: str, payload: Schedule, actor: str = actor_dep):
        if utc(payload.starts) >= utc(payload.ends) or payload.ends <= datetime.now(timezone.utc):
            raise RuleError("结束时间应晚于开始时间及当前时间。", 422)
        with app.state.engine.begin() as db:
            key = Store(db, actor).schedule(key, utc(payload.starts), utc(payload.ends),
                                             " ".join(payload.room.split()), payload.judge)
            return envelope({"id": key})

    @router.get("/defenses/mine")
    def my_sessions(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(Store(db, actor).sessions())

    @router.post("/defenses/{key}/records")
    def defense_record(key: str, payload: DefenseRecord, actor: str = actor_dep):
        with app.state.engine.begin() as db:
            Store(db, actor).record(key, **payload.model_dump())
            return envelope({"saved": True})

    @router.get("/milestones/{plan_id}/versions")
    def history(plan_id: str, role: Role, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(Store(db, actor).history(plan_id, role))

    @router.post("/milestones/{plan_id}/versions")
    def deliver(plan_id: str, revision: int = Form(ge=0), summary: str = Form(max_length=4000),
                changes: str = Form("", max_length=1000), repository_url: str = Form("", max_length=1000),
                checked: bool = Form(), files: list[UploadFile] | None = File(None), actor: str = actor_dep):
        if not checked or not summary.strip() or len(files or []) > 3:
            raise RuleError("请填写匿名摘要、核对材料，附件最多 3 份。", 422)
        if repository_url:
            try:
                url = TypeAdapter(HttpUrl).validate_python(repository_url)
            except ValidationError as exc:
                raise RuleError("仓库地址格式不正确。", 422) from exc
            if url.scheme != "https" or url.username or url.password or url.query or url.fragment:
                raise RuleError("请使用无账号、无参数的 HTTPS 仓库链接。", 422)
        storage = app.state.storage
        items = []
        try:
            with app.state.engine.begin() as db:
                repo = Store(db, actor)
                task = repo.authorized_plan(plan_id, "student")
                if repo.one(projects, task["project_id"])["representative"] != actor:
                    raise RuleError("请由指定的团队提交人上传。", 403)
                if task["revision"] != revision:
                    raise RuleError("已收到其他版本，请刷新。")
                for upload in files or []:
                    item, contents = read_material(upload)
                    storage.put(item, contents)
                    items.append(item)
                key = rules.submit(repo, plan_id, revision, summary.strip(), changes.strip(), items, repository_url)
        except Exception:
            for item in items:
                try:
                    storage.discard_uncommitted(item["key"])
                except Exception:
                    logging.exception("未提交的临时文件清理失败")
            raise
        return envelope({"id": key, "revision": revision + 1})

    @router.get("/versions/{version_id}/files/{position}")
    def download(version_id: str, position: int, role: Role, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            repo = Store(db, actor)
            record = repo.one(versions, version_id)
            repo.authorized_plan(record["plan_id"], role)
            if not 0 <= position < len(record["files"]):
                raise RuleError("没有这个附件。", 404)
            file = record["files"][position]
        return Response(app.state.storage.get(file["key"]), media_type=TYPES[file["kind"]],
            headers={"Content-Disposition": f'attachment; filename="v{record["number"]}-{position+1}.{file["kind"]}"'})

    @router.get("/versions/{key}/preview/{position}/{page}",response_class=Response)
    def preview_page(key: str,position:int,page:int,actor: str = actor_dep):
        with app.state.engine.connect() as db:
            count, png = blind.render(Store(db,actor),app.state.storage,key,position,page)
            return Response(png,media_type="image/png",headers={"X-Page-Count":str(count)})

    @router.get("/versions/{key}/pages")
    def list_pages(key: str, actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(blind.list_pages(Store(db,actor),key))

    @router.get("/versions/{key}/pages/{n}",response_class=Response)
    def mentor_page(key: str,n:int,actor: str = actor_dep):
        with app.state.engine.connect() as db:
            repo = Store(db,actor)
            blind.mentor_version(repo,key)
            return Response(blind.read_page(repo,key,n),media_type="image/png")

    @router.post("/versions/{key}/pages")
    def save_copy(key: str, payload: BlindPage, actor: str = actor_dep):
        with app.state.engine.begin() as db:
            copy_id = blind.save_copy(Store(db,actor),app.state.storage,key,payload.position,
                                       payload.page,payload.masks)
            return envelope({"id":copy_id})

    @router.post("/versions/{key}/pages/{copy_id}/withdraw")
    def withdraw(key:str,copy_id:str,actor: str = actor_dep):
        with app.state.engine.begin() as db:
            blind.withdraw(Store(db,actor),key,copy_id)
            return envelope({"saved":True})

    @router.get("/reviews/{key}/pages/{n}",response_class=Response)
    def reviewer_page(key:str,n:int,actor: str = actor_dep):
        with app.state.engine.connect() as db:
            repo = Store(db,actor)
            task = repo.active_review(key)
            return Response(blind.read_page(repo,task["version_id"],n),media_type="image/png")

    @router.post("/reviews/{key}/reports")
    def report(key:str,payload:Flag,actor: str = actor_dep):
        with app.state.engine.begin() as db:
            blind.flag(Store(db,actor),key,payload.kind)
            return envelope({"saved":True})

    @router.post("/milestones/{plan_id}/decision")
    def decision(plan_id: str, payload: Decision, actor: str = actor_dep):
        with app.state.engine.begin() as db:
            rules.decide(Store(db, actor), plan_id, payload.revision, payload.action, payload.note)
        return envelope({"saved": True})

    @router.get("/reviews/mine")
    def assigned(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(Store(db, actor).assigned())

    def save_scores(key, entries, actor):
        with app.state.engine.begin() as db:
            repo = Store(db, actor)
            with repo.batch_audit():
                rules.score(repo, key, [e.model_dump() for e in entries])

    @router.post("/reviews/{key}/scores")
    async def scores(key: str, entries: list[Mark], actor: str = actor_dep):
        await to_thread.run_sync(save_scores, key, entries, actor, limiter=app.state.score_limit)
        return envelope({"saved": True})

    @router.get("/agreement")
    def statistics(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(agreement(Store(db, actor)))

    @router.get("/audit")
    def audit_events(actor: str = actor_dep):
        with app.state.engine.connect() as db:
            return envelope(Store(db, actor).events())

    app.include_router(router)

    @app.get("/", include_in_schema=False)
    def home():
        return RedirectResponse("/evaluation/")

    app.mount("/evaluation", StaticFiles(directory=HERE / "web" / "dist-v06", html=True))
    return app
