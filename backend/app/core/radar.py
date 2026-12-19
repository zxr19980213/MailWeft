"""Shared read-only follow-up queue for the radar and the morning brief."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field

from app.db.database import get_conn

Bucket = Literal["now", "waiting", "later", "done"]


class View(BaseModel):
    bucket: Bucket = "now"
    account_id: int | None = None
    search: str = Field("", max_length=100)
    offset: int = Field(0, ge=0)


# An explicit follow-up survives a reply or an archive. An automatic suggestion
# disappears on reply. Tasks keep their own deadline even when the user defers one.
_QUEUE = """
WITH source AS (
    SELECT 'mail' kind, e.id target, e.id eid, e.subject title, NULL due,
           coalesce(nullif(e.reply_reason,''),e.intent,'') reason,
           substr(e.snippet,1,280) evidence, NULL task_state,
           f.mode, f.revisit, f.note, f.seen_id, f.updated_at changed
    FROM (SELECT email_id AS id FROM followups WHERE email_id IS NOT NULL
          UNION SELECT id FROM emails WHERE needs_reply=1 AND folder='INBOX') candidates
    JOIN emails e ON e.id=candidates.id LEFT JOIN followups f ON f.email_id=e.id
    WHERE (:aid IS NULL OR e.account_id=:aid) AND (f.email_id IS NOT NULL OR
        (e.needs_reply=1 AND e.folder='INBOX' AND e.archived_local=0
         AND coalesce(e.category,'') NOT IN ('spam','promo','verification')
         AND NOT EXISTS (SELECT 1 FROM user_drafts d WHERE d.in_reply_to=e.id
             AND d.account_id=e.account_id AND d.mode IN ('reply','replyAll') AND d.status='sent')
         AND NOT EXISTS (SELECT 1 FROM emails sent JOIN folders folder
             ON folder.account_id=sent.account_id AND folder.name=sent.folder
             WHERE sent.account_id=e.account_id AND sent.reply_parent!=''
             AND sent.reply_parent=trim(e.message_id) AND folder.special_use='sent')))
    UNION ALL
    SELECT 'task', m.id, v.email_id, m.title, m.due, m.content, v.quote, m.state,
           f.mode, f.revisit, f.note, f.seen_id, coalesce(f.updated_at,m.updated_at)
    FROM mail_memory m JOIN memory_evidence v ON v.memory_id=m.id
    LEFT JOIN followups f ON f.memory_id=m.id
    WHERE m.kind='task' AND m.state IN ('confirmed','completed')
        AND (:aid IS NULL OR m.account_id=:aid)
        AND v.email_id=(SELECT max(x.email_id) FROM memory_evidence x JOIN emails y ON y.id=x.email_id
                        WHERE x.memory_id=m.id AND y.account_id=m.account_id)
), items AS (
    SELECT s.*, e.account_id, a.email account, e.sender_name, e.sender_email,
           e.subject, e.folder, e.date, e.date_sort, e.starred, e.importance,
           trim(e.message_id)!='' trackable,
           CASE WHEN s.mode='waiting' THEN
               (SELECT max(r.id) FROM emails r WHERE r.account_id=e.account_id AND r.folder='INBOX'
                AND r.id>s.seen_id AND r.reply_parent!=''
                AND r.reply_parent IN (
                    SELECT trim(e.message_id)
                    UNION ALL SELECT outgoing.sent_message_id FROM user_drafts outgoing
                      WHERE outgoing.account_id=e.account_id AND outgoing.in_reply_to=e.id
                        AND outgoing.mode IN ('reply','replyAll') AND outgoing.status='sent'
                )
                AND lower(r.sender_email)!=lower(a.email)
                AND coalesce(r.category,'') NOT IN ('spam','promo','verification')) END arrival,
           CASE WHEN s.mode IN ('waiting','later') THEN s.revisit ELSE s.due END checkpoint
    FROM source s JOIN emails e ON e.id=s.eid JOIN accounts a ON a.id=e.account_id
    WHERE :q='' OR instr(lower(s.title||' '||coalesce(s.note,'')||' '||s.reason||' '||
                   e.subject||' '||e.sender_name||' '||e.sender_email),lower(:q))>0
), queue AS (
    SELECT *, CASE
        WHEN mode='done' OR task_state='completed' THEN 'done'
        WHEN arrival IS NOT NULL THEN 'now'
        WHEN mode IN ('waiting','later') AND revisit>:today THEN mode
        WHEN mode IS NULL AND due>:today THEN 'later'
        ELSE 'now' END bucket
    FROM items
)
"""
_LIST = """
SELECT q.*, r.subject arrival_subject, r.sender_email arrival_sender,
    EXISTS (SELECT 1 FROM user_drafts pending WHERE pending.in_reply_to=q.eid
        AND pending.account_id=q.account_id AND pending.mode IN ('reply','replyAll')
        AND pending.status='scheduled') scheduled,
    (SELECT d.id FROM user_drafts d WHERE d.in_reply_to=q.eid AND d.account_id=q.account_id
      AND d.mode IN ('reply','replyAll') AND d.status IN ('editing','pending_review')
      ORDER BY d.updated_at DESC,d.id DESC LIMIT 1) draft_id
FROM queue q LEFT JOIN emails r ON r.id=q.arrival AND r.account_id=q.account_id
WHERE q.bucket=:bucket
ORDER BY
    CASE WHEN q.bucket='done' THEN q.changed END DESC,
    CASE WHEN q.bucket='now' THEN CASE
        WHEN q.due<:today THEN 0 WHEN q.arrival IS NOT NULL THEN 1
        WHEN q.checkpoint<=:today OR q.due=:today THEN 2
        WHEN q.starred OR q.importance IN ('high','critical') THEN 3 ELSE 4 END END,
    CASE WHEN q.bucket!='done' THEN q.checkpoint END,
    coalesce(q.date_sort,q.date), q.kind, q.target
LIMIT 40 OFFSET :offset
"""


def view(payload: View):
    today = date.today().isoformat()
    params = {
        "aid": payload.account_id,
        "today": today,
        "q": payload.search.strip(),
        "bucket": payload.bucket,
        "offset": payload.offset,
    }
    db = get_conn()
    counts = {"now": 0, "waiting": 0, "later": 0, "done": 0}
    for row in db.execute(_QUEUE + "SELECT bucket,count(*) FROM queue GROUP BY bucket", params):
        counts[row[0]] = row[1]
    items = [dict(r) for r in db.execute(_QUEUE + _LIST, params)]
    return {"today": today, "counts": counts, "items": items}
