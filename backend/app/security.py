import base64
import hashlib
import hmac
import io
import json
import os
import re
import time
import uuid
from pathlib import Path
from typing import Any

from fastapi import Depends, Header, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import Usuario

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


def _auth_secret() -> bytes:
    secret = os.getenv("AUTH_SECRET") or os.getenv("DEMO_PIN") or "cheraul_vm_2026_secret"
    return secret.encode("utf-8")


def hash_pin(pin: str, legajo: str) -> str:
    salt = f"cheraul:{legajo.strip().upper()}".encode("utf-8")
    dk = hashlib.pbkdf2_hmac("sha256", pin.strip().encode("utf-8"), salt, 100_000)
    return dk.hex()


def verify_pin_hash(pin: str, legajo: str, stored_hash: str) -> bool:
    computed = hash_pin(pin, legajo)
    return hmac.compare_digest(computed, stored_hash)


def create_auth_token(usuario_id: int, legajo: str, rol: str) -> str:
    payload = {
        "uid": usuario_id,
        "legajo": legajo,
        "rol": rol,
        "exp": int(time.time()) + 60 * 60 * 24 * 7,
    }
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(_auth_secret(), raw, hashlib.sha256).hexdigest()
    return f"{raw.decode('ascii')}.{sig}"


def decode_auth_token(token: str) -> dict[str, Any]:
    parts = token.strip().split(".")
    if len(parts) != 2:
        raise HTTPException(status_code=401, detail="Token de sesión inválido.")
    raw_b64, sig = parts
    expected_sig = hmac.new(_auth_secret(), raw_b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(status_code=401, detail="Firma de sesión inválida.")
    try:
        payload = json.loads(base64.urlsafe_b64decode(raw_b64.encode("ascii")).decode("utf-8"))
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=401, detail="Token de sesión corrupto.") from exc
    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(status_code=401, detail="Sesión expirada. Iniciá sesión nuevamente.")
    return payload


async def get_current_user(
    authorization: str | None = Header(default=None),
    x_user_legajo: str | None = Header(default=None),
    x_user_pin: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> Usuario:
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        payload = decode_auth_token(token)
        usuario = await db.get(Usuario, int(payload["uid"]))
        if not usuario or usuario.legajo != payload.get("legajo"):
            raise HTTPException(status_code=401, detail="Usuario no válido o sesión reiniciada.")
        return usuario

    if x_user_legajo and x_user_pin:
        legajo_norm = x_user_legajo.strip().upper()
        res = await db.execute(select(Usuario).where(Usuario.legajo == legajo_norm))
        usuario = res.scalar_one_or_none()
        if usuario and verify_pin_hash(x_user_pin, usuario.legajo, usuario.pin_hash):
            return usuario

    raise HTTPException(status_code=401, detail="Autenticación requerida (Legajo + PIN).")


def require_gerencia(user: Usuario = Depends(get_current_user)) -> Usuario:
    if user.rol != "GERENCIA":
        raise HTTPException(
            status_code=403,
            detail="Acción restringida exclusivamente al rol GERENCIA.",
        )
    return user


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
