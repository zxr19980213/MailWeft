"""Follow-ups use isolated local inboxes and never touch a live mail server."""
from datetime import date, timedelta
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core import imap_client, outbox, sync
from app.db.database import get_conn, run_migrations
from app.main import app

run_migrations()
client = TestClient(app, base_url="http://127.0.0.1")
TODAY = date.today()
TOMORROW = (TODAY + timedelta(days=1)).isoformat()


def account():
    return get_conn().execute("INSERT INTO accounts(email,imap_server) VALUES (?, 'imap.invalid')",
                              (uuid.uuid4().hex + "@example.org",)).lastrowid


def mail(aid, *, needs=0, category="work", folder="INBOX", parent="", mid="<root@example.org>", sender="team@example.org"):
    return get_conn().execute(
        """INSERT INTO emails(account_id,uid,message_id,reply_parent,subject,sender_email,folder,needs_reply,
                             category,snippet,body_text,date)
           VALUES (?,?,?,?,'确认排期',?,?,?,?, '请确认季度交流会', 'PRIVATE BODY', datetime('now'))""",
        (aid, uuid.uuid4().int >> 67, mid, parent, sender, folder, needs, category)).lastrowid


def board(aid, bucket="now", **kw):
    r = client.post("/api/radar/view", json=dict(account_id=aid, bucket=bucket, **kw))
    assert r.is_success and "PRIVATE BODY" not in r.text
    return r.json()


def change(aid, eid, mode, kind="mail", **kw):
    return client.put(f"/api/radar/{kind}/{eid}", json=dict(account_id=aid, mode=mode, **kw))


def test_pending_rules_scope_and_search():
    a, b = account(), account()
    first = mail(a, needs=1)
    mail(b, needs=1)
    mail(a, needs=1, folder="Archive")
    for category in ("promo", "spam", "verification"):
        mail(a, needs=1, category=category)
    assert [r["eid"] for r in board(a)["items"]] == [first]
    assert change(b, first, "done").status_code == 404
    assert change(a, first, "later", revisit=TODAY.isoformat()).status_code == 400
    assert change(a, first, "waiting").status_code == 400
    assert change(a, first, "later", revisit=TOMORROW, note="Follow UP").is_success
    assert board(a, "later", search="follow up")["counts"]["later"] == 1
    assert board(b, search="follow up")["counts"]["now"] == 0
    assert not board(a)["items"]
    get_conn().execute("UPDATE followups SET revisit=? WHERE email_id=?", (TODAY.isoformat(), first))
    assert board(a)["items"][0]["note"] == "Follow UP"
    assert change(a, first, "done").is_success
    assert board(a, "done")["items"][0]["target"] == first
    assert change(a, first, "now").is_success
    assert board(a)["items"][0]["note"] == "Follow UP"
    assert change(a, first, "reset").is_success
    assert board(a)["items"][0]["mode"] is None
    assert get_conn().execute("SELECT is_read,needs_reply FROM emails WHERE id=?", (first,)).fetchone()[:] == (0,1)


def test_wait_for_direct_reply_excludes_old_other_account_and_same_subject():
    a, b = account(), account()
    source = mail(a, folder="Sent")
    header = "<root@example.org>"
    mail(a, parent=header)
    assert change(a, source, "waiting", revisit=TOMORROW).is_success
    mail(b, parent=header)
    mail(a, parent=header, category="spam")
    mail(a, parent="<elsewhere@example.org>")
    mail(a, parent=header, folder="Archive")
    mail(a, parent=header, sender=get_conn().execute("SELECT email FROM accounts WHERE id=?", (a,)).fetchone()[0])
    assert board(a)["counts"]["waiting"] == 1
    reply = mail(a, parent=header)
    assert board(a)["items"][0]["arrival"] == reply
    assert change(a, source, "waiting", revisit=TOMORROW).is_success
    assert board(a)["counts"]["waiting"] == 1
    get_conn().execute("DELETE FROM emails WHERE id=?", (source,))
    assert not get_conn().execute("SELECT 1 FROM followups WHERE email_id=?", (source,)).fetchone()


def test_sent_link_and_draft_reuse(monkeypatch):
    aid = account()
    eid = mail(aid, needs=1)
    db = get_conn()
    did = db.execute("""INSERT INTO user_drafts(account_id,in_reply_to,mode,to_addrs)
                       VALUES (?,?,'reply','team@example.org')""", (aid,eid)).lastrowid
    assert board(aid)["items"][0]["draft_id"] == did
    monkeypatch.setattr(outbox.mailbox, "load_account", lambda aid: object())
    monkeypatch.setattr(outbox.mailbox, "send_message", lambda *a, **kw: {"Message-ID": "<sent@example.org>"})
    monkeypatch.setattr(outbox, "_mark_original_seen", lambda eid: None)
    outbox.send_user_draft(did)
    assert not board(aid)["items"]
    assert change(aid, eid, "waiting", revisit=TOMORROW).is_success
    reply = mail(aid, parent="<sent@example.org>")
    assert board(aid)["items"][0]["arrival"] == reply


def test_sent_folder_and_ingestion():
    aid = account()
    mail(aid, needs=1)
    get_conn().execute("INSERT INTO folders(account_id,name,special_use) VALUES (?,'Sent','sent')", (aid,))
    parsed = imap_client.ParsedMessage(uid=100, message_id="<other@example.org>", subject="回复",
        sender_name="", sender_email="me@example.org", recipients=[], cc=[], date=None,
        body_text="", body_html="", attachments=[],
        reply_parent=imap_client._direct_parent({"in-reply-to": [" <root@example.org> "]}))
    sync._upsert_email(aid, "Sent", parsed)
    assert not board(aid)["items"]
    assert not imap_client._direct_parent({"in-reply-to":["<one> <two>"]})
    assert not imap_client._direct_parent({"in-reply-to":["<one>", "<two>"]})


@pytest.mark.parametrize("original", ["confirmed", "pending"])
def test_task_deadline_and_memory_coherence(original):
    a, b = account(), account()
    eid = mail(a)
    db = get_conn()
    task = db.execute("""INSERT INTO mail_memory(account_id,kind,title,content,state,due,fingerprint)
        VALUES (?,'task','参会','确认时间',?,?,'f')""", (a,original,TOMORROW)).lastrowid
    db.execute("INSERT INTO memory_evidence VALUES (?,?,'确认时间')", (task,eid))
    if original == "pending":
        assert not board(a,"later")["items"]
        assert change(a,task,"done",kind="task").status_code == 404
        return
    assert board(a,"later")["items"][0]["kind"] == "task"
    assert change(b,task,"done",kind="task").status_code == 404
    assert change(a,task,"waiting",kind="task",revisit=TOMORROW).status_code == 400
    assert change(a,task,"now",kind="task").is_success
    assert board(a)["items"][0]["due"] == TOMORROW
    assert change(a,task,"done",kind="task").is_success
    assert db.execute("SELECT state FROM mail_memory WHERE id=?", (task,)).fetchone()[0] == "completed"
    db.execute("UPDATE mail_memory SET state='confirmed' WHERE id=?", (task,))
    assert board(a,"later")["counts"]["done"] == 0
    assert change(a,task,"done",kind="task").is_success
    assert change(a,task,"now",kind="task").is_success
    assert board(a)["items"][0]["task_state"] == "confirmed"
    db.execute("DELETE FROM emails WHERE id=?", (eid,))
    assert not board(a)["items"]


def test_pagination_and_overdue_first():
    a = account()
    ids = [mail(a, needs=1) for _ in range(44)]
    get_conn().execute("UPDATE emails SET importance='critical' WHERE id=?", (ids[-1],))
    first = board(a)
    assert first["counts"]["now"] == 44 and first["items"][0]["eid"] == ids[-1]
    all_ids = [r["eid"] for r in first["items"] + board(a, offset=40)["items"]]
    assert len(all_ids) == len(set(all_ids)) == 44


def test_reader_can_track_arbitrary_sent_mail_without_ai():
    a = account()
    eid = mail(a, folder="Sent", mid="")
    detail = client.get(f"/api/radar/mail/{eid}")
    assert detail.is_success and not detail.json()["trackable"]
    assert change(a,eid,"waiting",revisit=TOMORROW).is_success
    assert board(a, "waiting")["items"][0]["eid"] == eid
    assert change(a,eid,"reset").is_success
    assert not board(a, "waiting")["items"]


def test_scheduled_is_not_a_sent_reply():
    a = account()
    eid = mail(a, needs=1)
    get_conn().execute("""INSERT INTO user_drafts(account_id,in_reply_to,mode,status)
                       VALUES (?,?,'reply','scheduled')""", (a,eid))
    row = board(a)["items"][0]
    assert row["scheduled"] and row["draft_id"] is None
