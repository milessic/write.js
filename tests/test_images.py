import random
import string

import pytest
from fastapi.testclient import TestClient

import routers.images as images
from main import app

client = TestClient(app)

prefix = "/api/images"
password = "ValidPass123!"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 32


def login(test_client, username):
    test_client.post("/api/auth/register", json={"username": username, "password": password, "email": username + "@test.com"})
    token = test_client.post(
        "/api/auth/token",
        data={"username": username, "password": password},
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    ).json()["access_token"]
    test_client.headers["Authorization"] = f"Bearer {token}"


username = "".join(random.choice(string.ascii_lowercase) for _ in range(9))


def setup_module():
    login(client, username)


@pytest.fixture(autouse=True)
def images_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(images, "IMAGES_DIR", tmp_path)
    return tmp_path


def upload(data, name="photo.png", content_type="image/png", test_client=client):
    return test_client.post(prefix, files={"file": (name, data, content_type)})


def test_upload_requires_login():
    assert upload(PNG, test_client=TestClient(app)).status_code == 401


def test_uploaded_image_is_served_by_its_url_without_login(images_dir):
    resp = upload(PNG)
    assert resp.status_code == 200
    body = resp.json()
    assert body["content_type"] == "image/png" and body["size"] == len(PNG) and body["name"] == "photo.png"
    assert body["url"] == f"{prefix}/{body['image_id']}"
    assert (images_dir / body["image_id"][:2] / body["image_id"]).read_bytes() == PNG
    # read by anyone who has the url: the users a document is shared with, an export
    served = TestClient(app).get(body["url"])
    assert served.status_code == 200
    assert served.content == PNG
    assert served.headers["content-type"] == "image/png"
    assert "immutable" in served.headers["cache-control"]
    assert served.headers["x-content-type-options"] == "nosniff"


def test_type_comes_from_the_content_not_the_name():
    assert upload(JPEG, name="x.png", content_type="image/png").json()["content_type"] == "image/jpeg"
    assert upload(WEBP, name="x.bin", content_type="application/octet-stream").json()["content_type"] == "image/webp"
    assert upload(b"GIF89a" + b"\x00" * 10, name="x.gif").json()["content_type"] == "image/gif"
    # not images (an SVG can carry scripts)
    assert upload(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", name="x.svg", content_type="image/svg+xml").status_code == 415
    assert upload(b"<script>alert(1)</script>", name="x.png").status_code == 415
    assert upload(b"", name="x.png").status_code == 415


def test_too_big(monkeypatch):
    monkeypatch.setattr(images, "MAX_IMAGE_BYTES", len(PNG) - 1)
    assert upload(PNG).status_code == 413


def test_account_quota(monkeypatch):
    other = TestClient(app)
    login(other, username + "quota")
    monkeypatch.setattr(images, "MAX_USER_IMAGES_BYTES", len(PNG) * 2)
    assert upload(PNG, test_client=other).status_code == 200
    assert upload(PNG, test_client=other).status_code == 200
    assert upload(PNG, test_client=other).status_code == 413


def test_unknown_and_invalid_ids():
    assert client.get(f"{prefix}/{'0' * 32}").status_code == 404
    assert client.get(f"{prefix}/..%2F..%2Fmain.py").status_code == 404
    assert client.get(f"{prefix}/not-an-id").status_code == 404


def test_deleted_account_takes_its_images(images_dir):
    other = TestClient(app)
    name = username + "gone"
    login(other, name)
    url = upload(PNG, test_client=other).json()["url"]
    resp = other.post("/api/auth/delete", json={"username": name, "old_password": password, "are_you_sure": True})
    assert resp.status_code == 204, resp.text
    assert client.get(url).status_code == 404
    assert not any(p.is_file() for p in images_dir.rglob("*"))
