import base64
import binascii
import hashlib
import hmac
import io
import json
import logging
import os
import re
import time
import uuid
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

import bcrypt
from fastapi import Depends, Header, HTTPException, Request, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import Usuario

security_logger = logging.getLogger("cheraul.security")
if not security_logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(
        logging.Formatter("%(asctime)s [SECURITY] %(levelname)s %(message)s")
    )
    security_logger.addHandler(_handler)
security_logger.setLevel(logging.INFO)
security_logger.propagate = False

UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", "/app/uploads"))
MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_AUDIO_SIZE_BYTES = 3 * 1024 * 1024  # 3 MB
MAX_AUDIO_B64_CHARS = int(MAX_AUDIO_SIZE_BYTES * 4 / 3) + 256

ALLOWED_IMAGE_FORMATS = {
    "JPEG": ".jpg",
    "MPO": ".jpg",
    "PNG": ".png",
    "WEBP": ".webp",
}
BLOCKED_UPLOAD_MIMES = {
    "text/html",
    "application/xhtml+xml",
    "image/svg+xml",
    "application/javascript",
    "text/javascript",
    "application/x-php",
    "application/x-httpd-php",
}
ALLOWED_UPLOAD_EXTENSIONS = {".jpg", ".jpeg", ".jfif", ".png", ".webp", ".mpo"}
SAFE_UPLOAD_FILENAME_RE = re.compile(r"^[0-9a-f]{32}\.(?:jpg|png|webp)$")
SAFE_FOTO_URL_RE = re.compile(r"^/(?:api/)?uploads/([0-9a-f]{32}\.(?:jpg|png|webp))$")

_SENSITIVE_LOG_KEYS = {
    "pin",
    "pin_actual",
    "pin_nuevo",
    "pin_hash",
    "token",
    "authorization",
    "password",
    "secret",
    "openrouter_api_key",
    "api_key",
}

_PHONE_PATTERN = re.compile(
    r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]+)(?:15[\s.-]?)?\d{3,4}[\s.-]?\d{4}\b"
    r"|\+?\b\d{10,13}\b"
)
_DNI_DOTS_PATTERN = re.compile(r"\b\d{1,2}\.\d{3}\.\d{3}\b")
_DNI_PLAIN_PATTERN = re.compile(r"\b\d{7,8}\b")

_BCRYPT_PREFIXES = ("$2a$", "$2b$", "$2y$")
_HEX64_RE = re.compile(r"^[0-9a-fA-F]{64}$")
_AUTH_SECRET_WARNED = False


def log_security_event(event: str, level: str = "warning", **fields: Any) -> None:
    """Registra eventos de seguridad filtrando siempre secretos, PINs y tokens."""
    safe_parts: list[str] = [f"event={event}"]
    for key, val in fields.items():
        if key.lower() in _SENSITIVE_LOG_KEYS:
            continue
        cleaned_val = str(val).replace("\n", " ").replace("\r", " ")[:180]
        safe_parts.append(f"{key}={cleaned_val}")
    msg = " ".join(safe_parts)
    log_fn = getattr(security_logger, level, security_logger.warning)
    log_fn(msg)


def get_client_ip(request: Request | None) -> str:
    if request is None:
        return "unknown"
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        first_ip = forwarded.split(",")[0].strip()
        if first_ip:
            return first_ip[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


class LoginBruteForceProtector:
    """Bloqueo temporal en memoria tras 5 intentos fallidos de login por IP o IP+identificador."""

    def __init__(self, max_failures: int = 5, window_seconds: int = 300, lockout_seconds: int = 300):
        self.max_failures = max_failures
        self.window_seconds = window_seconds
        self.lockout_seconds = lockout_seconds
        self._failures: dict[str, deque[float]] = defaultdict(deque)
        self._locked_until: dict[str, float] = {}

    def _prune(self, key: str, now: float) -> None:
        q = self._failures[key]
        cutoff = now - self.window_seconds
        while q and q[0] < cutoff:
            q.popleft()
        if not q:
            self._failures.pop(key, None)

    def check_blocked(self, client_ip: str, identifier: str) -> None:
        now = time.monotonic()
        keys = [f"ip:{client_ip}", f"acct:{client_ip}:{identifier.lower()}"]
        for key in keys:
            until = self._locked_until.get(key, 0.0)
            if until > now:
                retry_after = max(1, int(until - now))
                log_security_event(
                    "login_rate_limited",
                    ip=client_ip,
                    identifier=identifier[:40],
                    retry_after=retry_after,
                )
                raise HTTPException(
                    status_code=429,
                    detail="Demasiados intentos fallidos. Esperá unos minutos antes de reintentar.",
                    headers={"Retry-After": str(retry_after)},
                )
            elif until:
                self._locked_until.pop(key, None)

    def record_failure(self, client_ip: str, identifier: str) -> None:
        now = time.monotonic()
        keys = [f"ip:{client_ip}", f"acct:{client_ip}:{identifier.lower()}"]
        for key in keys:
            self._prune(key, now)
            self._failures[key].append(now)
            if len(self._failures[key]) >= self.max_failures:
                self._locked_until[key] = now + self.lockout_seconds
                self._failures.pop(key, None)
                log_security_event(
                    "login_lockout_triggered",
                    ip=client_ip,
                    identifier=identifier[:40],
                    lockout_seconds=self.lockout_seconds,
                )

    def reset(self, client_ip: str, identifier: str) -> None:
        for key in (f"ip:{client_ip}", f"acct:{client_ip}:{identifier.lower()}"):
            self._failures.pop(key, None)
            self._locked_until.pop(key, None)


class SlidingWindowRateLimiter:
    """Rate limiter en memoria por ventana deslizante para proteger rutas costosas."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def enforce(self, bucket: str, actor_key: str, max_requests: int, window_seconds: int = 60) -> None:
        now = time.monotonic()
        key = f"{bucket}:{actor_key}"
        q = self._hits[key]
        cutoff = now - window_seconds
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= max_requests:
            retry_after = max(1, int(window_seconds - (now - q[0]))) if q else window_seconds
            log_security_event(
                "api_rate_limited",
                bucket=bucket,
                actor=actor_key[:64],
                retry_after=retry_after,
            )
            raise HTTPException(
                status_code=429,
                detail="Límite de solicitudes excedido. Intentá nuevamente en unos segundos.",
                headers={"Retry-After": str(retry_after)},
            )
        q.append(now)


login_rate_limiter = LoginBruteForceProtector(max_failures=5, window_seconds=300, lockout_seconds=300)
api_rate_limiter = SlidingWindowRateLimiter()


def _auth_secret() -> bytes:
    global _AUTH_SECRET_WARNED
    explicit = os.getenv("AUTH_SECRET", "").strip()
    if explicit:
        return hashlib.sha256(explicit.encode("utf-8")).digest()

    if not _AUTH_SECRET_WARNED:
        _AUTH_SECRET_WARNED = True
        log_security_event(
            "auth_secret_env_missing",
            level="warning",
            note="Definir AUTH_SECRET en infra/.env para firma criptográfica dedicada.",
        )
    # Derivación determinista de respaldo sin usar DEMO_PIN ni literales triviales
    material = "|".join(
        [
            os.getenv("DATABASE_URL", ""),
            os.getenv("POSTGRES_PASSWORD", ""),
            "cheraul-session-signing-key-v2",
        ]
    )
    return hashlib.sha256(material.encode("utf-8")).digest()


def _legacy_pbkdf2_hash(pin: str, legajo: str) -> str:
    salt = f"cheraul:{legajo.strip().upper()}".encode("utf-8")
    dk = hashlib.pbkdf2_hmac("sha256", pin.strip().encode("utf-8"), salt, 100_000)
    return dk.hex()


def is_bcrypt_hash(stored_hash: str | None) -> bool:
    return bool(stored_hash and stored_hash.startswith(_BCRYPT_PREFIXES))


def is_legacy_pbkdf2_hash(stored_hash: str | None) -> bool:
    return bool(stored_hash and _HEX64_RE.fullmatch(stored_hash.strip()))


def needs_pin_rehash(stored_hash: str | None) -> bool:
    return not is_bcrypt_hash(stored_hash)


def hash_pin(pin: str, legajo: str = "") -> str:
    """Hashea el PIN con bcrypt y sal aleatoria por usuario."""
    _ = legajo
    raw_pin = pin.strip().encode("utf-8")
    return bcrypt.hashpw(raw_pin, bcrypt.gensalt(rounds=12)).decode("ascii")


def verify_pin_hash(pin: str, legajo: str, stored_hash: str) -> bool:
    """Verifica bcrypt, con soporte retrocompatible para hashes PBKDF2 previos o PIN legacy."""
    if not stored_hash or not pin:
        return False
    clean_pin = pin.strip()
    if is_bcrypt_hash(stored_hash):
        try:
            return bcrypt.checkpw(clean_pin.encode("utf-8"), stored_hash.encode("utf-8"))
        except ValueError:
            return False
    if is_legacy_pbkdf2_hash(stored_hash):
        computed = _legacy_pbkdf2_hash(clean_pin, legajo)
        return hmac.compare_digest(computed, stored_hash)
    # Compatibilidad para migración de PINs legacy en texto plano
    return hmac.compare_digest(clean_pin, stored_hash.strip())


def create_auth_token(usuario_id: int, legajo: str, rol: str) -> str:
    now = int(time.time())
    payload = {
        "uid": usuario_id,
        "legajo": legajo,
        "rol": rol,
        "iat": now,
        "exp": now + settings.AUTH_TOKEN_TTL_SECONDS,
    }
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(_auth_secret(), raw, hashlib.sha256).hexdigest()
    return f"{raw.decode('ascii')}.{sig}"


def decode_auth_token(token: str, client_ip: str = "unknown") -> dict[str, Any]:
    parts = token.strip().split(".")
    if len(parts) != 2:
        log_security_event("auth_token_malformed", ip=client_ip)
        raise HTTPException(status_code=401, detail="Token de sesión inválido.")
    raw_b64, sig = parts
    expected_sig = hmac.new(_auth_secret(), raw_b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        log_security_event("auth_token_invalid_signature", ip=client_ip)
        raise HTTPException(status_code=401, detail="Firma de sesión inválida.")
    try:
        payload = json.loads(base64.urlsafe_b64decode(raw_b64.encode("ascii")).decode("utf-8"))
    except (ValueError, json.JSONDecodeError) as exc:
        log_security_event("auth_token_corrupt", ip=client_ip)
        raise HTTPException(status_code=401, detail="Token de sesión corrupto.") from exc
    if int(payload.get("exp", 0)) < int(time.time()):
        log_security_event("auth_token_expired", ip=client_ip, legajo=payload.get("legajo", "?"))
        raise HTTPException(status_code=401, detail="Sesión expirada. Iniciá sesión nuevamente.")
    return payload


async def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    x_user_legajo: str | None = Header(default=None),
    x_user_pin: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> Usuario:
    client_ip = get_client_ip(request)

    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        payload = decode_auth_token(token, client_ip=client_ip)
        usuario = await db.get(Usuario, int(payload["uid"]))
        if not usuario or usuario.legajo != payload.get("legajo"):
            log_security_event("auth_user_mismatch", ip=client_ip, path=request.url.path)
            raise HTTPException(status_code=401, detail="Usuario no válido o sesión reiniciada.")
        if not getattr(usuario, "activo", True):
            log_security_event("auth_user_inactive", ip=client_ip, legajo=usuario.legajo)
            raise HTTPException(status_code=401, detail="Tu cuenta se encuentra desactivada.")
        return usuario

    if x_user_legajo and x_user_pin:
        legajo_norm = x_user_legajo.strip().upper()
        login_rate_limiter.check_blocked(client_ip, legajo_norm)
        res = await db.execute(select(Usuario).where(Usuario.legajo == legajo_norm))
        usuario = res.scalar_one_or_none()
        if (
            usuario
            and getattr(usuario, "activo", True)
            and verify_pin_hash(x_user_pin, usuario.legajo, usuario.pin_hash)
        ):
            login_rate_limiter.reset(client_ip, legajo_norm)
            if needs_pin_rehash(usuario.pin_hash):
                usuario.pin_hash = hash_pin(x_user_pin, usuario.legajo)
                await db.commit()
            return usuario
        login_rate_limiter.record_failure(client_ip, legajo_norm)

    log_security_event("auth_unauthorized", ip=client_ip, path=request.url.path)
    raise HTTPException(status_code=401, detail="Autenticación requerida (DNI/Legajo + PIN).")


def require_gerencia(
    request: Request,
    user: Usuario = Depends(get_current_user),
) -> Usuario:
    if user.rol != "GERENCIA":
        log_security_event(
            "rbac_forbidden_gerencia",
            ip=get_client_ip(request),
            legajo=user.legajo,
            rol=user.rol,
            path=request.url.path,
        )
        raise HTTPException(
            status_code=403,
            detail="Acción restringida exclusivamente al rol GERENCIA.",
        )
    return user


def require_admin(
    request: Request,
    user: Usuario = Depends(get_current_user),
) -> Usuario:
    if user.rol != "ADMIN":
        log_security_event(
            "rbac_forbidden_admin",
            ip=get_client_ip(request),
            legajo=user.legajo,
            rol=user.rol,
            path=request.url.path,
        )
        raise HTTPException(
            status_code=403,
            detail="Acción restringida exclusivamente al rol ADMIN.",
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


def validate_foto_url(foto_url: str | None) -> str | None:
    if foto_url is None:
        return None
    cleaned = foto_url.strip()
    if not cleaned:
        return None
    match = SAFE_FOTO_URL_RE.fullmatch(cleaned)
    if not match:
        log_security_event("invalid_foto_url_rejected", foto_url=cleaned[:80])
        raise HTTPException(status_code=400, detail="Ruta de imagen adjunta inválida.")
    return f"/api/uploads/{match.group(1)}"


def validate_audio_base64(audio_b64: str | None) -> None:
    if not audio_b64:
        return
    raw = audio_b64.strip()
    if "," in raw and raw.startswith("data:"):
        raw = raw.split(",", 1)[1].strip()
    if len(raw) > MAX_AUDIO_B64_CHARS:
        raise HTTPException(status_code=413, detail="El archivo de audio supera el límite de 3 MB.")
    try:
        decoded = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise HTTPException(status_code=400, detail="Audio codificado inválido.") from exc
    if len(decoded) > MAX_AUDIO_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="El archivo de audio supera el límite de 3 MB.")


async def validate_and_save_image(file: UploadFile) -> str:
    declared_mime = (file.content_type or "").split(";")[0].strip().lower()
    if declared_mime in BLOCKED_UPLOAD_MIMES:
        log_security_event("upload_mime_rejected", mime=declared_mime)
        raise HTTPException(
            status_code=400,
            detail="Tipo de archivo no permitido. Solo se aceptan imágenes JPEG, PNG o WEBP.",
        )

    original_name = (file.filename or "").strip()
    if original_name:
        if ".." in original_name or "/" in original_name or "\\" in original_name:
            log_security_event("upload_path_traversal_attempt", filename=original_name[:80])
            raise HTTPException(status_code=400, detail="Nombre de archivo inválido.")
        orig_ext = Path(original_name).suffix.lower()
        if orig_ext and orig_ext not in ALLOWED_UPLOAD_EXTENSIONS:
            log_security_event("upload_extension_rejected", ext=orig_ext)
            raise HTTPException(
                status_code=400,
                detail="Extensión no permitida. Solo se aceptan .jpg, .png o .webp.",
            )

    try:
        data = await file.read(MAX_IMAGE_SIZE_BYTES + 1)
    except Exception as exc:
        security_logger.exception("Error leyendo bytes de imagen subida: %s", type(exc).__name__)
        raise HTTPException(status_code=400, detail="No se pudo leer el archivo de imagen.") from exc

    if not data:
        raise HTTPException(status_code=400, detail="El archivo de imagen está vacío.")
    if len(data) > MAX_IMAGE_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="La imagen supera el límite máximo de 5 MB.")

    # Detectar formato real desde los bytes (sin fallar por content_type vacío u octet-stream de celulares)
    try:
        with Image.open(io.BytesIO(data)) as img:
            img_format = (img.format or "").upper()
            img.verify()
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        log_security_event("upload_invalid_image_bytes", mime=declared_mime or "empty")
        raise HTTPException(
            status_code=400,
            detail="El archivo no es una imagen válida o está dañado (formatos permitidos: JPEG, PNG, WEBP).",
        ) from exc

    ext = ALLOWED_IMAGE_FORMATS.get(img_format)
    if not ext:
        log_security_event("upload_format_rejected", format=img_format or "unknown")
        raise HTTPException(
            status_code=400,
            detail="Formato de imagen no soportado. Solo se aceptan JPEG, PNG o WEBP.",
        )

    # Re-codificar limpiamente eliminando metadata EXIF corrupta y normalizando MPO/JPEG de celulares
    try:
        with Image.open(io.BytesIO(data)) as src:
            try:
                clean_img = ImageOps.exif_transpose(src)
            except Exception:
                clean_img = src.copy()

            out_buf = io.BytesIO()
            if img_format in {"JPEG", "MPO"}:
                if clean_img.mode not in ("RGB", "L"):
                    clean_img = clean_img.convert("RGB")
                clean_img.save(out_buf, format="JPEG", quality=88, optimize=True)
            elif img_format == "PNG":
                if clean_img.mode not in ("RGB", "RGBA", "L", "LA"):
                    clean_img = clean_img.convert("RGBA")
                clean_img.save(out_buf, format="PNG", optimize=True)
            else:
                if clean_img.mode not in ("RGB", "RGBA"):
                    clean_img = clean_img.convert("RGB")
                clean_img.save(out_buf, format="WEBP", quality=88)
            clean_bytes = out_buf.getvalue()
    except Exception as exc:
        security_logger.exception("Error saneando/re-codificando imagen (%s)", img_format)
        raise HTTPException(
            status_code=400,
            detail="No se pudo procesar la imagen. Probá con otra foto en formato JPG, PNG o WEBP.",
        ) from exc

    try:
        os.makedirs(UPLOAD_DIR, exist_ok=True)
        upload_root = UPLOAD_DIR.resolve()
        filename = f"{uuid.uuid4().hex}{ext}"
        destination = (upload_root / filename).resolve()
        if destination.parent != upload_root:
            log_security_event("upload_destination_escape_blocked")
            raise HTTPException(status_code=400, detail="Destino de archivo inválido.")
        destination.write_bytes(clean_bytes)
    except HTTPException:
        raise
    except OSError as exc:
        security_logger.exception("Error de escritura en UPLOAD_DIR (%s): %s", UPLOAD_DIR, exc)
        raise HTTPException(
            status_code=503,
            detail="No se pudo guardar la imagen en el servidor. Intentá nuevamente.",
        ) from exc

    return f"/api/uploads/{filename}"
