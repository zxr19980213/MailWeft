"""Small declarative rule language. No general expressions, network or mailbox actions."""

from __future__ import annotations

import json
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

from app.ai.categories import CATEGORY_KEYS
from app.db.database import get_conn, tx


class Rule(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    sender: str = Field("", max_length=254)
    subject: str = Field("", max_length=90)
    category: str
    intent: str = Field(min_length=1, max_length=32)
    importance: Literal["low", "normal", "high", "critical"]
    needs_reply: StrictBool

    @model_validator(mode="after")
    def check(self):
        if not self.subject and not self.sender:
            raise ValueError("请指定发件人或主题关键词")
        self.sender = self.sender.lower()
        if self.sender and not re.fullmatch(r"[^@\s<>*]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+", self.sender):
            raise ValueError("发件人请使用完整地址或 @域名")
        if self.category not in CATEGORY_KEYS:
            raise ValueError("请选择已有分类")
        if self.category in {"spam", "verification", "promo"} and self.needs_reply:
            raise ValueError("垃圾、营销或验证码不应标记为需要回复")
        return self

    def matches(self, row):
        address = row["sender_email"].strip().lower()
        if self.sender:
            if self.sender.startswith("@"):
                if not address.endswith(self.sender):
                    return False
            elif address != self.sender:
                return False
        return self.subject.casefold() in row["subject"].casefold()


def enabled(aid):
    return [
        (r["id"], Rule.model_validate_json(r["spec"]))
        for r in get_conn().execute(
            "SELECT id,spec FROM studio_rules WHERE account_id=? AND enabled=1 ORDER BY id DESC", (aid,)
        )
    ]


def match_new(aid, row, rules):
    """Caller has already handled sender lists. Latest enabled match wins."""
    if row["folder"] != "INBOX":
        return False
    for rid, spec in rules:
        if not spec.matches(row):
            continue
        with tx() as db:
            updated = db.execute(
                """UPDATE emails SET category=?,intent=?,importance=?,needs_reply=?,
                   reply_reason=?,ai_classified_at=CURRENT_TIMESTAMP
                   WHERE id=? AND account_id=? AND folder='INBOX' AND corrected_at IS NULL
                   AND EXISTS(SELECT 1 FROM studio_rules WHERE id=? AND account_id=? AND enabled=1)""",
                (
                    spec.category,
                    spec.intent,
                    spec.importance,
                    int(spec.needs_reply),
                    f"命中自动规则 #{rid}",
                    row["id"],
                    aid,
                    rid,
                    aid,
                ),
            )
            if updated.rowcount:
                db.execute("UPDATE studio_rules SET hits=hits+1 WHERE id=?", (rid,))
                return True
    return False


def preview(aid, rule):
    from app.core.pipeline import get_sender_lists, match_sender_list

    lists = get_sender_lists()
    rows = get_conn().execute(
        """SELECT id,subject,sender_email,date,corrected_at FROM emails
           WHERE account_id=? AND folder='INBOX' ORDER BY date_sort DESC,id DESC LIMIT 500""",
        (aid,),
    )
    examples = []
    scanned = matched = protected = 0
    for row in rows:
        scanned += 1
        if not rule.matches(row):
            continue
        if row["corrected_at"] or match_sender_list(row["sender_email"], lists):
            protected += 1
            continue
        matched += 1
        if len(examples) < 8:
            examples.append(dict(row))
    return {"scanned": scanned, "matched": matched, "protected": protected, "examples": examples}


def listing(aid):
    return [
        {"id": r["id"], "spec": json.loads(r["spec"]), "enabled": bool(r["enabled"]), "hits": r["hits"]}
        for r in get_conn().execute("SELECT * FROM studio_rules WHERE account_id=? ORDER BY id DESC", (aid,))
    ]
