"""Synthetic accounts only. Exercise real SQLite, HTTP API and a local OpenAI protocol fixture."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from uuid import uuid4

import pytest
from app.ai import morning, tasks
from app.core import jobs, pipeline
from app.db.database import get_conn, run_migrations
from app.main import app
from fastapi.testclient import TestClient

run_migrations()
client = TestClient(app, base_url="http://127.0.0.1")
RULE = {
    "subject": "周报",
    "sender": "@example.org",
    "category": "work",
    "intent": "进度汇报",
    "importance": "high",
    "needs_reply": False,
}
CONFIG = {"endpoint": "https://fake.invalid/v1", "model": "fixture"}


def add_account():
    return (
        get_conn()
        .execute(
            "INSERT INTO accounts(email,imap_server) VALUES (?, 'imap.invalid')",
            (uuid4().hex + "@example.org",),
        )
        .lastrowid
    )


def mail(
    aid,
    subject="星桥周报",
    sender="team@example.org",
    folder="INBOX",
    recipients=None,
    body="已确认采用蓝色方案",
    needs=1,
):
    return (
        get_conn()
        .execute(
            """INSERT INTO emails(account_id,uid,subject,sender_email,folder,recipients,snippet,body_text,date,needs_reply)
           VALUES (?,?,?,?,?,?,?,?,datetime('now'),?)""",
            (
                aid,
                uuid4().int >> 66,
                subject,
                sender,
                folder,
                json.dumps(recipients or []),
                body[:180],
                body,
                needs,
            ),
        )
        .lastrowid
    )


def root(aid):
    return f"/api/studio/{aid}"


@pytest.fixture
def pair(monkeypatch):
    a, b = add_account(), add_account()
    monkeypatch.setattr(tasks, "_ai_config", lambda *args: (CONFIG["endpoint"], CONFIG["model"], None))
    monkeypatch.setattr(tasks.llm, "chat", lambda *args, **kw: pytest.fail("Unexpected model request"))
    try:
        yield a, b
    finally:
        get_conn().execute("DELETE FROM accounts WHERE id IN (?,?)", (a, b))


def test_portrait_links_exact_contact_and_confirmed_project(pair, monkeypatch):
    a, b = pair
    db = get_conn()
    db.execute("INSERT INTO folders(account_id,name,special_use) VALUES (?,'Sent','sent')", (a,))
    first = mail(a)
    sent = mail(a, folder="Sent", recipients=["Team <TEAM@example.org>"])
    mail(a, folder="Sent", recipients=["otherteam@example.org"])
    mail(b, body="不应出现")
    for state in ("confirmed", "pending"):
        m = db.execute(
            """INSERT INTO mail_memory(account_id,kind,title,content,state,fingerprint)
          VALUES (?,'project','海星计划','决定',?,?)""",
            (a, state, state),
        ).lastrowid
        db.execute("INSERT INTO memory_evidence VALUES (?,?,?)", (m, first, "采用蓝色方案"))
    assert client.get(root(a) + "/directory").json()["projects"] == ["海星计划"]
    result = client.post(root(a) + "/history", json={"kind": "project", "term": "海星计划"}).json()
    assert len(result["facts"]) == 1 and result["messages"][0]["id"] == first
    args = {"kind": "person", "term": "Team@example.org"}
    data = client.post(root(a) + "/history", json=args).json()
    assert {r["id"] for r in data["messages"]} == {first, sent} and data["sent"] == 1

    def infer(*args, **kw):
        assert "不应出现" not in args[4]
        valid = {"id": first, "type": "决定", "text": "蓝色", "quote": "采用蓝色方案"}
        return json.dumps([valid, dict(valid, id=-1), dict(valid, quote="编造的结论")]), {}

    monkeypatch.setattr(tasks.llm, "chat", infer)
    insights = client.post(root(a) + "/insights", json={**args, **CONFIG}).json()["insights"]
    assert len(insights) == 1 and insights[0]["id"] == first


def test_rules_preview_then_pipeline(pair, monkeypatch):
    a, b = pair
    eid = mail(a)
    fixed = mail(a)
    foreign = mail(b)
    db = get_conn()
    db.execute("UPDATE emails SET corrected_at=CURRENT_TIMESTAMP,category='personal' WHERE id=?", (fixed,))
    preview = client.post(root(a) + "/preview", json=RULE).json()
    assert (preview["matched"], preview["protected"]) == (1, 1)
    assert db.execute("SELECT category FROM emails WHERE id=?", (eid,)).fetchone()[0] != "work"
    rid = client.post(root(a) + "/rules", json=RULE).json()["id"]
    assert client.post(root(a) + "/rules", json=RULE).status_code == 409
    assert client.delete(root(b) + f"/rules/{rid}").status_code == 404
    assert client.post(root(a) + "/rules", json=dict(RULE, send=True)).status_code == 422
    assert client.post(root(a) + "/rules", json=dict(RULE, sender="", subject="")).status_code == 422
    pipeline.process_new_emails({"id": a}, [eid, fixed, foreign])
    assert db.execute(
        "SELECT category,intent,needs_reply,archived_local FROM emails WHERE id=?", (eid,)
    ).fetchone()[:] == ("work", "进度汇报", 0, 0)
    assert db.execute("SELECT category FROM emails WHERE id=?", (fixed,)).fetchone()[0] == "personal"
    assert db.execute("SELECT intent FROM emails WHERE id=?", (foreign,)).fetchone()[0] != "进度汇报"
    assert client.get(root(a)).json()["rules"][0]["hits"] == 1
    assert client.put(root(a) + f"/rules/{rid}?enabled=false").is_success
    monkeypatch.setattr(tasks, "classify_batch", lambda batch, account_id: [])
    pipeline.process_new_emails({"id": a}, [mail(a)])
    assert client.delete(root(a) + f"/rules/{rid}").is_success


def test_grammar_rejects_hallucinations_side_effects_and_unauthorized_calls(pair, monkeypatch):
    a, _ = pair
    route = root(a) + "/parse"
    data = dict(CONFIG, instruction="把 @example.org 的周报设为重要工作邮件，不用回复")
    assert client.post(route, json=dict(data, instruction="自动删除所有邮件")).status_code == 400
    assert client.post(route, json=dict(data, model="other")).status_code == 400
    monkeypatch.setattr(
        tasks.llm, "chat", lambda *args, **kw: (json.dumps(dict(RULE, sender="x@mail.invalid")), {})
    )
    assert client.post(route, json=data).status_code == 400
    monkeypatch.setattr(tasks.llm, "chat", lambda *args, **kw: (json.dumps(RULE), {}))
    assert client.post(route, json=data).json()["spec"] == RULE
    get_conn().execute("UPDATE accounts SET ai_grants='{}' WHERE id=?", (a,))
    assert client.post(route, json=data).status_code == 400


def test_samples_review_style_injection_and_revocation(pair, monkeypatch):
    a, b = pair
    db = get_conn()
    me = db.execute("SELECT email FROM accounts WHERE id=?", (a,)).fetchone()[0]
    db.execute("INSERT INTO folders(account_id,name,special_use) VALUES (?,'Sent','sent')", (a,))
    mail(a, folder="Sent", sender=me, body="先同步方案，请确认预算和时间窗口。\n> 第三方旧信")
    mail(
        a, folder="Sent", sender="stranger@example.org", body="这段内容不属于本账号作者，不能出现在学习样本中"
    )
    for origin in ("human", "ai"):
        db.execute(
            """INSERT INTO user_drafts(account_id,origin,status,body_html)
            VALUES (?,?,'sent',?)""",
            (a, origin, "<p>" + origin + " 本周请完成方案，辛苦了。</p><blockquote>第三方旧信</blockquote>"),
        )
    rows = client.get(root(a) + "/samples").json()["samples"]
    assert len(rows) == 2 and "第三方旧信" not in str(rows) and "ai 本周" not in str(rows)
    refs = [r["ref"] for r in rows]
    assert client.post(root(b) + "/learn", json=dict(CONFIG, refs=refs)).status_code == 400
    seen = []

    def chat(*args, **kw):
        seen.append(args)
        return json.dumps({"tone": "开门见山", "structure": "两段", "closing": "简短"}), {}

    monkeypatch.setattr(tasks.llm, "chat", chat)
    learned = client.post(root(a) + "/learn", json=dict(CONFIG, refs=refs)).json()["text"]
    assert "开门见山" in learned and "第三方旧信" not in seen[0][4]
    assert not client.get(root(a)).json()["style"]
    eid = mail(a)
    row = db.execute("SELECT * FROM emails WHERE id=?", (eid,)).fetchone()
    for enabled in (True, False):
        assert client.put(root(a) + "/style", json={"text": learned, "enabled": enabled}).is_success
        tasks.generate_reply_draft(row, me, account_id=a)
        assert ("开门见山" in seen[-1][3]) == enabled
    assert client.get(root(b)).json()["style"] is None
    assert client.delete(root(a) + "/style").is_success
    assert client.get(root(a)).json()["style"] is None


def test_brief_schedule_one_per_day_and_stale_sources(pair, monkeypatch):
    a, b = pair
    for _ in range(7):
        mail(a)
    mail(b, subject="隔离邮箱")
    calls = []

    def chat(*args, **kw):
        calls.append(args)
        assert "隔离邮箱" not in args[4]
        rows = json.loads(args[4])["items"]
        valid = [{"ref": r["ref"], "action": "确认时间", "risk": "待核实"} for r in rows]
        return json.dumps([{"ref": "invalid", "action": "错误"}, valid[0], *valid]), {}

    monkeypatch.setattr(tasks.llm, "chat", chat)
    monkeypatch.setattr(jobs._executor, "submit", lambda fn, *args: fn(*args))
    assert client.put(root(a) + "/schedule", json=dict(CONFIG, morning="00:00")).is_success
    with monkeypatch.context() as changed:
        changed.setattr(tasks, "_ai_config", lambda *args: ("https://another.invalid", "fixture", None))
        morning.schedule()
        assert not calls
    morning.schedule()
    morning.schedule()
    assert len(calls) == 1
    report = client.get(root(a) + "/brief").json()
    assert report["ai"] and len(report["items"]) == 5
    eid = report["items"][0]["eid"]
    assert client.put(f"/api/radar/mail/{eid}", json={"account_id": a, "mode": "done"}).is_success
    fresh = client.get(root(a) + "/brief").json()
    assert fresh["stale"] and eid not in [r["eid"] for r in fresh["items"]]
    assert not client.get(root(b) + "/brief").json()["ai"]
    assert client.delete(root(a) + "/brief").is_success
    assert client.delete(root(a) + "/schedule").is_success


def test_real_openai_client_with_loopback_fixture(pair, monkeypatch):
    """Exercise OpenAI SDK serialization/response parsing, without a provider or token."""
    a, _ = pair
    received = []

    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            received.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            body = json.dumps(
                {
                    "id": "local",
                    "object": "chat.completion",
                    "created": 1,
                    "model": "fixture",
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": json.dumps(RULE)},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 8, "total_tokens": 18},
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    with HTTPServer(("127.0.0.1", 0), Endpoint) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            base = "http://127.0.0.1:" + str(server.server_port) + "/v1"
            monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
            monkeypatch.setattr(tasks, "_ai_config", lambda *args: (base, "fixture", None))
            monkeypatch.setattr(tasks.llm, "chat", REAL_CHAT)
            r = client.post(
                root(a) + "/parse",
                json={
                    "endpoint": base,
                    "model": "fixture",
                    "instruction": "@example.org 的周报设为重要工作邮件",
                },
            )
            assert r.is_success and r.json()["spec"] == RULE
            assert received[0][0] == "/v1/chat/completions"
        finally:
            server.shutdown()
            worker.join(2)


REAL_CHAT = tasks.llm.chat


def test_reviewed_text_cannot_be_replaced_before_learning(pair):
    a, _ = pair
    db = get_conn()
    for label in ("第一版", "第二版"):
        db.execute(
            """INSERT INTO user_drafts(account_id,origin,status,body_html)
                    VALUES (?,'human','sent',?)""",
            (a, label + " 请查收会议纪要，辛苦你确认。"),
        )
    refs = [s["ref"] for s in client.get(root(a) + "/samples").json()["samples"]]
    assert len(refs) == 2
    db.execute("UPDATE user_drafts SET body_html='更新后正文包含未曾授权的其他内容' WHERE account_id=?", (a,))
    response = client.post(root(a) + "/learn", json=dict(CONFIG, refs=refs))
    assert response.status_code == 400 and "样本有变化" in response.text


def test_brief_prefers_confirmed_task_and_expires_yesterday(pair):
    a, _ = pair
    db = get_conn()
    eid = mail(a)
    mid = db.execute(
        """INSERT INTO mail_memory(account_id,kind,title,content,state,due,fingerprint)
        VALUES (?,'task','确认时间','答复邀请','confirmed',date('now','localtime','-1 day'),'task')""",
        (a,),
    ).lastrowid
    db.execute("INSERT INTO memory_evidence VALUES (?,?,?)", (mid, eid, "确认时间"))
    db.execute(
        """INSERT INTO studio_briefs VALUES (?,date('now','localtime','-1 day'),'old','test','[]')""", (a,)
    )
    report = client.get(root(a) + "/brief").json()
    assert len(report["items"]) == 1 and report["items"][0]["ref"] == "task" + str(mid)
    assert not db.execute("SELECT 1 FROM studio_briefs WHERE account_id=?", (a,)).fetchone()


def test_rule_cannot_widen_address_or_override_sender_lists(pair, monkeypatch):
    a, _ = pair
    monkeypatch.setattr(tasks.llm, "chat", lambda *args, **kwargs: (json.dumps(RULE), {}))
    data = dict(CONFIG, instruction="把 team@example.org 的周报归为工作")
    assert client.post(root(a) + "/parse", json=data).status_code == 400
    eid = mail(a)
    monkeypatch.setattr(pipeline, "match_sender_list", lambda *args: "whitelist")
    assert client.post(root(a) + "/preview", json=RULE).json()["protected"] == 1
    assert client.post(root(a) + "/rules", json=RULE).is_success
    pipeline.process_new_emails({"id": a}, [eid])
    assert client.get(root(a)).json()["rules"][0]["hits"] == 0


def test_cancelled_schedule_discards_inflight_report(pair, monkeypatch):
    a, _ = pair
    mail(a)
    assert client.put(root(a) + "/schedule", json=dict(CONFIG, morning="00:00")).is_success
    policy = client.get(root(a) + "/brief").json()["schedule"]

    def cancel(*args, **kwargs):
        assert client.delete(root(a) + "/schedule").is_success
        ref = json.loads(args[4])["items"][0]["ref"]
        return json.dumps([{"ref": ref, "action": "核对时间"}]), {}

    monkeypatch.setattr(tasks.llm, "chat", cancel)
    assert morning.generate(a, **CONFIG, policy_id=policy["id"]) == 0
    assert not client.get(root(a) + "/brief").json()["ai"]
