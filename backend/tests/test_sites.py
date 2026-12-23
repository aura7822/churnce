"""Connected sites, role assignment, one-time dashboard access, feeds, series and documentation feedback."""
V1 = "/api/v1"


def _site(client, api):
    admin = api.as_("administrator")
    client.post(f"{V1}/demo/simulate", json={"scenario": "checkout_failure", "sessions": 2}, headers=admin)
    sites = client.get(f"{V1}/sites", headers=admin).json()["sites"]
    return admin, sites


def test_simulated_traffic_registers_sites_and_series(client, api):
    admin, sites = _site(client, api)
    assert sites, "simulated journeys must register a connected site"
    series = client.get(f"{V1}/sites-series?minutes=15", headers=admin).json()
    assert len(series["buckets"]) == 60 and any(s["total"] > 0 for s in series["series"])
    ts = client.get(f"{V1}/timeseries?hours=24", headers=admin).json()
    assert sum(ts["events"]) > 0 and ts["event_types"]


def test_role_assignment_and_one_time_access(client, api):
    admin, sites = _site(client, api)
    s = sites[0]
    r = client.patch(f"{V1}/sites/{s['id']}", json={"role": "developer"}, headers=admin)
    assert r.status_code == 200 and r.json()["role"] == "developer"
    code = client.post(f"{V1}/sites/access", json={"site_host": s["host"]}, headers=admin).json()["code"]
    ok = client.post(f"{V1}/auth/site-access", json={"code": code})
    assert ok.status_code == 200 and ok.json()["user"]["role"] == "developer" and ok.json()["scope"]["site_host"] == s["host"]
    assert client.post(f"{V1}/auth/site-access", json={"code": code}).status_code == 401  # single use
    guest = {"Authorization": f"Bearer {ok.json()['token']}"}
    denied = client.get(f"{V1}/logs", headers=guest)  # a website-ID session never sees server logs: custom 403
    assert denied.status_code == 403 and denied.json()["code"] == "site_scope"
    assert client.get(f"{V1}/sites/{s['id']}/feed", headers=guest).status_code in (200, 403)
    assert client.patch(f"{V1}/sites/{s['id']}", json={"role": "administrator"}, headers=guest).status_code == 403
    client.patch(f"{V1}/sites/{s['id']}", json={"access_enabled": False}, headers=admin)
    assert client.get(f"{V1}/me", headers=guest).status_code == 401  # revoked at once


def test_only_admins_assign_roles_and_feed_is_scoped(client, api):
    admin, sites = _site(client, api)
    s = sites[0]
    assert client.patch(f"{V1}/sites/{s['id']}", json={"role": "data_analyst"}, headers=api.as_("developer")).status_code == 403
    feed = client.get(f"{V1}/sites/{s['id']}/feed", headers=api.as_("developer")).json()
    assert any(r["kind"] == "activity" for r in feed["rows"])
    assert client.get(f"{V1}/sites/{s['id']}/feed", headers=api.as_("website_owner")).status_code == 403


def test_doc_feedback_roundtrip(client, api):
    h = api.as_("data_analyst")
    assert client.post(f"{V1}/docs/feedback", json={"rating": 6}, headers=h).status_code == 422
    assert client.post(f"{V1}/docs/feedback", json={"rating": 4, "comment": "Clear"}, headers=h).status_code == 201
    out = client.get(f"{V1}/docs/feedback", headers=h).json()
    assert out["count"] >= 1 and out["distribution"]["4"] >= 1


def test_docs_update_requires_admin_and_publishes_to_active_roles(client, api):
    slug = "faq"
    content = '<div class="doc-body"><h3>Updated FAQ</h3><p>Published answer.</p></div>'
    analyst = api.as_("data_analyst")
    admin = api.as_("administrator")
    assert client.put(f"{V1}/docs/updates/{slug}", headers=analyst, json={"content": content}).status_code == 403
    assert client.get(f"{V1}/docs/updates", headers=analyst).status_code == 403

    initial = client.get(f"{V1}/docs/content", headers=analyst).json()["documents"]
    assert not any(row["slug"] == slug for row in initial)
    submitted = client.put(f"{V1}/docs/updates/{slug}", headers=admin, json={"content": content})
    assert submitted.status_code == 201, submitted.text
    revision = submitted.json()
    assert revision["status"] == "pending" and revision["version"] == 1
    assert not any(row["slug"] == slug for row in client.get(f"{V1}/docs/content", headers=analyst).json()["documents"])

    token = api.as_("website_owner")["Authorization"].split()[1]
    with client.websocket_connect(f"{V1}/stream") as ws:
        ws.send_json({"type": "auth", "token": token})
        assert ws.receive_json()["type"] == "hello"
        approved = client.post(f"{V1}/docs/updates/{revision['id']}/approve", headers=admin)
        assert approved.status_code == 200, approved.text
        notice = ws.receive_json()
        assert notice["type"] == "docs_published" and notice["slug"] == slug
        assert "content" not in notice

    published = client.get(f"{V1}/docs/content", headers=analyst).json()["documents"]
    doc = next(row for row in published if row["slug"] == slug)
    assert doc["content"] == content and doc["status"] == "published" and doc["approver"] == "Ada Admin"
    assert client.get(f"{V1}/docs/updates", headers=admin).json()["updates"] == []


def test_ai_doc_edit_is_admin_only_and_returns_unpublished_draft(client, api, monkeypatch):
    from app.llm import service

    monkeypatch.setattr(service, "hosted_enabled", lambda: True)
    monkeypatch.setattr(service, "_generate", lambda _system, _prompt: ('{"content":"<p>AI-edited copy</p>"}', "test model"))
    url = f"{V1}/docs/updates/guide/ai-edit"
    body = {"content": "<p>Current copy</p>"}
    assert client.post(url, headers=api.as_("website_owner"), json=body).status_code == 403
    result = client.post(url, headers=api.as_("administrator"), json=body)
    assert result.status_code == 200 and result.json()["content"] == "<p>AI-edited copy</p>"
    assert result.json()["provider"] == "test model"
    assert not any(row["slug"] == "guide" for row in client.get(f"{V1}/docs/content", headers=api.as_("data_analyst")).json()["documents"])
