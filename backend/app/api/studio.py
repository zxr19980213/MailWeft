"""Personal workbench. Every request has an explicit mailbox scope."""

import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ValidationError

from app.ai import morning, studio
from app.ai.categories import CATEGORIES
from app.api.memory import account, model_config
from app.core import smart_rules
from app.db.database import get_conn

router = APIRouter(prefix="/api/studio/{aid}", tags=["studio"], dependencies=[Depends(account)])


class Model(BaseModel):
    endpoint: str
    model: str


class Profile(BaseModel):
    kind: Literal["person", "project"]
    term: str = Field(min_length=1, max_length=254)


class Summarize(Profile, Model):
    pass


class Learn(Model):
    refs: list[str] = Field(min_length=2, max_length=10)


class Style(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    enabled: bool


class Parse(Model):
    instruction: str = Field(min_length=2, max_length=320)


class Schedule(Model):
    morning: str = Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")


@router.get("")
def home(aid: int):
    endpoint, model = studio.config(aid)
    style = get_conn().execute("SELECT * FROM studio_style WHERE account_id=?", (aid,)).fetchone()
    return {
        "endpoint": endpoint,
        "model": model,
        "style": dict(style) if style else None,
        "rules": smart_rules.listing(aid),
    }


@router.get("/directory")
def directory(aid: int):
    return studio.directory(aid)


@router.post("/history")
def history(aid: int, payload: Profile):
    return studio.history(aid, payload.kind, payload.term)


@router.post("/insights")
def insights(aid: int, payload: Summarize):
    context = studio.history(aid, payload.kind, payload.term)
    return {"insights": studio.insights(aid, payload.endpoint, payload.model, context)}


@router.get("/brief")
def brief(aid: int):
    return morning.read(aid)


@router.post("/brief")
def refresh(aid: int, payload: Model):
    count = morning.generate(aid, payload.endpoint, payload.model)
    if not count:
        raise HTTPException(400, "当前没有可安排的事项")
    get_conn().execute(
        "UPDATE studio_schedule SET error='',attempted=date('now','localtime') WHERE account_id=?", (aid,)
    )
    return morning.read(aid)


@router.delete("/brief")
def discard(aid: int):
    get_conn().execute("DELETE FROM studio_briefs WHERE account_id=?", (aid,))
    return {"ok": True}


@router.put("/schedule")
def schedule(aid: int, payload: Schedule):
    if model_config(aid) != (payload.endpoint, payload.model):
        raise HTTPException(409, "模型已变化，请刷新后确认")
    get_conn().execute(
        """INSERT OR REPLACE INTO studio_schedule(account_id,endpoint,model,morning,attempted)
              VALUES (?,?,?,?,coalesce((SELECT day FROM studio_briefs WHERE account_id=?),''))""",
        (aid, payload.endpoint, payload.model, payload.morning, aid),
    )
    return {"ok": True}


@router.delete("/schedule")
def unschedule(aid: int):
    get_conn().execute("DELETE FROM studio_schedule WHERE account_id=?", (aid,))
    return {"ok": True}


@router.get("/samples")
def samples(aid: int):
    return {"samples": studio.samples(aid)}


@router.post("/learn")
def learn(aid: int, payload: Learn):
    return {"text": studio.learn(aid, payload.endpoint, payload.model, payload.refs)}


@router.put("/style")
def style(aid: int, payload: Style):
    if not payload.text.strip():
        raise HTTPException(400, "文风不能为空")
    get_conn().execute(
        "INSERT OR REPLACE INTO studio_style VALUES (?,?,?)",
        (aid, payload.text.strip(), int(payload.enabled)),
    )
    return {"ok": True}


@router.delete("/style")
def forget_style(aid: int):
    get_conn().execute("DELETE FROM studio_style WHERE account_id=?", (aid,))
    return {"ok": True}


@router.post("/parse")
def parse(aid: int, payload: Parse):
    instruction = payload.instruction.strip()
    if re.search(
        r"自动发|发送|转发|删除|移到|归档|拉黑|标为已读|send|forward|delete|archive",
        instruction,
        re.IGNORECASE,
    ):
        raise HTTPException(400, "自动规则仅调整分类、意图、重要性和是否需要回复")
    categories = {c.key: c.label for c in CATEGORIES}
    prompt = """将一句邮件处理要求转换成一个规则 JSON。
只支持按发件人（地址或 @域名）和主题中的一个连续关键词匹配，两项同时提供时取交集。
只允许以下字段：sender, subject, category, intent, importance, needs_reply。
sender 和 subject 未指定的一项为空串，至少有一项非空，不得编造或扩大条件。
category 取分类字典中的英文键，intent 为 1 到 32 字的意图，importance 是 low/normal/high/critical，
needs_reply 为布尔值。不能处理其他条件、否定条件、多个规则、转发、发送、删除或移动等操作，不能表示时返回 {}。"""
    raw = studio.infer(
        aid,
        payload.endpoint,
        payload.model,
        "rule",
        prompt,
        {"instruction": instruction, "categories": categories},
    )
    try:
        spec = smart_rules.Rule.model_validate(raw)
    except ValidationError:
        raise HTTPException(400, "这条要求无法转换为单条规则，请明确发件人或主题和分类，或手动填写") from None
    if any(value.casefold() not in instruction.casefold() for value in (spec.subject, spec.sender) if value):
        raise HTTPException(400, "模型生成了原话中没有的条件，请手动检查")
    # A full mailbox in the request cannot silently turn into a domain rule.
    addresses = re.findall(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", instruction.lower())
    if addresses and (len(set(addresses)) != 1 or spec.sender != addresses[0]):
        raise HTTPException(400, "发件人和要求中的邮箱地址不符，请手动检查")
    return {"spec": spec}


@router.post("/preview")
def preview(aid: int, payload: smart_rules.Rule):
    return smart_rules.preview(aid, payload)


@router.post("/rules")
def create(aid: int, payload: smart_rules.Rule):
    row = get_conn().execute(
        "INSERT OR IGNORE INTO studio_rules(account_id,spec) VALUES (?,?)", (aid, payload.model_dump_json())
    )
    if not row.rowcount:
        raise HTTPException(409, "同一账号已经有这条规则")
    return {"id": row.lastrowid}


@router.put("/rules/{rid}")
def toggle(aid: int, rid: int, enabled: bool):
    if (
        not get_conn()
        .execute("UPDATE studio_rules SET enabled=? WHERE id=? AND account_id=?", (int(enabled), rid, aid))
        .rowcount
    ):
        raise HTTPException(404, "找不到规则")
    return {"ok": True}


@router.delete("/rules/{rid}")
def remove(aid: int, rid: int):
    if not get_conn().execute("DELETE FROM studio_rules WHERE id=? AND account_id=?", (rid, aid)).rowcount:
        raise HTTPException(404, "找不到规则")
    return {"ok": True}
