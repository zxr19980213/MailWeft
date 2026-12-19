"""离线测试。只用合成邮件，模型调用由测试替代。"""
import json
import uuid

from fastapi.testclient import TestClient

from app.ai import tasks, experience
from app.api.ext import ext_get_email
from app.core import pipeline
from app.db import database
from app.main import app

client = TestClient(app, base_url="http://127.0.0.1")
database.run_migrations()


def seed():
    conn = database.get_conn()
    address = uuid.uuid4().hex + "@example.org"
    account = conn.execute("INSERT INTO accounts(email,imap_server) VALUES (?, 'imap.test')",
                           (address,)).lastrowid
    ids = [conn.execute(
        """INSERT INTO emails(account_id,uid,subject,sender_email,body_text)
           VALUES (?, ?, '评审邀请','Team@Example.org','仅测试正文')""",
        (account, uid)).lastrowid for uid in range(1, 4)]
    return account, ids


def correct(mid, remember=True):
    return client.put(f"/api/emails/{mid}/correction", json={
        "category": "work", "intent": "方案评审", "needs_reply": True,
        "remember": remember, "note": "先问截止时间",
    })


def test_feedback_scope_and_removal():
    aid, (first, second, _) = seed()
    other, _ = seed()
    assert correct(first).status_code == 200
    database.close_thread_conn()
    history = experience.prompt_history(aid, "team@example.org", second)
    assert "先问截止时间" in history and "仅测试正文" not in history
    assert not experience.examples(other, "team@example.org", second)
    assert not experience.examples(aid, "else@example.org", second)
    assert not experience.examples(aid, "team@example.org", first)
    assert client.get(f"/api/emails/{second}").json()["examples"][0]["id"] == first
    assert "handling_note" not in ext_get_email(first) and "examples" not in ext_get_email(second)
    assert correct(first, False).status_code == 200
    assert not experience.examples(aid, "team@example.org", second)
    assert not client.get(f"/api/emails/{first}").json()["handling_note"]


def test_pipeline_draft_and_preferences(monkeypatch):
    aid, (first, second, third) = seed()
    conn = database.get_conn()
    assert correct(first).is_success
    mid = conn.execute("INSERT INTO agent_memory(content,evidence) VALUES ('明确截止日期','测试')").lastrowid
    assert "明确截止日期" not in experience.preferences()
    assert client.put(f"/api/ai/memory/{mid}/mail", json={"enabled": True}).is_success
    requests = []

    def mock_chat(url, model, key, system, user, **kwargs):
        requests.append((system, user))
        if len(requests) == 1:
            return json.dumps([dict(id=second, category="work", intent="方案评审", needs_reply=True),
                               dict(id=third, category="spam", intent="索款", needs_reply=True)]), {}
        return "请问评审截至哪一天？", {}

    monkeypatch.setattr(tasks, "_ai_config", lambda *a: ("mock", "test", None))
    monkeypatch.setattr(tasks.llm, "chat", mock_chat)
    pipeline.process_new_emails({"id": aid, "email": "tester@example.org"}, [second, third])
    assert len(requests) == 2
    for system, user in requests:
        assert "明确截止日期" in system and "先问截止时间" in user
    drafts = conn.execute("SELECT * FROM user_drafts WHERE account_id=?", (aid,)).fetchall()
    assert len(drafts) == 1 and drafts[0]["in_reply_to"] == second and drafts[0]["status"] == "pending_review"
    assert client.get(f"/api/emails/{second}").json()["intent"] == "方案评审"
    spam = client.get(f"/api/emails/{third}").json()
    assert not spam["needs_reply"] and not spam["archived_local"] and spam["folder"] == "INBOX"
    assert client.delete(f"/api/ai/memory/{mid}").is_success
    assert "明确截止日期" not in experience.preferences()


def test_filters_and_late_results():
    aid, (first, second, third) = seed()
    assert correct(first).is_success
    archived, _, _ = pipeline._apply_classification([
        dict(id=mid, category="promo", importance="low", needs_reply=False, reason="促销")
        for mid in (first, second)])
    assert not archived
    for view, expected in [("pending", {first}), ("remembered", {first}),
                           ("focus", {first, third}), ("promo", {second})]:
        resp = client.get("/api/emails", params={"account_id": aid, "category": view})
        assert {x["id"] for x in resp.json()["items"]} == expected
    bad = dict(category="spam", intent="评审", needs_reply=True)
    assert client.put(f"/api/emails/{first}/correction", json=bad).status_code == 400


def test_openai_compatible_http(monkeypatch):
    """用本地 HTTP 服务验证已安装 SDK、鉴权、模型发现与请求体。"""
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    seen = []

    class Handler(BaseHTTPRequestHandler):
        def send_json(self, data):
            seen.append((self.path, self.headers.get("Authorization")))
            payload = json.dumps(data).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            self.send_json({"object": "list", "data": [
                {"id": "chat-demo", "object": "model", "created": 0, "owned_by": "test"}]})

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert body["model"] == "chat-demo"
            assert "请分类" in body["messages"][-1]["content"]
            message = {"role": "assistant", "content": json.dumps([
                dict(id=123, category="work", intent="评审", needs_reply=True)])}
            self.send_json({"id": "mock", "model": "chat-demo", "created": 0, "object": "chat.completion",
                            "choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})

    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/v1"
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            result = client.post("/api/ai/models", json={"base_url": url, "api_key": "synthetic-test"})
            assert result.json()["models"] == ["chat-demo"]
            monkeypatch.setattr(tasks, "_ai_config", lambda *a: (url, "chat-demo", "synthetic-test"))
            rows = tasks.classify_batch([dict(id=123, subject="评审", sender="测试", body_head="请确认")])
            assert rows[0]["intent"] == "评审"
            assert seen == [(path, "Bearer synthetic-test") for path in ("/v1/models", "/v1/chat/completions")]
        finally:
            server.shutdown()
            worker.join()
