"""Read-only daily work brief, separate from the draft-capable agent digest."""

from __future__ import annotations

import json
from datetime import datetime

from app.ai import studio
from app.core import jobs
from app.core.radar import View, view
from app.db.database import get_conn, tx


def candidates(aid):
    active = view(View(account_id=aid))
    upcoming = []
    for bucket in ("later", "waiting"):
        if active["counts"][bucket]:
            upcoming.extend(view(View(account_id=aid, bucket=bucket))["items"][:5])
    upcoming.sort(key=lambda it: it["checkpoint"] or "9999")
    result = []
    # A confirmed task and its automatic reply suggestion often cite the same
    # message. Keep separate tasks and explicit reminders, suppress only the echo.
    linked = {it["eid"] for it in active["items"] if it["kind"] == "task"}
    linked.update(it["arrival"] for it in active["items"] if it["arrival"])
    queue = [
        it for it in active["items"] if not (it["kind"] == "mail" and not it["mode"] and it["eid"] in linked)
    ]
    for it in queue[:16] + upcoming[:4]:
        label = "任务" if it["kind"] == "task" else "邮件"
        if it["arrival"]:
            label = "有新回信"
        elif it["bucket"] == "waiting":
            label = "等待反馈"
        elif it["bucket"] == "later":
            label = "即将跟进"
        result.append(
            {
                "ref": it["kind"] + str(it["target"]),
                "eid": it["arrival"] or it["eid"],
                "title": it["title"][:140],
                "kind": label,
                "due": it["due"],
                "revisit": it["revisit"],
                "reason": (it["note"] or it["reason"] or "")[:160],
                "excerpt": (it["evidence"] or "")[:160],
                "importance": it["importance"],
                "bucket": it["bucket"],
            }
        )
    return active["counts"], result


def read(aid):
    db = get_conn()
    counts, rows = candidates(aid)
    stored = db.execute("SELECT * FROM studio_briefs WHERE account_id=?", (aid,)).fetchone()
    policy = db.execute("SELECT * FROM studio_schedule WHERE account_id=?", (aid,)).fetchone()
    now = datetime.now()
    saved = []
    if stored and stored["day"] != now.date().isoformat():
        db.execute("DELETE FROM studio_briefs WHERE account_id=? AND day=?", (aid, stored["day"]))
    elif stored:
        saved = json.loads(stored["entries"])
    current = {r["ref"]: r for r in rows}
    entries = []
    for entry in saved:
        source = entry["source"]
        if current.get(source["ref"]) == source:
            entries.append(dict(**source, action=entry["action"], risk=entry["risk"]))
    # The local list is always usable, including before the first model call.
    return {
        "counts": counts,
        "items": entries or rows[:5],
        "available": len(rows),
        "generated": stored["created"] if saved else None,
        "brief_model": stored["model"] if saved else None,
        "stale": len(saved) != len(entries),
        "ai": bool(entries),
        "schedule": dict(policy) if policy else None,
    }


def generate(aid, endpoint, model, policy_id=None):
    started = datetime.now()
    _, rows = candidates(aid)
    if not rows:
        return 0
    by_ref = {row["ref"]: row for row in rows}
    raw = studio.infer(
        aid,
        endpoint,
        model,
        "brief",
        """生成工作晨报，优先逾期、今天的承诺和需要响应的回信，其次考虑重要性和等待进度。
返回按优先级排列的 JSON 数组，最多五项，每项 {"ref":"原编号","action":"一句可执行的下一步","risk":"已知风险或尚未兑现的承诺，无依据则留空"}。
只用给出的编号，不猜测日期、责任人或承诺。待跟进的远期事项不能写成已经逾期。""",
        {"today": started.date().isoformat(), "items": rows},
    )
    selected = {}
    for part in raw if isinstance(raw, list) else []:
        if not isinstance(part, dict):
            continue
        ref = studio.clean(part.get("ref"), 40)
        action = studio.clean(part.get("action"))
        if ref in by_ref and action and ref not in selected:
            selected[ref] = {"source": by_ref[ref], "action": action, "risk": studio.clean(part.get("risk"))}
        if len(selected) == 5:
            break
    if not selected:
        raise studio.StudioError("晨报没有可核对的来源，已保留原有内容")
    with tx() as db:
        if (
            policy_id is not None
            and not db.execute(
                "SELECT 1 FROM studio_schedule WHERE id=? AND account_id=?", (policy_id, aid)
            ).fetchone()
        ):
            return 0
        db.execute(
            "INSERT OR REPLACE INTO studio_briefs VALUES (?,?,?,?,?)",
            (
                aid,
                started.date().isoformat(),
                started.isoformat(timespec="minutes"),
                model,
                json.dumps(list(selected.values()), ensure_ascii=False),
            ),
        )
    return len(selected)


@jobs.runner("studio_morning")
def run(job_id, account_id, policy_id):
    row = (
        get_conn()
        .execute("SELECT * FROM studio_schedule WHERE id=? AND account_id=?", (policy_id, account_id))
        .fetchone()
    )
    if not row:
        return {"skipped": True}
    try:
        count = generate(account_id, row["endpoint"], row["model"], policy_id)
    except Exception:  # noqa: BLE001 - never expose provider errors or message content
        get_conn().execute(
            "UPDATE studio_schedule SET error=? WHERE id=?",
            ("本次生成失败，请检查模型连接后手动生成", policy_id),
        )
        raise RuntimeError("自动晨报生成失败") from None
    if count:
        from app.core.sync import add_notification

        add_notification("studio_morning", "工作晨报已就绪", f"今天优先关注 {count} 项", str(account_id))
    return {"count": count}


def schedule():
    now = datetime.now()
    day = now.date().isoformat()
    get_conn().execute("DELETE FROM studio_briefs WHERE day<?", (day,))
    rows = (
        get_conn()
        .execute(
            "SELECT * FROM studio_schedule WHERE morning<=? AND attempted!=?", (now.strftime("%H:%M"), day)
        )
        .fetchall()
    )
    for row in rows:
        aid = row["account_id"]
        if studio.config(aid) != (row["endpoint"], row["model"]):
            continue
        if not candidates(aid)[1]:
            continue
        claimed = get_conn().execute(
            "UPDATE studio_schedule SET attempted=?,error='' WHERE id=? AND attempted!=?",
            (day, row["id"], day),
        )
        if claimed.rowcount:
            jobs.submit("studio_morning", account_id=aid, policy_id=row["id"])
