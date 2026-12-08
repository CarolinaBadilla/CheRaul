import hashlib
import hmac
import io
import os
import re
import uuid
from pathlib import Path

from fastapi import Header, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", "/app/uploads"))
MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB
ALLOWED_IMAGE_FORMATS = {
    "JPEG": ".jpg",
    "PNG": ".png",
    "WEBP": ".webp",
}

_PHONE_PATTERN = re.compile(
    r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]+)(?:15[\s.-]?)?\d{3,4}[\s.-]?\d{4}\b"
    r"|\+?\b\d{10,13}\b"
)
_DNI_DOTS_PATTERN = re.compile(r"\b\d{1,2}\.\d{3}\.\d{3}\b")
_DNI_PLAIN_PATTERN = re.compile(r"\b\d{7,8}\b")


def verify_pin(x_demo_pin: str = Header(...)) -> str:
    expected_pin = os.getenv("DEMO_PIN", "1234")
    if not hmac.compare_digest(x_demo_pin.strip(), expected_pin):
        raise HTTPException(status_code=401, detail="PIN de acceso inválido.")
    return x_demo_pin


def sanitize_pii(text: str) -> str:
    if not text:
        return text
    cleaned = _PHONE_PATTERN.sub("[DATO_PROTEGIDO]", text)
    cleaned = _DNI_DOTS_PATTERN.sub("[DATO_PROTEGIDO]", cleaned)
    cleaned = _DNI_PLAIN_PATTERN.sub("[DATO_PROTEGIDO]", cleaned)
    return cleaned


def compute_hash(payload: str) -> str:
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


async def validate_and_save_image(file: UploadFile) -> str:
    data = await file.read(MAX_IMAGE_SIZE_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="El archivo de imagen está vacío.")
    if len(data) > MAX_IMAGE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="La imagen supera el límite de 5 MB.")

    try:
        with Image.open(io.BytesIO(data)) as img:
            img_format = img.format
            img.verify()
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Archivo de imagen inválido o corrupto.") from exc

    ext = ALLOWED_IMAGE_FORMATS.get(img_format or "")
    if not ext:
        raise HTTPException(
            status_code=400,
            detail="Formato no permitido. Solo se aceptan JPEG, PNG o WEBP.",
        )

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{ext}"
    destination = UPLOAD_DIR / filename
    destination.write_bytes(data)

    return f"/uploads/{filename}"
