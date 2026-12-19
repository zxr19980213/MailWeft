"""Synthetic inboxes, local-only credentials and deterministic model responses."""
import json
import uuid

import pytest
from fastapi.testclient import TestClient

from app import security
from app.ai import experience, memory, tasks
from app.core import jobs
from app.db.database import get_conn, run_migrations
from app.main import app

client = TestClient(app, base_url="http://127.0.0.1")
run_migrations()
CONFIG = dict(endpoint="https://model.invalid/v1", model="fixture")
QUOTE = "请在2027年3月2日前确认参会时间"
TASK = dict(kind="task", title="会议", content="确认参会时间", quote=QUOTE, due="2027-03-02")


def seed():
    return get_conn().execute("INSERT INTO accounts(email,imap_server) VALUES (?, 'imap.test')",
                              (uuid.uuid4().hex + "@example.org",)).lastrowid


def mail(aid, days=1, category="work", folder="INBOX"):
    return get_conn().execute(
        """INSERT INTO emails(account_id,uid,subject,sender_email,body_text,date,category,folder)
           VALUES (?, ?, '邀请','Team@Example.org',?,datetime('now',?),?,?)""",
        (aid, uuid.uuid4().int >> 66, QUOTE + "a" * 2000, f"-{days} days", category, folder)).lastrowid


def root(aid):
    return f"/api/memory/{aid}"


def scan(aid, **kwargs):
    resp = client.post(root(aid) + "/scan", json={**CONFIG, **kwargs})
    assert resp.is_success, resp.text
    return jobs.get_job(resp.json()["id"])


@pytest.fixture
def model(monkeypatch):
    calls = []

    def fake(url, model, key, system, user, **kwargs):
        data = json.loads(user)
        calls.append(data)
        if isinstance(data, dict):
            return json.dumps([dict(id=data["memories"][0]["id"], text="确认时间"),
                               dict(id=-1, text="虚构引用")]), {}
        assert all(len(msg["body"]) == 1600 for msg in data)
        items = [TASK, dict(TASK, kind="preference"), dict(TASK, title="错误引用", quote="文中不存在")]
        return json.dumps([dict(id=m["id"], items=items) for m in data]), {}

    monkeypatch.setattr(tasks, "_ai_config", lambda *a: (CONFIG["endpoint"], CONFIG["model"], None))
    monkeypatch.setattr(tasks.llm, "chat", fake)
    monkeypatch.setattr(jobs._executor, "submit", lambda fn, *args: fn(*args))
    return calls


def test_dates_sent_evidence_and_dedup(model):
    a = seed()
    get_conn().execute("INSERT INTO folders(account_id,name,special_use) VALUES (?,'Sent','sent')", (a,))
    ids = [mail(a), mail(a, 40), mail(a, 190), mail(a, folder="Sent")]
    for category in ["spam", "promo", "verification"]:
        mail(a, category=category)
    mail(a, folder="Other")
    assert [client.get(root(a), params=dict(days=d)).json()["available"] for d in (30, 180, 0)] == [2, 3, 4]
    assert scan(a, days=0)["result"] == dict(scanned=4, added=2)
    assert scan(a)["result"]["scanned"] == 0 and len(model) == 1
    view = client.get(root(a)).json()
    assert view["counts"] == {"pending": 2} and view["processed"] == 4
    items = {row["kind"]: row for row in view["items"]}
    assert items["task"]["due"] == "2027-03-02"
    assert {s["id"] for s in items["task"]["sources"]} == set(ids)
    assert [s["id"] for s in items["preference"]["sources"]] == [ids[-1]]
    get_conn().execute("DELETE FROM emails WHERE id=?", (ids[-1],))
    assert client.get(root(a)).json()["total"] == 1


def test_review_recall_qa_edit_delete(model):
    a, b = seed(), seed()
    eid = mail(a)
    mail(b)
    scan(a)
    item = client.get(root(a)).json()["items"][0]
    path = "/items/" + str(item["id"])
    question = {**CONFIG, "question": "会议需要确认什么"}
    assert not memory.recall(a, "team@example.org")
    assert client.post(root(a) + "/ask", json=question).status_code == 400
    revision = dict(item, state="confirmed", title="春季会议")
    assert client.put(root(b) + path, json=revision).status_code == 404
    assert client.delete(root(b) + path).status_code == 404
    assert client.put(root(a) + path, json=revision).is_success
    assert "春季会议" in experience.prompt_history(a, "team@example.org", 0)
    assert not memory.recall(b, "team@example.org") and not memory.recall(a, "someone@example.org")
    assert client.get(root(a) + "?kind=task&state=confirmed&q=春季").json()["total"] == 1
    answers = client.post(root(a) + "/ask", json=question).json()["answers"]
    assert len(answers) == 1 and answers[0]["source"]["id"] == eid and "body" not in str(model[-1])
    assert client.put(root(a) + path, json=dict(revision, state="completed")).is_success
    assert not memory.recall(a, "team@example.org")
    assert client.delete(root(a) + path).is_success
    mail(a)
    assert scan(a)["result"]["added"] == 0
    assert client.get(root(a)).json()["total"] == 0
    assert get_conn().execute("SELECT title,content FROM mail_memory WHERE id=?", (item["id"],)).fetchone()["content"] == ""


def test_incremental_requires_consent_and_matching_model(model, monkeypatch):
    a, b = seed(), seed()
    memory.enqueue_new([mail(a)])
    route = root(a) + "/automatic"
    assert client.put(route, json=dict(CONFIG, enabled=True)).is_success
    eid = mail(a)
    memory.enqueue_new([eid, mail(b)])
    assert memory.eligible(a, 0, auto=True) == [eid] and not memory.eligible(b, 0, auto=True)
    with monkeypatch.context() as changed:
        changed.setattr(tasks, "_ai_config", lambda: ("https://other.invalid", "fixture", None))
        assert client.get(root(a)).json()["paused"]
        assert client.post(root(a) + "/scan", json=CONFIG).status_code == 409
        memory.schedule()
        assert not model
    memory.schedule()
    assert len(model) == 1 and [r["id"] for r in model[0]] == [eid]
    memory.enqueue_new([mail(a)])
    assert client.put(route, json={"enabled": False}).is_success
    memory.schedule()
    assert len(model) == 1 and not memory.eligible(a, 0, auto=True)
    get_conn().execute("UPDATE accounts SET ai_grants='{}' WHERE id=?", (a,))
    assert client.post(root(a) + "/scan", json=CONFIG).status_code == 403
    assert client.put(route, json=dict(CONFIG, enabled=True)).status_code == 403


def test_failure_and_stop_resume_without_replaying_saved_batches(model, monkeypatch):
    a = seed()
    for _ in range(8):
        mail(a)
    normal = tasks.llm.chat
    with monkeypatch.context() as patch:
        patch.setattr(tasks.llm, "chat", lambda *args, **kw: ("[]", {}) if model else normal(*args, **kw))
        assert scan(a)["status"] == "failed"
    assert len(memory.eligible(a, 30)) == 3

    def cancel(*args, **kw):
        assert client.post(root(a) + "/stop").is_success
        return normal(*args, **kw)
    with monkeypatch.context() as patch:
        patch.setattr(tasks.llm, "chat", cancel)
        assert scan(a)["result"]["stopped"]
    assert scan(a)["result"] == {"scanned": 3, "added": 0}


@pytest.mark.parametrize("bad_read", [False, True])
def test_verified_keychain_migration(monkeypatch, tmp_path, bad_read):
    path = tmp_path / "secrets.json"
    secret = uuid.uuid4().hex
    path.write_text(json.dumps({"first": secret}))
    storage = {}

    class FakeVault:
        def set_password(self, service, ident, value):
            storage[service, ident] = value

        def get_password(self, service, ident):
            return None if bad_read else storage[service, ident]

    monkeypatch.setattr(security, "_USE_KEYCHAIN", True)
    monkeypatch.setattr(security, "_backend", FakeVault)
    monkeypatch.setattr(security, "get_secrets_path", lambda: path)
    if bad_read:
        with pytest.raises(security.VaultError):
            security.set_secret("other", "fixture")
        assert json.loads(path.read_text()) == {"first": secret}
        assert not (tmp_path / "keychain.id").exists()
        return
    assert security.get_secret("first") == secret
    security.set_secret("second", "demo")
    security.set_secret("second", None)
    assert security.secret_keys() == ["first"]
    assert not path.exists() and secret not in (tmp_path / "keychain.id").read_text()


def test_saved_profile_survives_edit_and_does_not_leak(monkeypatch):
    endpoint = CONFIG["endpoint"]
    secret = uuid.uuid4().hex
    route = "/api/ai/profiles"
    result = client.post(route, json=dict(name="Synthetic", base_url=endpoint, model="first", api_key=secret))
    profile = result.json()["profile"]
    assert profile["has_api_key"] and secret not in result.text
    pid = profile["id"]
    dest = route + "/" + pid
    try:
        assert client.patch(dest, json={"model": "second"}).is_success
        listing = client.get(route)
        assert secret not in listing.text
        assert next(p for p in listing.json()["profiles"] if p["id"] == pid)["model"] == "second"
        assert client.patch(dest, json={"base_url": "https://changed.invalid"}).status_code == 400
        seen = []
        monkeypatch.setattr(tasks.llm, "test_connection", lambda url, model, key: seen.append(key) or {"ok": True})
        client.post("/api/ai/test", json=dict(base_url="https://changed.invalid", model="second", profile_id=pid))
        assert seen == [None]
        assert not client.patch(dest, json={"api_key": ""}).json()["profile"]["has_api_key"]
    finally:
        client.delete(dest)


def test_external_key_is_only_returned_on_issue_or_rotation():
    route = "/api/extkeys"
    new = client.post(route, json={"name": "one-time"}).json()["key"]
    url = route + "/" + str(new["id"])
    try:
        assert new["key"] and new["key"] not in client.get(route).text
        assert "key" not in client.patch(url, json={"name": "renamed"}).json()["key"]
        reset = client.patch(url, json={"reset": True}).json()["key"]
        assert reset["key"] != new["key"] and reset["key"] not in client.get(route).text
    finally:
        client.delete(url)
        client.delete(url)


def test_deleted_account_discards_inflight_memory(model, monkeypatch):
    a = seed()
    mail(a)
    normal = tasks.llm.chat

    def remove_while_waiting(*args, **kwargs):
        result = normal(*args, **kwargs)
        get_conn().execute("DELETE FROM accounts WHERE id=?", (a,))
        return result

    monkeypatch.setattr(tasks.llm, "chat", remove_while_waiting)
    assert scan(a)["result"]["stopped"]
    assert not get_conn().execute("SELECT 1 FROM mail_memory WHERE account_id=?", (a,)).fetchone()
