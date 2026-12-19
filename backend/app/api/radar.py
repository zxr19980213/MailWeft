"""Local follow-up queue. Never changes mailbox flags, sends mail or calls a model."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.radar import View, view as read_queue
from app.db.database import get_conn, tx

router = APIRouter(prefix="/api/radar", tags=["radar"])
Kind = Literal["mail", "task"]


@router.post("/view")
def view(payload: View):
    return read_queue(payload)


@router.get("/mail/{eid}")
def details(eid: int):
    row = get_conn().execute(
        """SELECT e.account_id,e.folder,trim(e.message_id)!='' trackable,f.mode,f.revisit,f.note
           FROM emails e LEFT JOIN followups f ON f.email_id=e.id WHERE e.id=?""", (eid,)).fetchone()
    if not row:
        raise HTTPException(404, "邮件已移除")
    return dict(row)


class Update(BaseModel):
    account_id: int
    mode: Literal["now", "waiting", "later", "done", "reset"]
    revisit: date | None = None
    note: str | None = Field(None, max_length=180)


@router.put("/{kind}/{target}")
def update(kind: Kind, target: int, payload: Update):
    today = date.today()
    if payload.mode in ("waiting", "later"):
        if payload.revisit is None or payload.revisit <= today:
            raise HTTPException(400, "请选择明天或更晚的跟进日期")
    elif payload.revisit is not None:
        raise HTTPException(400, "只有等待或稍后处理可以设置跟进日期")
    if kind == "task" and payload.mode == "waiting":
        raise HTTPException(400, "请在对应邮件上跟踪回复")
    column = "memory_id" if kind == "task" else "email_id"
    with tx() as db:
        if kind == "task":
            row = db.execute("""SELECT state FROM mail_memory WHERE id=? AND account_id=?
                                AND kind='task' AND state IN ('confirmed','completed')""",
                             (target, payload.account_id)).fetchone()
        else:
            row = db.execute("SELECT id FROM emails WHERE id=? AND account_id=?",
                             (target, payload.account_id)).fetchone()
        if not row:
            raise HTTPException(404, "原始记录已变动，请刷新")
        previous = db.execute(f"SELECT note FROM followups WHERE {column}=?", (target,)).fetchone()
        if payload.mode == "reset":
            db.execute(f"DELETE FROM followups WHERE {column}=?", (target,))
            return {"ok": True}
        note = payload.note.strip() if payload.note is not None else (previous[0] if previous else "")
        if kind == "task":
            state = "completed" if payload.mode == "done" else "confirmed"
            if row["state"] != state:
                db.execute("UPDATE mail_memory SET state=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                           (state, target))
        seen = db.execute("SELECT coalesce(max(id),0) FROM emails").fetchone()[0]
        db.execute(
            f"""INSERT INTO followups({column},mode,revisit,note,seen_id) VALUES (?,?,?,?,?)
                ON CONFLICT({column}) DO UPDATE SET mode=excluded.mode,revisit=excluded.revisit,
                note=excluded.note,seen_id=excluded.seen_id,updated_at=CURRENT_TIMESTAMP""",
            (target, payload.mode, payload.revisit.isoformat() if payload.revisit else None, note, seen))
    return {"ok": True}
