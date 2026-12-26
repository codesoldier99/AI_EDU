"""送审材料采用主动核准的独立像素副本。原件和遮挡坐标不进入评审端。"""
import io
import subprocess

from PIL import Image, ImageDraw
from sqlalchemy import select, delete

from packages.evaluation.repository import RuleError
from packages.evaluation.schema_v2 import decisions, reviews, versions
from packages.evaluation.schema_v3 import copies

from .storage import process_material


def mentor_version(repo, key, edit=False):
    v = repo.one(versions,key)
    task = repo.authorized_plan(v["plan_id"],"mentor")
    if edit and (task["state"] != "submitted" or task["revision"] != v["number"]):
        raise RuleError("当前版本已变更或送审，不能编辑副本。")
    return task, v


def render(repo, storage, key, position, page):
    _, v = mentor_version(repo,key,True)
    if not 0 <= position < len(v["files"]) or page < 1:
        raise RuleError("请检查附件和页码。",422)
    item = v["files"][position]
    if item["kind"] not in ("pdf","png","jpg"):
        raise RuleError("此类原件不参与匿名预览。",422)
    try:
        raw = process_material(storage.get(item["key"]), item["kind"], page)
        if not raw[4:].startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError
        return int.from_bytes(raw[:4],"big"),raw[4:]
    except (OSError,ValueError,subprocess.SubprocessError) as exc:
        raise RuleError("无法生成预览。请核对页码、文件格式或是否加密。",422) from exc


def save_copy(repo, storage, key, position, page, masks):
    _, png = render(repo,storage,key,position,page)
    with Image.open(io.BytesIO(png)) as pic:
        draw = ImageDraw.Draw(pic)
        for x0,y0,x1,y1 in masks:
            if not 0 <= x0 < x1 <= pic.width or not 0 <= y0 < y1 <= pic.height:
                raise RuleError("遮挡范围无效，请重新标记。",422)
            draw.rectangle((x0,y0,x1-1,y1-1), fill=(21,38,52))
        buf = io.BytesIO()
        pic.save(buf,"PNG")
    task,_ = mentor_version(repo,key,True)
    repo.advance(task, "submitted", "确认送审页")
    existing = list_pages(repo,key)
    if len(existing) >= 8 or any(r["position"] == position and r["page"] == page for r in existing):
        raise RuleError("每版最多 8 页，同页修改请先撤销原副本。")
    return repo.add(copies,dict(version_id=key,position=position,page=page,masks=masks,
                    approved_by=repo.actor,image=buf.getvalue()),task["project_id"],"生成匿名送审页")


def list_pages(repo,key):
    mentor_version(repo,key)
    return repo.rows(select(copies.c.id,copies.c.position,copies.c.page)
                     .where(copies.c.version_id == key).order_by(copies.c.position,copies.c.page))


def withdraw(repo,key,copy_id):
    task,_ = mentor_version(repo,key,True)
    repo.advance(task, "submitted", "核对副本撤销状态")
    op = repo.db.execute(delete(copies).where(copies.c.id == copy_id,copies.c.version_id == key))
    if op.rowcount != 1:
        raise RuleError("找不到该送审页。",404)
    repo.log("撤销未送审副本",copy_id,task["project_id"])


def read_page(repo,key,number):
    if number < 1:
        raise RuleError("无此页面。",404)
    image = repo.db.scalar(select(copies.c.image).where(copies.c.version_id == key)
        .order_by(copies.c.position,copies.c.page).offset(number-1).limit(1))
    if not image:
        raise RuleError("无此页面。",404)
    return image


def flag(repo,key,kind):
    task = repo.active_review(key)
    if kind == "page" and not repo.db.scalar(select(copies.c.id).where(
            copies.c.version_id == task["version_id"]).limit(1)):
        raise RuleError("此轮没有送审页。",422)
    repo.advance(task,"returned","因身份线索停止送审")
    if repo.db.scalar(select(reviews.c.id).where(reviews.c.assignment_id == key)):
        raise RuleError("此任务已提交评分。")
    label = "匿名摘要" if kind == "summary" else "送审附件页"
    repo.add(decisions,dict(version_id=task["version_id"],actor=repo.actor,decision="privacy",
        note=label+"可能包含身份线索，请核对材料并提交新版。"),task["project_id"],"报告身份线索")
