from __future__ import annotations


def test_extension_ping_preflight_allows_chrome_extension(client):
    origin = "chrome-extension://ihlpmplhcopaacdahakaajobkbmibfml"
    response = client.options(
        "/api/v1/sites/ping",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-churnce-key",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin