import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import FileResponse

from routers.notebooks import current_user_id
from utils.controller import controller as c

# Images in documents (static/images.js): a line of a text document (<img src="/api/images/{id}">) or a picture on a
# handwriting page ({t: "image", u: id}, static/handwriting.js). Uploading needs a logged in user; an image is read by
# its url, without logging in: its id is a random uuid, so only who has the document (its owner, the users it is
# shared with, an export of it) knows it. The file is on disk (IMAGES_DIR, .env), the user_images table says whose it
# is and what it is. An image stays when it is taken out of a document: an undo, another document or a copy may still
# show it.

router = APIRouter()

ROOT = Path(__file__).resolve().parents[1]
IMAGES_DIR = Path(c.config.get("IMAGES_DIR") or ROOT / "user_images")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_USER_IMAGES_BYTES = 500 * 1024 * 1024
MAX_NAME_LENGTH = 255
IMAGE_ID_PATTERN = re.compile(r"^[0-9a-f]{32}$")
# what an image is, from its first bytes (not what the browser says it is): no SVG, it can carry scripts
SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
)


def image_type(data: bytes) -> str | None:
    for signature, content_type in SIGNATURES:
        if data.startswith(signature):
            return content_type
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def image_path(image_id: str) -> Path:
    return IMAGES_DIR / image_id[:2] / image_id


def image_url(image_id: str) -> str:
    return f"/api/images/{image_id}"


def delete_user_images(user_id: int) -> None:
    r"the user's images, files and rows (the account is deleted)"
    for image_id in c.db.list_image_ids(user_id):
        image_path(image_id).unlink(missing_ok=True)
    c.db.delete_images_of_user(user_id)


@router.post("")
async def upload_image(file: UploadFile, user_id: int = Depends(current_user_id)):
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, f"an image can be up to {MAX_IMAGE_BYTES // (1024 * 1024)} MB")
    if not data or (content_type := image_type(data)) is None:
        raise HTTPException(415, "not an image: PNG, JPEG, GIF or WebP")
    if c.db.images_size(user_id) + len(data) > MAX_USER_IMAGES_BYTES:
        raise HTTPException(413, f"an account's images can take up to {MAX_USER_IMAGES_BYTES // (1024 * 1024)} MB")
    image_id = uuid.uuid4().hex
    path = image_path(image_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    name = (file.filename or "").replace("\n", " ").strip()[:MAX_NAME_LENGTH]
    c.db.save_image(image_id, user_id, content_type, len(data), name)
    return {"image_id": image_id, "url": image_url(image_id), "content_type": content_type, "size": len(data), "name": name}


@router.get("/{image_id}")
async def get_image(image_id: str):
    if not IMAGE_ID_PATTERN.match(image_id) or (image := c.db.get_image(image_id)) is None:
        raise HTTPException(404, "image not found")
    if not (path := image_path(image_id)).is_file():
        raise HTTPException(404, "image not found")
    # an image never changes: cached for good, offline too (static/sw.js)
    return FileResponse(path, media_type=image["content_type"], headers={
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
    })
