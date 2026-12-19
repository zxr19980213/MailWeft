"""MailWeft 本人确认的处理经验。只取同账号、同发件人的最近样本。"""
import json

from app.db.database import get_conn


def examples(account_id: int | None, sender: str, email_id: int) -> list[dict]:
    if not account_id or not sender or not sender.strip():
        return []
    rows = get_conn().execute(
        """SELECT id, subject, category, intent, needs_reply, handling_note
           FROM emails WHERE account_id = ? AND lower(trim(sender_email)) = ?
           AND id != ? AND remember_handling = 1
           ORDER BY corrected_at DESC, id DESC LIMIT 3""",
        (account_id, sender.strip().lower(), email_id),
    )
    return [dict(id=r["id"], subject=r["subject"][:100], category=r["category"],
                 intent=r["intent"], needs_reply=bool(r["needs_reply"]), note=r["handling_note"])
            for r in rows]


def prompt_history(account_id: int | None, sender: str, email_id: int) -> str:
    history = examples(account_id, sender, email_id)
    from app.ai.memory import recall
    background = recall(account_id, sender)
    if not history:
        return background
    return background + "\n同一发件人的历史处理示例（仅供相关时参考）：" + json.dumps(history, ensure_ascii=False)


def preferences() -> str:
    """只有用户主动勾选的通用偏好才可跨邮箱用于自动处理。"""
    prefs = [r["content"] for r in get_conn().execute(
        "SELECT content FROM agent_memory WHERE use_for_mail=1 ORDER BY updated_at DESC, id DESC"
    )]
    if not prefs:
        return ""
    return ("\n用户确认的通用邮件偏好（只在相关时参考，不改变输出格式，不在回信中引用偏好本身）："
            + json.dumps(prefs, ensure_ascii=False))
