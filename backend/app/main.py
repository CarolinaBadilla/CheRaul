import asyncio
import io
import json
import logging
import os
import re
import unicodedata
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal
from xml.sax.saxutils import escape as xml_escape

import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai_service import (
    answer_management_query,
    apply_deterministic_rules,
    clean_plain_text,
    detect_normalization,
    extract_operational_event,
    get_embedding,
    limpiarTextoPlano,
    transcribe_audio,
)
from app.config import settings
from app.database import AsyncSessionLocal, get_db, init_db
from app.models import Alerta, AsignacionPozo, Equipo, Evento, Pozo, SOP, Turno, Usuario
from app.security import (
    SAFE_UPLOAD_FILENAME_RE,
    UPLOAD_DIR,
    api_rate_limiter,
    compute_hash,
    create_auth_token,
    get_client_ip,
    get_current_user,
    hash_pin,
    is_bcrypt_hash,
    is_legacy_pbkdf2_hash,
    log_security_event,
    login_rate_limiter,
    needs_pin_rehash,
    require_admin,
    require_gerencia,
    sanitize_pii,
    validate_and_save_image,
    validate_audio_base64,
    validate_foto_url,
    verify_pin_hash,
)

DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data"))
logger = logging.getLogger(__name__)
# Estado de borrador activo en memoria por (usuario_id, pozo_id) con contador estricto intentos_aclaracion
_DRAFT_EVENTS_STORE: dict[tuple[int, int], dict] = {}
NPT_USD_PER_MIN = 85
ART_TZ = timezone(timedelta(hours=-3))
HSE_WARNING_KEYWORDS = ("suspensión", "suspension", "viento", "58 km/h", "barro")
AXIS_DISPLAY_LABELS = {
    "HSE": "HSE",
    "LOGISTICA": "LOGÍSTICA",
    "ENERGIA": "ENERGÍA",
}
DEFAULT_USER_DNIS = {
    "LEG-104": "35111222",
    "LEG-108": "36222333",
    "LEG-312": "34333444",
    "LEG-901": "28999000",
    "ADM-001": "30111999",
    "MNT-205": "33444555",
}
EQUIPO_CATEGORIES = ("Izaje", "Bombeo", "Generación", "Valvulería", "Instrumentación")
EQUIPO_STATES = ("OPERATIVO", "EN_MANTENIMIENTO", "BLOQUEADO_LOTO")
EQUIPO_WRITE_ROLES = {"MANTENIMIENTO", "SUPERVISOR", "ADMIN"}
ADMIN_CREATABLE_ROLES = ("SUPERVISOR", "HSE", "MANTENIMIENTO", "GERENCIA")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _format_art_dt(dt: datetime | None = None) -> str:
    target = dt or _utcnow()
    if target.tzinfo is None:
        target = target.replace(tzinfo=timezone.utc)
    return target.astimezone(ART_TZ).strftime("%d/%m/%Y %H:%M")


def _format_art_time(dt: datetime | None) -> str:
    if not dt:
        return "-"
    target = dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    return target.astimezone(ART_TZ).strftime("%H:%M")


def _compute_global_risk(alertas: list[Alerta], eventos: list[Evento]) -> tuple[str, str]:
    active_alertas = [al for al in alertas if getattr(al, "activa", True)]
    ordered_alertas = sorted(active_alertas, key=lambda al: al.id or 0, reverse=True)

    for al in ordered_alertas:
        if al.severidad == "ROJA":
            eje_label = AXIS_DISPLAY_LABELS.get(al.eje, al.eje)
            return "ROJO", f"ROJO · ALERTA CRÍTICA EN {eje_label}"

    for al in ordered_alertas:
        if al.severidad == "AMARILLA":
            eje_label = AXIS_DISPLAY_LABELS.get(al.eje, al.eje)
            return "AMARILLO", f"AMARILLO · PRECAUCIÓN EN {eje_label}"

    for ev in eventos:
        if (ev.estado or "CERRADO").upper() != "ABIERTO":
            continue
        if ev.categoria == "HSE":
            combined = f"{ev.mensaje_original} {ev.resumen_tecnico}".lower()
            if any(keyword in combined for keyword in HSE_WARNING_KEYWORDS):
                return "AMARILLO", "AMARILLO · PRECAUCIÓN OPERATIVA HSE"

    return "VERDE", "VERDE · OPERACIÓN NORMAL"


_CLOSURE_THEME_GROUPS: dict[str, tuple[str, ...]] = {
    "viento": ("viento", "rafaga", "anemometro", "clima"),
    "grua": ("grua", "izaje", "indicador de carga", "celda de carga"),
    "loto": ("loto", "bloqueo", "candado", "aislamiento"),
    "bomba": ("bomba", "frac", "bombeo"),
    "presion": ("presion", "manifold", "valvula", "linea de alta"),
    "mezclador": ("mezclador", "blender", "quimico", "densimetro"),
    "arena": ("arena", "tolva", "caja de arena", "stock"),
    "camino": ("camino", "barro", "ripio", "huella", "camion", "transito"),
}

_EQUIPMENT_UNIT_RE = re.compile(
    r"\b(grua|bomba|linea|valvula|camion|tolva|set|mezclador|blender)"
    r"(?:\s+[a-z]{2,15}){0,2}\s*(?:n[°o]?|nro|#)?\s*(\d+)\b"
)

_CLOSURE_STOPWORDS = {
    "para", "como", "esta", "este", "esto", "esta", "pero", "todo", "toda", "todos",
    "evento", "alerta", "reporte", "operativo", "operativa", "pozo", "etapa", "turno",
    "normalizo", "normalizado", "normalizada", "resuelto", "resuelta", "cerrado",
    "cerrada", "reparado", "reparada", "levantado", "levantada", "confirmar", "habilitado",
    "habilitada", "nuevamente", "quedo", "volvio", "operar", "termino", "bajo", "calmo",
    "equipo", "equipos", "sector", "zona", "area", "empresa", "reglas", "operativas",
}


def _extract_themes(folded_text: str) -> set[str]:
    themes: set[str] = set()
    for theme, keywords in _CLOSURE_THEME_GROUPS.items():
        if any(kw in folded_text for kw in keywords):
            themes.add(theme)
    return themes


def _extract_equipment_units(folded_text: str) -> set[tuple[str, str]]:
    return set(_EQUIPMENT_UNIT_RE.findall(folded_text))


def _extract_sig_tokens(folded_text: str) -> set[str]:
    return {
        tok
        for tok in re.findall(r"[a-z0-9]{4,}", folded_text)
        if tok not in _CLOSURE_STOPWORDS
    }


def _matches_normalization_target(
    existing_axis: str,
    existing_text: str,
    new_axis: str,
    new_equipo: str,
    new_text: str,
) -> bool:
    ex_fold = _fold_text(existing_text)
    new_fold = _fold_text(f"{new_equipo} {new_text}")

    # Si ambos mencionan la misma familia de equipo con número explícito distinto (ej. Bomba 2 vs Bomba 4), no cerrar el otro
    ex_units = _extract_equipment_units(ex_fold)
    new_units = _extract_equipment_units(new_fold)
    if ex_units and new_units:
        same_family_units = [
            (fam, num) for fam, num in ex_units if any(nf == fam for nf, _ in new_units)
        ]
        if same_family_units:
            return bool(ex_units & new_units)

    ex_themes = _extract_themes(ex_fold)
    new_themes = _extract_themes(new_fold)

    if ex_themes and new_themes:
        if ex_themes & new_themes:
            return True
        # Temas distintos explícitos (ej. viento vs grúa): no cerrar el otro aunque compartan eje HSE
        return False

    # Coincidencia por tokens relevantes de equipo/tema
    eq_tokens = _extract_sig_tokens(_fold_text(new_equipo))
    ex_tokens = _extract_sig_tokens(ex_fold)
    if eq_tokens and (eq_tokens & ex_tokens):
        return True

    # Si no hay tema específico conflictivo, cerrar los abiertos del mismo eje
    return existing_axis == new_axis


async def _close_open_events_and_alerts_for_normalization(
    db: AsyncSession,
    turno_id: int,
    categoria: str,
    equipo: str,
    texto: str,
) -> tuple[int, int]:
    open_events_res = await db.execute(
        select(Evento).where(
            Evento.turno_id == turno_id,
            func.upper(Evento.estado) == "ABIERTO",
        )
    )
    active_alerts_res = await db.execute(
        select(Alerta).where(
            Alerta.turno_id == turno_id,
            Alerta.activa.is_(True),
        )
    )

    closed_events = 0
    for ev in open_events_res.scalars().all():
        ev_text = f"{ev.equipo or ''} {ev.mensaje_original} {ev.resumen_tecnico}"
        if _matches_normalization_target(
            existing_axis=(ev.categoria or "").upper(),
            existing_text=ev_text,
            new_axis=categoria,
            new_equipo=equipo,
            new_text=texto,
        ):
            ev.estado = "CERRADO"
            closed_events += 1

    resolved_alerts = 0
    for al in active_alerts_res.scalars().all():
        al_text = f"{al.titulo} {al.descripcion}"
        if _matches_normalization_target(
            existing_axis=(al.eje or "").upper(),
            existing_text=al_text,
            new_axis=categoria,
            new_equipo=equipo,
            new_text=texto,
        ):
            al.activa = False
            resolved_alerts += 1

    return closed_events, resolved_alerts


async def _ensure_default_seed() -> None:
    async with AsyncSessionLocal() as db:
        count = (await db.execute(select(func.count(Usuario.id)))).scalar_one()
        if count == 0:
            await _seed_demo_data(db)
            return

        # Backfill de DNI, migración automática de PINs legacy a bcrypt y semillas ADMIN/MANTENIMIENTO/Equipos
        users_res = await db.execute(select(Usuario))
        existing_users = list(users_res.scalars().all())
        users_by_legajo = {u.legajo.upper(): u for u in existing_users}
        updated = False
        for usr in existing_users:
            if not usr.dni and usr.legajo in DEFAULT_USER_DNIS:
                usr.dni = DEFAULT_USER_DNIS[usr.legajo]
                updated = True
            if usr.pin_hash and not is_bcrypt_hash(usr.pin_hash) and not is_legacy_pbkdf2_hash(usr.pin_hash):
                usr.pin_hash = hash_pin(usr.pin_hash, usr.legajo)
                updated = True
                log_security_event("legacy_plaintext_pin_migrated", level="info", legajo=usr.legajo)

        if "ADM-001" not in users_by_legajo:
            db.add(
                Usuario(
                    legajo="ADM-001",
                    dni="30111999",
                    nombre="Carlos Aguirre",
                    cargo="Administrador de Sistema",
                    rol="ADMIN",
                    pin_hash=hash_pin("0000", "ADM-001"),
                    activo=True,
                )
            )
            updated = True

        pozo_aguada_res = await db.execute(
            select(Pozo).where(Pozo.codigo == "PAD-AGUADA-PICHANA-04")
        )
        pozo_aguada = pozo_aguada_res.scalar_one_or_none()

        if "MNT-205" not in users_by_legajo:
            u_diego = Usuario(
                legajo="MNT-205",
                dni="33444555",
                nombre="Diego Morales",
                cargo="Técnico de Mantenimiento",
                rol="MANTENIMIENTO",
                pin_hash=hash_pin("4444", "MNT-205"),
                activo=True,
            )
            db.add(u_diego)
            await db.flush()
            if pozo_aguada:
                db.add(AsignacionPozo(usuario_id=u_diego.id, pozo_id=pozo_aguada.id, activa=True))
            updated = True

        eq_count = (await db.execute(select(func.count(Equipo.id)))).scalar_one()
        if eq_count == 0 and pozo_aguada:
            today = _utcnow().astimezone(ART_TZ).date()
            db.add_all(
                [
                    Equipo(
                        qr_token=uuid.uuid4().hex,
                        codigo_interno="EQ-GRU-002",
                        nombre="Grúa Auxiliar 2",
                        categoria="Izaje",
                        marca_modelo="Grove RT765E-2",
                        numero_serie="GRV-2023-8841",
                        fecha_compra=date(2023, 6, 15),
                        proximo_mantenimiento=today + timedelta(days=5),
                        estado="OPERATIVO",
                        pozo_id=pozo_aguada.id,
                        notas_tecnicas="Inspección de cable de acero y celda de carga verificada.",
                    ),
                    Equipo(
                        qr_token=uuid.uuid4().hex,
                        codigo_interno="EQ-BOM-004",
                        nombre="Bomba de Fractura 4",
                        categoria="Bombeo",
                        marca_modelo="SPM QWS 2500",
                        numero_serie="SPM-2024-4092",
                        fecha_compra=date(2024, 3, 10),
                        proximo_mantenimiento=today + timedelta(days=25),
                        estado="OPERATIVO",
                        pozo_id=pozo_aguada.id,
                        notas_tecnicas="Empaquetaduras y válvulas fluid-end renovadas en etapa 15.",
                    ),
                ]
            )
            updated = True

        if updated:
            await db.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    await init_db()
    await _ensure_default_seed()
    yield


_is_dev = not settings.is_production
app = FastAPI(
    title="Che, Raúl API",
    version="2.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _is_dev else None,
    redoc_url="/redoc" if _is_dev else None,
    openapi_url="/openapi.json" if _is_dev else None,
)

allowed_origins = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip() and origin.strip() != "*"
]
if not allowed_origins:
    allowed_origins = ["http://localhost:3000"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Demo-Pin", "X-User-Legajo", "X-User-Pin"],
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy",
        "camera=(self), microphone=(self), geolocation=()",
    )
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception(
        "Unhandled server exception on %s %s: %s",
        request.method,
        request.url.path,
        type(exc).__name__,
    )
    return JSONResponse(
        status_code=500,
        content={"detail": "Error interno del servidor."},
    )

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


class LoginRequest(BaseModel):
    identificador: str | None = Field(default=None, max_length=120)
    dni: str | None = Field(default=None, max_length=32)
    legajo: str | None = Field(default=None, max_length=32)
    nombre: str | None = Field(default=None, max_length=120)
    pin: str = Field(..., min_length=4, max_length=8)


def _fold_text(value: str) -> str:
    nfkd = unicodedata.normalize("NFKD", value or "")
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch)).strip().lower()


def _digits_only(value: str) -> str:
    return re.sub(r"\D+", "", value or "")


class ChatRequest(BaseModel):
    turno_id: int | None = None
    pozo_id: int | None = None
    operador: str | None = Field(default=None, max_length=120)
    rol: Literal["supervisor", "gerencia"] | None = None
    modo: Literal["reporte", "consulta", "RELEVO", "REPORTE", "CONSULTA"] | None = None
    texto: str = Field(default="", max_length=1000)
    audio_b64: str | None = None
    mime_type: str | None = Field(default=None, max_length=64)
    foto_url: str | None = Field(default=None, max_length=255)
    draft_event: dict | None = None


class ConfirmEventoRequest(BaseModel):
    pozo_id: int | None = None
    turno_id: int | None = None
    categoria: str = Field(default="ENERGIA", max_length=32)
    equipo: str = Field(default="Por confirmar", max_length=120)
    estado: Literal["ABIERTO", "CERRADO"] = "ABIERTO"
    es_cierre_o_normalizacion: bool = False
    npt_minutos: int = Field(default=0, ge=0, le=100000)
    resumen_tecnico: str = Field(..., min_length=3, max_length=2000)
    mensaje_original: str = Field(..., min_length=1, max_length=2000)
    foto_url: str | None = Field(default=None, max_length=255)
    alerta: dict | None = None


class TelemetryMockRequest(BaseModel):
    turno_id: int | None = None
    pozo_id: int | None = None
    sensor: str = Field(..., min_length=1, max_length=80)
    valor: float
    unidad: str = Field(..., min_length=1, max_length=32)


class CreatePozoRequest(BaseModel):
    codigo: str = Field(..., min_length=3, max_length=64)
    nombre: str = Field(..., min_length=3, max_length=160)
    set_activo: str = Field(..., min_length=2, max_length=64)
    etapa_actual: int = Field(default=1, ge=1, le=200)


class AssignUsersRequest(BaseModel):
    pozo_id: int
    usuario_id: int | None = None
    usuario_ids: list[int] | None = None


class UpdateProfileRequest(BaseModel):
    nombre: str | None = Field(default=None, min_length=2, max_length=120)
    cargo: str | None = Field(default=None, min_length=2, max_length=120)
    pin_actual: str | None = Field(default=None, min_length=4, max_length=8)
    pin_nuevo: str | None = Field(default=None, min_length=4, max_length=8)


class UpdatePozoRequest(BaseModel):
    codigo: str | None = Field(default=None, min_length=3, max_length=64)
    nombre: str | None = Field(default=None, min_length=3, max_length=160)
    set_activo: str | None = Field(default=None, min_length=2, max_length=64)
    etapa_actual: int | None = Field(default=None, ge=1, le=200)
    integrantes_ids: list[int] | None = None


class AdminCreateUserRequest(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=120)
    dni: str = Field(..., min_length=6, max_length=24)
    legajo: str = Field(..., min_length=2, max_length=32)
    cargo: str = Field(..., min_length=2, max_length=120)
    rol: Literal["SUPERVISOR", "HSE", "MANTENIMIENTO", "GERENCIA"]
    pin: str = Field(..., min_length=4, max_length=8)


class AdminUpdateUserRequest(BaseModel):
    nombre: str | None = Field(default=None, min_length=2, max_length=120)
    cargo: str | None = Field(default=None, min_length=2, max_length=120)
    rol: Literal["SUPERVISOR", "HSE", "MANTENIMIENTO", "GERENCIA", "ADMIN"] | None = None
    activo: bool | None = None
    pin_nuevo: str | None = Field(default=None, min_length=4, max_length=8)


class CreateEquipoRequest(BaseModel):
    codigo_interno: str = Field(..., min_length=2, max_length=64)
    nombre: str = Field(..., min_length=2, max_length=160)
    categoria: Literal["Izaje", "Bombeo", "Generación", "Valvulería", "Instrumentación"]
    marca_modelo: str | None = Field(default=None, max_length=160)
    numero_serie: str | None = Field(default=None, max_length=120)
    fecha_compra: date | None = None
    proximo_mantenimiento: date | None = None
    estado: Literal["OPERATIVO", "EN_MANTENIMIENTO", "BLOQUEADO_LOTO"] = "OPERATIVO"
    pozo_id: int | None = None
    notas_tecnicas: str | None = Field(default=None, max_length=2000)


class UpdateEquipoRequest(BaseModel):
    nombre: str | None = Field(default=None, min_length=2, max_length=160)
    categoria: Literal["Izaje", "Bombeo", "Generación", "Valvulería", "Instrumentación"] | None = None
    marca_modelo: str | None = Field(default=None, max_length=160)
    numero_serie: str | None = Field(default=None, max_length=120)
    fecha_compra: date | None = None
    proximo_mantenimiento: date | None = None
    estado: Literal["OPERATIVO", "EN_MANTENIMIENTO", "BLOQUEADO_LOTO"] | None = None
    pozo_id: int | None = None
    notas_tecnicas: str | None = Field(default=None, max_length=2000)


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)


def _prepare_tts_text(raw: str) -> str:
    cleaned = sanitize_pii(limpiarTextoPlano(raw or ""))
    # Eliminar hashes SHA-256 entre paréntesis o sueltos y cadenas hexadecimales largas
    cleaned = re.sub(
        r"\(\s*(?:SHA-?256\s*[:#-]?\s*)?#?[0-9a-fA-F]{8,64}\s*\)",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\bSHA-?256\s*[:#-]?\s*[0-9a-fA-F]{8,64}\b", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"#?[0-9a-fA-F]{16,64}\b", "", cleaned)
    # Limpiar símbolos markdown/técnicos manteniendo el texto completo sin truncamiento
    cleaned = re.sub(r"[*#_`~>]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _normalize_category(value: str) -> str:
    norm = (
        value.strip()
        .upper()
        .replace("Í", "I")
        .replace("Ó", "O")
        .replace("Á", "A")
        .replace("É", "E")
    )
    if norm in {"ENERGIA", "LOGISTICA", "HSE"}:
        return norm
    return "ENERGIA"


def _normalize_severity(value: str) -> str:
    norm = value.strip().upper()
    if norm in {"ROJA", "ALTA", "CRITICA", "CRÍTICA"}:
        return "ROJA"
    return "AMARILLA"


def _normalize_role(value: str) -> str:
    return "gerencia" if "gerencia" in value.strip().lower() else "supervisor"


def _serialize_usuario(usuario: Usuario) -> dict:
    return {
        "id": usuario.id,
        "legajo": usuario.legajo,
        "dni": usuario.dni,
        "nombre": usuario.nombre,
        "cargo": usuario.cargo,
        "rol": usuario.rol,
        "activo": bool(getattr(usuario, "activo", True)),
        "created_at": usuario.created_at.isoformat() if usuario.created_at else None,
    }


def _compute_maintenance_status(prox: date | None) -> tuple[str, int | None]:
    if not prox:
        return "SIN_FECHA", None
    today = _utcnow().astimezone(ART_TZ).date()
    days_left = (prox - today).days
    if days_left < 0:
        return "VENCIDO", days_left
    if days_left <= 7:
        return "PROXIMO", days_left
    return "OK", days_left


def _serialize_equipo(equipo: Equipo, pozo: Pozo | None = None) -> dict:
    mant_estado, dias_restantes = _compute_maintenance_status(equipo.proximo_mantenimiento)
    target_pozo = pozo if pozo is not None else getattr(equipo, "pozo", None)
    return {
        "id": equipo.id,
        "qr_token": equipo.qr_token,
        "codigo_interno": equipo.codigo_interno,
        "nombre": equipo.nombre,
        "categoria": equipo.categoria,
        "marca_modelo": equipo.marca_modelo,
        "numero_serie": equipo.numero_serie,
        "fecha_compra": equipo.fecha_compra.isoformat() if equipo.fecha_compra else None,
        "proximo_mantenimiento": (
            equipo.proximo_mantenimiento.isoformat() if equipo.proximo_mantenimiento else None
        ),
        "mantenimiento_alerta": mant_estado,
        "dias_para_mantenimiento": dias_restantes,
        "estado": equipo.estado,
        "pozo_id": equipo.pozo_id,
        "pozo_codigo": target_pozo.codigo if target_pozo else None,
        "pozo_nombre": target_pozo.nombre if target_pozo else None,
        "notas_tecnicas": clean_plain_text(equipo.notas_tecnicas or ""),
        "created_at": equipo.created_at.isoformat() if equipo.created_at else None,
    }


def _serialize_turno(turno: Turno) -> dict:
    return {
        "id": turno.id,
        "pozo_id": turno.pozo_id,
        "pozo": turno.pozo,
        "set_fractura": turno.set_fractura,
        "etapa_actual": turno.etapa_actual,
        "activo": turno.activo,
        "created_at": turno.created_at.isoformat() if turno.created_at else None,
    }


def _serialize_evento(evento: Evento) -> dict:
    return {
        "id": evento.id,
        "turno_id": evento.turno_id,
        "operador": evento.operador,
        "usuario_rol": evento.usuario_rol,
        "equipo": evento.equipo or "Por confirmar",
        "estado": evento.estado or "CERRADO",
        "mensaje_original": evento.mensaje_original,
        "resumen_tecnico": clean_plain_text(evento.resumen_tecnico),
        "categoria": evento.categoria,
        "npt_minutos": evento.npt_minutos,
        "foto_url": evento.foto_url,
        "hash_integridad": evento.hash_integridad,
        "created_at": evento.created_at.isoformat() if evento.created_at else None,
    }


def _serialize_alerta(alerta: Alerta) -> dict:
    return {
        "id": alerta.id,
        "turno_id": alerta.turno_id,
        "eje": alerta.eje,
        "severidad": alerta.severidad,
        "titulo": alerta.titulo,
        "descripcion": alerta.descripcion,
        "activa": bool(getattr(alerta, "activa", True)),
        "created_at": alerta.created_at.isoformat() if alerta.created_at else None,
    }


def _serialize_pozo_access(
    pozo: Pozo,
    turno_id: int | None,
    user: Usuario,
    asignacion_activa: bool,
) -> dict:
    solo_lectura = (
        pozo.estado == "CERRADO"
        or user.rol in {"GERENCIA", "ADMIN"}
        or (user.rol in {"SUPERVISOR", "HSE", "MANTENIMIENTO"} and not asignacion_activa)
    )
    return {
        "id": pozo.id,
        "turno_id": turno_id or pozo.id,
        "codigo": pozo.codigo,
        "nombre": pozo.nombre,
        "set_activo": pozo.set_activo,
        "etapa_actual": pozo.etapa_actual,
        "estado": pozo.estado,
        "fecha_cierre": pozo.fecha_cierre.isoformat() if pozo.fecha_cierre else None,
        "solo_lectura": solo_lectura,
        "asignacion_activa": asignacion_activa,
    }


async def _get_pozos_for_user(db: AsyncSession, user: Usuario) -> tuple[dict | None, list[dict]]:
    turnos_res = await db.execute(select(Turno).order_by(Turno.id.desc()))
    turno_by_pozo: dict[int, int] = {}
    for t in turnos_res.scalars().all():
        if t.pozo_id and t.pozo_id not in turno_by_pozo:
            turno_by_pozo[t.pozo_id] = t.id

    pozos_list: list[dict] = []

    if user.rol in {"GERENCIA", "ADMIN"}:
        pozos_res = await db.execute(select(Pozo).order_by(Pozo.id.asc()))
        all_pozos = list(pozos_res.scalars().all())
        all_pozos.sort(key=lambda p: (0 if p.estado == "ACTIVO" else 1, p.id))
        for p in all_pozos:
            pozos_list.append(
                _serialize_pozo_access(p, turno_by_pozo.get(p.id), user, asignacion_activa=True)
            )
    else:
        asig_res = await db.execute(
            select(AsignacionPozo, Pozo)
            .join(Pozo, AsignacionPozo.pozo_id == Pozo.id)
            .where(AsignacionPozo.usuario_id == user.id)
        )
        rows = list(asig_res.all())
        rows.sort(
            key=lambda pair: (
                0 if (pair[1].estado == "ACTIVO" and pair[0].activa) else 1,
                0 if pair[1].estado == "ACTIVO" else 1,
                pair[1].id,
            )
        )
        for asig, pozo in rows:
            pozos_list.append(
                _serialize_pozo_access(
                    pozo,
                    turno_by_pozo.get(pozo.id),
                    user,
                    asignacion_activa=bool(asig.activa and pozo.estado == "ACTIVO"),
                )
            )

    default_pozo = next(
        (p for p in pozos_list if p["estado"] == "ACTIVO" and p["asignacion_activa"]),
        None,
    ) or next((p for p in pozos_list if p["estado"] == "ACTIVO"), None) or (
        pozos_list[0] if pozos_list else None
    )

    return default_pozo, pozos_list


async def _resolve_pozo_and_turno(
    db: AsyncSession,
    pozo_id: int | None = None,
    turno_id: int | None = None,
) -> tuple[Pozo, Turno]:
    pozo: Pozo | None = None
    turno: Turno | None = None

    if pozo_id is not None:
        pozo = await db.get(Pozo, pozo_id)
        if pozo:
            res = await db.execute(
                select(Turno).where(Turno.pozo_id == pozo.id).order_by(Turno.id.desc()).limit(1)
            )
            turno = res.scalar_one_or_none()

    if turno is None and turno_id is not None:
        turno = await db.get(Turno, turno_id)
        if turno and turno.pozo_id:
            pozo = await db.get(Pozo, turno.pozo_id)
        elif pozo is None:
            # Fallback: si pasaron un pozo_id en el path /dashboard/{id}
            pozo = await db.get(Pozo, turno_id)
            if pozo:
                res = await db.execute(
                    select(Turno).where(Turno.pozo_id == pozo.id).order_by(Turno.id.desc()).limit(1)
                )
                turno = res.scalar_one_or_none()

    if not pozo or not turno:
        raise HTTPException(status_code=404, detail="Pozo o turno no encontrado.")

    return pozo, turno


async def _check_well_access(
    db: AsyncSession,
    user: Usuario,
    pozo: Pozo,
    require_write: bool = False,
) -> bool:
    """Valida lectura/escritura sobre el pozo. Devuelve asignacion_activa."""
    if pozo.estado == "CERRADO" and require_write:
        log_security_event(
            "well_write_blocked_closed",
            legajo=user.legajo,
            rol=user.rol,
            pozo=pozo.codigo,
        )
        raise HTTPException(
            status_code=403,
            detail="Pozo cerrado: solo se permiten consultas históricas y exportación de PDF.",
        )

    if user.rol in {"GERENCIA", "ADMIN"}:
        if require_write:
            log_security_event(
                "well_write_blocked_admin_or_gerencia",
                legajo=user.legajo,
                rol=user.rol,
                pozo=pozo.codigo,
            )
            raise HTTPException(
                status_code=403,
                detail=f"El rol {user.rol} no puede cargar novedades operativas de campo sobre el pozo.",
            )
        return pozo.estado == "ACTIVO"

    res = await db.execute(
        select(AsignacionPozo).where(
            AsignacionPozo.usuario_id == user.id,
            AsignacionPozo.pozo_id == pozo.id,
        )
    )
    asig = res.scalar_one_or_none()
    if not asig:
        log_security_event(
            "idor_well_access_denied",
            legajo=user.legajo,
            rol=user.rol,
            pozo_id=pozo.id,
        )
        raise HTTPException(
            status_code=403,
            detail=f"No tenés acceso asignado al pozo {pozo.codigo}.",
        )

    if require_write and not asig.activa:
        log_security_event(
            "well_write_blocked_historical",
            legajo=user.legajo,
            rol=user.rol,
            pozo=pozo.codigo,
        )
        raise HTTPException(
            status_code=403,
            detail=f"Tu asignación en {pozo.codigo} es histórica (solo lectura).",
        )

    return bool(asig.activa and pozo.estado == "ACTIVO")


async def _get_well_crew(db: AsyncSession, pozo_id: int) -> list[dict]:
    res = await db.execute(
        select(Usuario)
        .join(AsignacionPozo, AsignacionPozo.usuario_id == Usuario.id)
        .where(AsignacionPozo.pozo_id == pozo_id, AsignacionPozo.activa.is_(True))
        .order_by(Usuario.rol.desc(), Usuario.nombre.asc())
    )
    return [_serialize_usuario(u) for u in res.scalars().all()]


async def _build_rag_context(db: AsyncSession, pozo: Pozo, turno: Turno, query_text: str) -> str:
    # Siempre incluir los últimos 15 eventos confirmados del pozo en orden cronológico
    recent_res = await db.execute(
        select(Evento)
        .where(Evento.turno_id == turno.id)
        .order_by(Evento.created_at.desc(), Evento.id.desc())
        .limit(15)
    )
    recent_eventos = list(reversed(list(recent_res.scalars().all())))
    seen_ids = {ev.id for ev in recent_eventos}

    semantic_eventos: list[Evento] = []
    if query_text.strip():
        query_emb = await get_embedding(query_text)
        sops_res = await db.execute(
            select(SOP)
            .where(SOP.embedding.is_not(None))
            .order_by(SOP.embedding.cosine_distance(query_emb))
            .limit(4)
        )
        sem_res = await db.execute(
            select(Evento)
            .where(Evento.turno_id == turno.id, Evento.embedding.is_not(None))
            .order_by(Evento.embedding.cosine_distance(query_emb))
            .limit(5)
        )
        for ev in sem_res.scalars().all():
            if ev.id not in seen_ids:
                semantic_eventos.append(ev)
                seen_ids.add(ev.id)
    else:
        sops_res = await db.execute(select(SOP).limit(4))

    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id, Alerta.activa.is_(True))
        .order_by(Alerta.created_at.desc(), Alerta.id.desc())
        .limit(10)
    )

    sops = list(sops_res.scalars().all())
    eventos = sorted(
        recent_eventos + semantic_eventos,
        key=lambda e: (e.created_at or _utcnow(), e.id),
    )
    alertas = list(alertas_res.scalars().all())

    lines = [
        f"POZO: {pozo.codigo} ({pozo.nombre}) | Estado: {pozo.estado} | Set: {pozo.set_activo} | Etapa actual: {pozo.etapa_actual}",
        "",
        "REGLAS OPERATIVAS DE LA EMPRESA:",
    ]
    for sop in sops:
        lines.append(f"- [{sop.categoria}] {sop.titulo}: {clean_plain_text(sop.contenido)}")

    lines.append("\nBITÁCORA CRONOLÓGICA DEL POZO (ÚLTIMOS EVENTOS CONFIRMADOS):")
    if eventos:
        for ev in eventos:
            ts = _format_art_dt(ev.created_at)
            eq = ev.equipo or "Por confirmar"
            st = ev.estado or "CERRADO"
            lines.append(
                f"- ({ts}) [{ev.categoria} | Estado: {st} | Equipo: {eq}] {ev.operador} "
                f"(NPT Tiempo No Productivo: {ev.npt_minutos} min): {clean_plain_text(ev.resumen_tecnico)}"
            )
    else:
        lines.append("- Sin eventos confirmados registrados.")

    lines.append("\nALERTAS ACTIVAS DEL POZO:")
    if alertas:
        for al in alertas:
            lines.append(
                f"- [{al.eje} / {al.severidad}] {clean_plain_text(al.titulo)}: {clean_plain_text(al.descripcion)}"
            )
    else:
        lines.append("- Sin alertas activas.")

    return "\n".join(lines)


async def _seed_demo_data(db: AsyncSession) -> dict:
    sops_path = DATA_DIR / "sops_vaca_muerta.json"

    if not sops_path.exists():
        logger.error("Archivo de reglas operativas faltante en %s", DATA_DIR)
        raise HTTPException(
            status_code=500,
            detail="No se pudieron cargar las reglas operativas del sistema.",
        )

    sops_data = json.loads(sops_path.read_text(encoding="utf-8"))

    await db.execute(
        text(
            "TRUNCATE TABLE equipos, asignaciones_pozo, alertas, eventos, turnos, pozos, usuarios, sops "
            "RESTART IDENTITY CASCADE;"
        )
    )

    now = _utcnow()

    # 1. Pozos (3)
    pozo_aguada = Pozo(
        codigo="PAD-AGUADA-PICHANA-04",
        nombre="Aguada Pichana Oeste — Pad 04",
        set_activo="SET-04",
        etapa_actual=16,
        estado="ACTIVO",
        fecha_cierre=None,
    )
    pozo_loma = Pozo(
        codigo="PAD-LOMA-CAMPANA-12",
        nombre="Loma Campana — Pad 12",
        set_activo="SET-02",
        etapa_actual=24,
        estado="CERRADO",
        fecha_cierre=now - timedelta(days=4),
    )
    pozo_bajada = Pozo(
        codigo="PAD-BAJADA-DEL-PALO-07",
        nombre="Bajada del Palo Este — Pad 07",
        set_activo="SET-01",
        etapa_actual=8,
        estado="ACTIVO",
        fecha_cierre=None,
    )
    db.add_all([pozo_aguada, pozo_loma, pozo_bajada])
    await db.flush()

    # Turnos asociados (1 por pozo)
    turno_aguada = Turno(
        pozo_id=pozo_aguada.id,
        pozo=pozo_aguada.codigo,
        set_fractura=pozo_aguada.set_activo,
        etapa_actual=pozo_aguada.etapa_actual,
        activo=True,
    )
    turno_loma = Turno(
        pozo_id=pozo_loma.id,
        pozo=pozo_loma.codigo,
        set_fractura=pozo_loma.set_activo,
        etapa_actual=pozo_loma.etapa_actual,
        activo=False,
    )
    turno_bajada = Turno(
        pozo_id=pozo_bajada.id,
        pozo=pozo_bajada.codigo,
        set_fractura=pozo_bajada.set_activo,
        etapa_actual=pozo_bajada.etapa_actual,
        activo=True,
    )
    db.add_all([turno_aguada, turno_loma, turno_bajada])
    await db.flush()

    # 2. Usuarios (6) con DNI y Legajo (todos hasheados con bcrypt)
    u_martin = Usuario(
        legajo="LEG-104",
        dni="35111222",
        nombre="Martín Pereyra",
        cargo="Supervisor Campo (Turno Saliente)",
        rol="SUPERVISOR",
        pin_hash=hash_pin("1111", "LEG-104"),
        activo=True,
    )
    u_facundo = Usuario(
        legajo="LEG-108",
        dni="36222333",
        nombre="Facundo Ríos",
        cargo="Supervisor Campo (Turno Relevo)",
        rol="SUPERVISOR",
        pin_hash=hash_pin("2222", "LEG-108"),
        activo=True,
    )
    u_luciana = Usuario(
        legajo="LEG-312",
        dni="34333444",
        nombre="Luciana Benítez",
        cargo="Especialista HSE",
        rol="HSE",
        pin_hash=hash_pin("3333", "LEG-312"),
        activo=True,
    )
    u_diego = Usuario(
        legajo="MNT-205",
        dni="33444555",
        nombre="Diego Morales",
        cargo="Técnico de Mantenimiento",
        rol="MANTENIMIENTO",
        pin_hash=hash_pin("4444", "MNT-205"),
        activo=True,
    )
    u_laura = Usuario(
        legajo="LEG-901",
        dni="28999000",
        nombre="Ing. Laura Méndez",
        cargo="Gerencia / Company Man",
        rol="GERENCIA",
        pin_hash=hash_pin("9999", "LEG-901"),
        activo=True,
    )
    u_carlos = Usuario(
        legajo="ADM-001",
        dni="30111999",
        nombre="Carlos Aguirre",
        cargo="Administrador de Sistema",
        rol="ADMIN",
        pin_hash=hash_pin("0000", "ADM-001"),
        activo=True,
    )
    db.add_all([u_martin, u_facundo, u_luciana, u_diego, u_laura, u_carlos])
    await db.flush()

    # 3. Asignaciones según reglas de negocio
    db.add_all(
        [
            # Martín: activo en Aguada Pichana 04 + historial cerrado en Loma Campana 12
            AsignacionPozo(usuario_id=u_martin.id, pozo_id=pozo_aguada.id, activa=True),
            AsignacionPozo(usuario_id=u_martin.id, pozo_id=pozo_loma.id, activa=False),
            # Facundo: comparte Aguada Pichana 04 activo + historial cerrado en Loma Campana 12
            AsignacionPozo(usuario_id=u_facundo.id, pozo_id=pozo_aguada.id, activa=True),
            AsignacionPozo(usuario_id=u_facundo.id, pozo_id=pozo_loma.id, activa=False),
            # Luciana (HSE): asignada simultáneamente a ambos pozos activos
            AsignacionPozo(usuario_id=u_luciana.id, pozo_id=pozo_aguada.id, activa=True),
            AsignacionPozo(usuario_id=u_luciana.id, pozo_id=pozo_bajada.id, activa=True),
            # Diego (MANTENIMIENTO): asignado a Aguada Pichana 04 activo
            AsignacionPozo(usuario_id=u_diego.id, pozo_id=pozo_aguada.id, activa=True),
        ]
    )

    # Inventario base de equipos (en estado OPERATIVO, sin alertas ni eventos precargados)
    today = now.astimezone(ART_TZ).date()
    db.add_all(
        [
            Equipo(
                qr_token=uuid.uuid4().hex,
                codigo_interno="EQ-GRU-002",
                nombre="Grúa Auxiliar 2",
                categoria="Izaje",
                marca_modelo="Grove RT765E-2",
                numero_serie="GRV-2023-8841",
                fecha_compra=date(2023, 6, 15),
                proximo_mantenimiento=today + timedelta(days=5),
                estado="OPERATIVO",
                pozo_id=pozo_aguada.id,
                notas_tecnicas="Inspección de cable de acero y celda de carga verificada.",
            ),
            Equipo(
                qr_token=uuid.uuid4().hex,
                codigo_interno="EQ-BOM-004",
                nombre="Bomba de Fractura 4",
                categoria="Bombeo",
                marca_modelo="SPM QWS 2500",
                numero_serie="SPM-2024-4092",
                fecha_compra=date(2024, 3, 10),
                proximo_mantenimiento=today + timedelta(days=25),
                estado="OPERATIVO",
                pozo_id=pozo_aguada.id,
                notas_tecnicas="Empaquetaduras y válvulas fluid-end renovadas en etapa 15.",
            ),
        ]
    )

    # 4. SOPs
    sop_embeddings = await asyncio.gather(
        *[get_embedding(f"{s['titulo']} {s['contenido']}") for s in sops_data]
    )
    for sop_item, emb in zip(sops_data, sop_embeddings):
        db.add(
            SOP(
                titulo=sop_item["titulo"],
                categoria=_normalize_category(sop_item["categoria"]),
                contenido=sop_item["contenido"],
                embedding=emb,
            )
        )

    # 5. Pozos limpios sin eventos ni alertas precargadas (0 eventos, 0 alertas, NPT = 0, VERDE · Normal)
    await db.commit()

    return {
        "status": "ok",
        "turno_id": turno_aguada.id,
        "pozo_id": pozo_aguada.id,
        "pozos_cargados": 3,
        "usuarios_cargados": 6,
        "sops_cargados": len(sops_data),
        "eventos_cargados": 0,
        "alertas_cargadas": 0,
    }


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/api/auth/operators")
async def auth_operators(
    _user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    res = await db.execute(select(Usuario.nombre).order_by(Usuario.id.asc()))
    return {"operadores": [row[0] for row in res.all()]}


@app.post("/api/auth/login")
async def auth_login(
    payload: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict:
    client_ip = get_client_ip(request)
    raw_id = (payload.identificador or payload.dni or payload.legajo or payload.nombre or "").strip()
    if len(raw_id) < 2:
        raise HTTPException(status_code=400, detail="Ingresá tu DNI o Legajo.")

    q_fold = _fold_text(raw_id)
    q_digits = _digits_only(raw_id)
    login_rate_limiter.check_blocked(client_ip, q_fold)

    res = await db.execute(select(Usuario).order_by(Usuario.id.asc()))
    all_users = list(res.scalars().all())

    exact_matches: list[Usuario] = []
    partial_matches: list[Usuario] = []
    for u in all_users:
        dni_digits = _digits_only(u.dni or "")
        legajo_fold = _fold_text(u.legajo)
        name_fold = _fold_text(u.nombre)
        if (q_digits and dni_digits and q_digits == dni_digits) or q_fold == legajo_fold or q_fold == name_fold:
            exact_matches.append(u)
        elif q_fold in name_fold:
            partial_matches.append(u)

    candidates = exact_matches + partial_matches
    matched_user = next(
        (u for u in candidates if verify_pin_hash(payload.pin, u.legajo, u.pin_hash)),
        None,
    )
    if not matched_user:
        login_rate_limiter.record_failure(client_ip, q_fold)
        log_security_event("login_failed", ip=client_ip, identifier=q_fold[:40])
        raise HTTPException(status_code=401, detail="DNI, Legajo o PIN incorrecto.")

    if not getattr(matched_user, "activo", True):
        log_security_event("login_inactive_user", ip=client_ip, legajo=matched_user.legajo)
        raise HTTPException(
            status_code=403,
            detail="Tu cuenta se encuentra desactivada. Contactá al Administrador.",
        )

    login_rate_limiter.reset(client_ip, q_fold)
    # Migración transparente a bcrypt para hashes PBKDF2 o legacy existentes
    if needs_pin_rehash(matched_user.pin_hash):
        matched_user.pin_hash = hash_pin(payload.pin, matched_user.legajo)
        await db.commit()
        log_security_event("pin_migrated_to_bcrypt", level="info", legajo=matched_user.legajo)

    pozo_default, pozos_disponibles = await _get_pozos_for_user(db, matched_user)
    token = create_auth_token(matched_user.id, matched_user.legajo, matched_user.rol)

    return {
        "token": token,
        "usuario": _serialize_usuario(matched_user),
        "pozo_activo_default": pozo_default,
        "pozos_disponibles": pozos_disponibles,
    }


@app.get("/api/auth/me")
async def auth_me(
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo_default, pozos_disponibles = await _get_pozos_for_user(db, user)
    return {
        "usuario": _serialize_usuario(user),
        "pozo_activo_default": pozo_default,
        "pozos_disponibles": pozos_disponibles,
    }


@app.post("/api/upload-photo")
async def upload_photo(
    request: Request,
    file: UploadFile = File(...),
    pozo_id: int | None = Form(default=None),
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    api_rate_limiter.enforce(
        "upload_photo",
        f"u:{user.id}:{get_client_ip(request)}",
        max_requests=20,
        window_seconds=60,
    )
    if pozo_id is not None:
        pozo, _turno = await _resolve_pozo_and_turno(db, pozo_id=pozo_id)
        await _check_well_access(db, user, pozo, require_write=True)
    elif user.rol in {"GERENCIA", "ADMIN"}:
        log_security_event("upload_blocked_role", legajo=user.legajo, rol=user.rol)
        raise HTTPException(
            status_code=403,
            detail=f"El rol {user.rol} no puede adjuntar evidencia operativa de campo.",
        )

    try:
        foto_url = await validate_and_save_image(file)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Error inesperado al subir foto en /api/upload-photo (pozo_id=%s)", pozo_id)
        raise HTTPException(
            status_code=400,
            detail="No se pudo procesar la imagen cargada. Verificá el formato y volvé a intentar.",
        )
    return {"foto_url": foto_url}


async def _process_chat_request(
    payload: ChatRequest,
    user: Usuario,
    db: AsyncSession,
) -> dict:
    pozo, turno = await _resolve_pozo_and_turno(
        db, pozo_id=payload.pozo_id, turno_id=payload.turno_id
    )

    if not payload.texto.strip() and not payload.audio_b64:
        raise HTTPException(status_code=400, detail="Debés enviar texto o audio.")

    try:
        safe_foto_url = validate_foto_url(payload.foto_url)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Error inesperado validando foto_url en /api/chat")
        raise HTTPException(status_code=400, detail="Ruta de imagen adjunta inválida.")
    validate_audio_base64(payload.audio_b64)

    modo_norm = (payload.modo or "").strip().lower()
    is_consulta = modo_norm in {"consulta", "relevo"} or (
        not modo_norm and (payload.rol == "gerencia" or user.rol == "GERENCIA")
    )

    # Verificar acceso antes de consumir transcripción o LLM
    await _check_well_access(db, user, pozo, require_write=not is_consulta)

    # Transcripción estricta anti-silencio: si no hay voz clara, abortar con 400 antes del LLM
    transcripcion: str | None = None
    effective_text = payload.texto.strip()
    if payload.audio_b64:
        try:
            transcripcion = await transcribe_audio(payload.audio_b64, payload.mime_type)
        except (RuntimeError, httpx.HTTPError, ValueError) as exc:
            logger.error("Error al transcribir audio (%s): %s", type(exc).__name__, exc)
            raise HTTPException(
                status_code=502,
                detail="No se pudo transcribir el audio en este momento. Intentá nuevamente.",
            ) from exc

        if not transcripcion or len(transcripcion.strip()) < 3:
            raise HTTPException(
                status_code=400,
                detail="No se detectó voz clara en el audio",
            )

        effective_text = (
            f"{effective_text} {transcripcion}".strip()
            if effective_text
            else transcripcion.strip()
        )
        effective_text = effective_text[:1000]

    if is_consulta:
        if not effective_text:
            raise HTTPException(status_code=400, detail="Las consultas requieren texto o voz clara.")
        try:
            context = await _build_rag_context(db, pozo, turno, effective_text)
            answer = await answer_management_query(
                question=effective_text,
                context=context,
                user_rol=user.rol,
                user_nombre=user.nombre,
            )
        except (RuntimeError, httpx.HTTPError, ValueError) as exc:
            logger.error("Error en consulta IA (%s): %s", type(exc).__name__, exc)
            raise HTTPException(
                status_code=502,
                detail="Error temporal al consultar el asistente. Intentá nuevamente.",
            ) from exc
        return {
            "rol": user.rol.lower(),
            "modo": "consulta",
            "estado_flujo": "respuesta",
            "transcripcion": limpiarTextoPlano(transcripcion) if transcripcion else None,
            "respuesta_chat": limpiarTextoPlano(answer),
            "draft_event": None,
            "pendiente_confirmacion": None,
            "evento": None,
            "alerta": None,
        }

    # Modo reporte operativo en 2 pasos: NO persiste en DB hasta confirmación humana
    draft_key = (user.id, pozo.id)
    if "draft_event" in payload.model_fields_set:
        if payload.draft_event is None:
            _DRAFT_EVENTS_STORE.pop(draft_key, None)
            active_draft = None
        else:
            stored_draft = _DRAFT_EVENTS_STORE.get(draft_key)
            active_draft = dict(payload.draft_event)
            client_attempts = 0
            try:
                client_attempts = max(0, int(active_draft.get("intentos_aclaracion", 0)))
            except (TypeError, ValueError):
                client_attempts = 0
            if active_draft.get("ya_repregunto") and client_attempts < 1:
                client_attempts = 1
            stored_attempts = 0
            if isinstance(stored_draft, dict):
                try:
                    stored_attempts = max(0, int(stored_draft.get("intentos_aclaracion", 0)))
                except (TypeError, ValueError):
                    stored_attempts = 0
            active_draft["intentos_aclaracion"] = max(client_attempts, stored_attempts)
    else:
        active_draft = _DRAFT_EVENTS_STORE.get(draft_key)

    intentos_aclaracion = 0
    if isinstance(active_draft, dict):
        try:
            intentos_aclaracion = max(0, int(active_draft.get("intentos_aclaracion", 0)))
        except (TypeError, ValueError):
            intentos_aclaracion = 0
        if active_draft.get("ya_repregunto") and intentos_aclaracion < 1:
            intentos_aclaracion = 1
        active_draft["intentos_aclaracion"] = intentos_aclaracion

    try:
        context = await _build_rag_context(db, pozo, turno, effective_text)
        ai_result = await extract_operational_event(
            text=effective_text,
            audio_b64=None,
            mime_type=None,
            context=context,
            draft_event=active_draft,
            operador_nombre=user.nombre,
        )
    except HTTPException:
        raise
    except (RuntimeError, httpx.HTTPError, ValueError) as exc:
        logger.error("Error al extraer evento con IA (%s): %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=502,
            detail="Error temporal al procesar el reporte con el asistente. Intentá nuevamente.",
        ) from exc

    draft_foto_raw = (
        active_draft.get("foto_url")
        if isinstance(active_draft, dict) and not ai_result.get("nuevo_tema")
        else None
    )
    attached_photo = safe_foto_url or validate_foto_url(
        str(draft_foto_raw) if draft_foto_raw else None
    )

    structured_payload = {
        "pozo_id": pozo.id,
        "turno_id": turno.id,
        "categoria": ai_result["categoria"],
        "equipo": limpiarTextoPlano(ai_result["equipo"]) or "Por confirmar",
        "estado": ai_result["estado"],
        "es_cierre_o_normalizacion": bool(ai_result.get("es_cierre_o_normalizacion", False)),
        "npt_minutos": ai_result["npt_minutos"],
        "resumen_tecnico": limpiarTextoPlano(ai_result["resumen_tecnico"]),
        "mensaje_original": limpiarTextoPlano(ai_result["mensaje_original"]),
        "foto_url": attached_photo,
        "alerta": ai_result["alerta"],
    }

    respuesta_limpia = limpiarTextoPlano(ai_result["respuesta_chat"])
    transcripcion_limpia = limpiarTextoPlano(transcripcion) if transcripcion else None

    # Turno 2 (intentos_aclaracion >= 1): PROHIBIDO volver a repreguntar por código
    necesita_aclaracion = False if intentos_aclaracion >= 1 else bool(ai_result["necesita_aclaracion"])

    if necesita_aclaracion:
        next_draft = {
            **structured_payload,
            "intentos_aclaracion": intentos_aclaracion + 1,
            "ya_repregunto": True,
        }
        _DRAFT_EVENTS_STORE[draft_key] = next_draft
        return {
            "rol": "supervisor",
            "modo": "reporte",
            "estado_flujo": "repregunta",
            "transcripcion": transcripcion_limpia,
            "respuesta_chat": respuesta_limpia,
            "draft_event": next_draft,
            "pendiente_confirmacion": None,
            "evento": None,
            "alerta": None,
        }

    _DRAFT_EVENTS_STORE.pop(draft_key, None)
    return {
        "rol": "supervisor",
        "modo": "reporte",
        "estado_flujo": "pendiente_confirmacion",
        "transcripcion": transcripcion_limpia,
        "respuesta_chat": respuesta_limpia,
        "draft_event": None,
        "pendiente_confirmacion": structured_payload,
        "evento": None,
        "alerta": None,
    }


@app.post("/api/chat")
async def chat(
    payload: ChatRequest,
    request: Request,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    api_rate_limiter.enforce(
        "chat",
        f"u:{user.id}:{get_client_ip(request)}",
        max_requests=30,
        window_seconds=60,
    )
    return await _process_chat_request(payload, user, db)


@app.post("/api/chat/audio")
async def chat_audio(
    payload: ChatRequest,
    request: Request,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    api_rate_limiter.enforce(
        "chat_audio",
        f"u:{user.id}:{get_client_ip(request)}",
        max_requests=20,
        window_seconds=60,
    )
    if not payload.audio_b64:
        raise HTTPException(status_code=400, detail="No se detectó voz clara en el audio")
    return await _process_chat_request(payload, user, db)


@app.post("/api/eventos/confirmar")
async def confirmar_evento(
    payload: ConfirmEventoRequest,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo, turno = await _resolve_pozo_and_turno(
        db, pozo_id=payload.pozo_id, turno_id=payload.turno_id
    )
    await _check_well_access(db, user, pozo, require_write=True)
    _DRAFT_EVENTS_STORE.pop((user.id, pozo.id), None)
    safe_foto_url = validate_foto_url(payload.foto_url)

    resumen_clean = clean_plain_text(payload.resumen_tecnico)
    equipo_clean = clean_plain_text(payload.equipo) or "Por confirmar"
    mensaje_clean = payload.mensaje_original.strip() or resumen_clean
    is_cierre = detect_normalization(
        text=mensaje_clean,
        resumen=resumen_clean,
        ai_flag=bool(payload.es_cierre_o_normalizacion),
    )

    alerta_in = payload.alerta if isinstance(payload.alerta, dict) else None
    categoria_final, alerta_final = apply_deterministic_rules(
        text=mensaje_clean,
        resumen=resumen_clean,
        categoria=_normalize_category(payload.categoria),
        alerta=alerta_in,
        es_cierre_o_normalizacion=is_cierre,
    )

    eventos_cerrados = 0
    alertas_resueltas = 0
    if is_cierre:
        eventos_cerrados, alertas_resueltas = await _close_open_events_and_alerts_for_normalization(
            db=db,
            turno_id=turno.id,
            categoria=categoria_final,
            equipo=equipo_clean,
            texto=f"{mensaje_clean} {resumen_clean}",
        )

    estado_final = "CERRADO" if is_cierre else payload.estado

    try:
        embedding = await get_embedding(
            f"{categoria_final} | {equipo_clean} | {resumen_clean} | {mensaje_clean}"
        )
    except (RuntimeError, httpx.HTTPError, ValueError):
        embedding = [1e-6] + [0.0] * 1535

    operador_nombre = user.nombre
    hash_integridad = compute_hash(
        f"{turno.id}|{operador_nombre}|{equipo_clean}|{estado_final}|{mensaje_clean}|{resumen_clean}|{categoria_final}|{payload.npt_minutos}"
    )

    evento = Evento(
        turno_id=turno.id,
        operador=operador_nombre,
        usuario_rol=user.rol.lower(),
        equipo=equipo_clean,
        estado=estado_final,
        mensaje_original=mensaje_clean,
        resumen_tecnico=resumen_clean,
        categoria=categoria_final,
        npt_minutos=payload.npt_minutos,
        foto_url=safe_foto_url,
        hash_integridad=hash_integridad,
        embedding=embedding,
    )
    db.add(evento)

    created_alerta: Alerta | None = None
    if not is_cierre and alerta_final and alerta_final.get("titulo"):
        created_alerta = Alerta(
            turno_id=turno.id,
            eje=_normalize_category(str(alerta_final.get("eje", categoria_final))),
            severidad=_normalize_severity(str(alerta_final.get("severidad", "AMARILLA"))),
            titulo=clean_plain_text(str(alerta_final["titulo"]))[:200],
            descripcion=clean_plain_text(str(alerta_final.get("descripcion", ""))),
            activa=True,
        )
        db.add(created_alerta)

    await db.commit()
    await db.refresh(evento)
    if created_alerta:
        await db.refresh(created_alerta)

    # Recalcular Estado Operativo dinámico a partir de las alertas activas y eventos abiertos restantes
    rem_eventos_res = await db.execute(select(Evento).where(Evento.turno_id == turno.id))
    rem_alertas_res = await db.execute(
        select(Alerta).where(Alerta.turno_id == turno.id, Alerta.activa.is_(True))
    )
    riesgo_global, riesgo_motivo = _compute_global_risk(
        list(rem_alertas_res.scalars().all()),
        list(rem_eventos_res.scalars().all()),
    )

    return {
        "status": "ok",
        "evento": _serialize_evento(evento),
        "alerta": _serialize_alerta(created_alerta) if created_alerta else None,
        "eventos_cerrados": eventos_cerrados,
        "alertas_resueltas": alertas_resueltas,
        "riesgo_global": riesgo_global,
        "riesgo_motivo": riesgo_motivo,
    }


@app.get("/api/dashboard/{target_id}")
async def dashboard(
    target_id: int,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo, turno = await _resolve_pozo_and_turno(db, pozo_id=target_id, turno_id=target_id)
    asignacion_activa = await _check_well_access(db, user, pozo, require_write=False)

    eventos_res = await db.execute(
        select(Evento)
        .where(Evento.turno_id == turno.id)
        .order_by(Evento.created_at.desc(), Evento.id.desc())
    )
    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id, Alerta.activa.is_(True))
        .order_by(Alerta.created_at.desc(), Alerta.id.desc())
    )

    eventos = list(eventos_res.scalars().all())
    alertas = list(alertas_res.scalars().all())
    cuadrilla = await _get_well_crew(db, pozo.id)

    npt_minutos = sum(ev.npt_minutos for ev in eventos)
    npt_usd = npt_minutos * NPT_USD_PER_MIN
    riesgo_global, riesgo_motivo = _compute_global_risk(alertas, eventos)
    pendientes_relevo = [ev for ev in eventos if (ev.estado or "CERRADO").upper() == "ABIERTO"]

    return {
        "pozo": _serialize_pozo_access(pozo, turno.id, user, asignacion_activa=asignacion_activa),
        "turno": _serialize_turno(turno),
        "cuadrilla": cuadrilla,
        "pendientes_relevo": [_serialize_evento(ev) for ev in pendientes_relevo],
        "ultimo_evento_relevo": _serialize_evento(pendientes_relevo[0]) if pendientes_relevo else None,
        "kpis": {
            "npt_minutos": npt_minutos,
            "npt_usd": npt_usd,
            "riesgo_hse": riesgo_global,
            "riesgo_global": riesgo_global,
            "riesgo_motivo": riesgo_motivo,
        },
        "eventos": [_serialize_evento(ev) for ev in eventos],
        "alertas": [_serialize_alerta(al) for al in alertas],
    }


@app.get("/api/handover-report/{target_id}")
async def handover_report(
    target_id: int,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo, turno = await _resolve_pozo_and_turno(db, pozo_id=target_id, turno_id=target_id)
    await _check_well_access(db, user, pozo, require_write=False)

    eventos_res = await db.execute(
        select(Evento)
        .where(Evento.turno_id == turno.id)
        .order_by(Evento.created_at.asc(), Evento.id.asc())
    )
    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id, Alerta.activa.is_(True))
        .order_by(Alerta.created_at.asc(), Alerta.id.asc())
    )

    eventos = list(eventos_res.scalars().all())
    alertas = list(alertas_res.scalars().all())

    npt_minutos = sum(ev.npt_minutos for ev in eventos)
    npt_usd = npt_minutos * NPT_USD_PER_MIN
    _riesgo_global, riesgo_motivo = _compute_global_risk(alertas, eventos)

    md = [
        f"# Parte de Relevo Gerencial — {pozo.codigo} ({pozo.nombre})",
        "",
        f"- **Estado del Pozo:** {pozo.estado}",
        f"- **Set de Fractura:** {pozo.set_activo}",
        f"- **Etapa Actual:** {pozo.etapa_actual}",
        f"- **NPT Acumulado:** {npt_minutos} min (Impacto estimado: USD {npt_usd:,})",
        f"- **Estado Operativo y Riesgo:** {riesgo_motivo}",
        "",
        "## Alertas Activas",
    ]

    if alertas:
        for al in alertas:
            md.append(f"- **[{al.eje} | {al.severidad}] {al.titulo}**: {al.descripcion}")
    else:
        md.append("- Sin alertas activas en el pozo.")

    md.append("")
    md.append("## Bitácora Cronológica y Trazabilidad")

    if eventos:
        for idx, ev in enumerate(eventos, start=1):
            ts = ev.created_at.strftime("%Y-%m-%d %H:%M UTC") if ev.created_at else "-"
            foto_info = f" | Evidencia: `{ev.foto_url}`" if ev.foto_url else ""
            md.append(
                f"{idx}. **[{ev.categoria}]** ({ts}) — **{ev.operador}** | NPT: {ev.npt_minutos} min | Hash: `{ev.hash_integridad}`{foto_info}\n"
                f"   - {ev.resumen_tecnico}"
            )
    else:
        md.append("- Sin eventos registrados.")

    report_body = "\n".join(md)
    report_hash = compute_hash(report_body)
    markdown = f"{report_body}\n\n---\n**Sello de Integridad del Parte (SHA-256):** `{report_hash}`\n"

    return {"markdown": markdown}


def _pdf_safe_text(value: str) -> str:
    text_val = clean_plain_text(value or "").replace("—", "-").replace("–", "-")
    text_val = text_val.replace("[Fecha del turno]", _format_art_dt())
    encoded = text_val.encode("latin-1", "ignore").decode("latin-1")
    return xml_escape(encoded)


def _build_well_pdf(
    pozo: Pozo,
    user: Usuario,
    eventos: list[Evento],
    alertas: list[Alerta],
    npt_minutos: int,
    npt_usd: int,
    riesgo_global: str,
    riesgo_motivo: str,
) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title=f"Informe Che, Raúl - {pozo.codigo}",
    )

    styles = getSampleStyleSheet()
    style_title = ParagraphStyle(
        "CRTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=16,
        leading=20,
        textColor=colors.HexColor("#F5F3EA"),
    )
    style_subtitle = ParagraphStyle(
        "CRSub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13,
        textColor=colors.HexColor("#A3F700"),
    )
    style_meta = ParagraphStyle(
        "CRMeta",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=12,
        textColor=colors.HexColor("#D1D5DB"),
        alignment=2,
    )
    style_section = ParagraphStyle(
        "CRSec",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=10.5,
        leading=14,
        textColor=colors.HexColor("#0B0D11"),
        spaceBefore=10,
        spaceAfter=5,
    )
    style_cell = ParagraphStyle(
        "CRCell",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11.5,
        textColor=colors.HexColor("#111827"),
    )
    style_cell_bold = ParagraphStyle(
        "CRCellBold",
        parent=style_cell,
        fontName="Helvetica-Bold",
    )
    style_cell_mono = ParagraphStyle(
        "CRCellMono",
        parent=style_cell,
        fontName="Courier",
        fontSize=7.5,
        leading=10,
    )

    emit_dt = _format_art_dt()
    story: list = []

    # Encabezado corporativo
    header_table = Table(
        [
            [
                [
                    Paragraph("Che, Raúl · Vaca Muerta Ops", style_title),
                    Paragraph(
                        _pdf_safe_text(
                            f"Informe Operativo y Trazabilidad · {pozo.codigo} ({pozo.estado})"
                        ),
                        style_subtitle,
                    ),
                ],
                Paragraph(
                    f"<b>Emitido por:</b> {_pdf_safe_text(user.nombre)}<br/>"
                    f"<b>Cargo:</b> {_pdf_safe_text(user.cargo)}<br/>"
                    f"<b>Fecha y hora:</b> {emit_dt}",
                    style_meta,
                ),
            ]
        ],
        colWidths=[116 * mm, 66 * mm],
    )
    header_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#0B0D11")),
                ("LINEBELOW", (0, 0), (-1, -1), 2.5, colors.HexColor("#A3F700")),
                ("TOPPADDING", (0, 0), (-1, -1), 10),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    story.append(header_table)
    story.append(Spacer(1, 5 * mm))

    # Datos del pozo
    pozo_info = Paragraph(
        f"<b>Pozo:</b> {_pdf_safe_text(pozo.codigo)} - {_pdf_safe_text(pozo.nombre)} &nbsp;|&nbsp; "
        f"<b>Set Activo:</b> {_pdf_safe_text(pozo.set_activo)} &nbsp;|&nbsp; "
        f"<b>Etapa Actual:</b> {pozo.etapa_actual} &nbsp;|&nbsp; "
        f"<b>Fecha del turno:</b> {emit_dt}",
        style_cell,
    )
    story.append(pozo_info)
    story.append(Spacer(1, 3 * mm))

    # Resumen de KPIs
    story.append(Paragraph("1. RESUMEN DE KPIs Y ESTADO OPERATIVO", style_section))
    risk_bg = (
        colors.HexColor("#FEE2E2")
        if riesgo_global == "ROJO"
        else colors.HexColor("#FEF3C7")
        if riesgo_global == "AMARILLO"
        else colors.HexColor("#ECFCCB")
    )
    kpi_table = Table(
        [
            [
                Paragraph("<b>NPT (Tiempo No Productivo)</b>", style_cell_bold),
                Paragraph("<b>Impacto Estimado</b>", style_cell_bold),
                Paragraph("<b>Estado Operativo y Riesgo</b>", style_cell_bold),
                Paragraph("<b>Eventos</b>", style_cell_bold),
                Paragraph("<b>Alertas</b>", style_cell_bold),
            ],
            [
                Paragraph(f"<b>{npt_minutos} min</b>", style_cell_bold),
                Paragraph(f"<b>USD {npt_usd:,}</b>", style_cell_bold),
                Paragraph(_pdf_safe_text(riesgo_motivo), style_cell_bold),
                Paragraph(str(len(eventos)), style_cell),
                Paragraph(str(len(alertas)), style_cell),
            ],
        ],
        colWidths=[34 * mm, 30 * mm, 78 * mm, 20 * mm, 20 * mm],
    )
    kpi_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F5F3EA")),
                ("BACKGROUND", (2, 1), (2, 1), risk_bg),
                ("GRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    story.append(kpi_table)
    story.append(Spacer(1, 4 * mm))

    # Tabla de Alertas Activas
    story.append(Paragraph(f"2. ALERTAS ACTIVAS ({len(alertas)})", style_section))
    if alertas:
        al_rows = [
            [
                Paragraph("<b>Eje</b>", style_cell_bold),
                Paragraph("<b>Severidad</b>", style_cell_bold),
                Paragraph("<b>Detalle de la Alerta</b>", style_cell_bold),
                Paragraph("<b>Hora UTC</b>", style_cell_bold),
            ]
        ]
        for al in alertas:
            ts = _format_art_time(al.created_at)
            al_rows.append(
                [
                    Paragraph(_pdf_safe_text(al.eje), style_cell_bold),
                    Paragraph(_pdf_safe_text(al.severidad), style_cell_bold),
                    Paragraph(
                        f"<b>{_pdf_safe_text(al.titulo)}</b><br/>{_pdf_safe_text(al.descripcion)}",
                        style_cell,
                    ),
                    Paragraph(ts, style_cell),
                ]
            )
        al_table = Table(al_rows, colWidths=[24 * mm, 24 * mm, 114 * mm, 20 * mm], repeatRows=1)
        al_styles = [
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F5F3EA")),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]
        for idx, al in enumerate(alertas, start=1):
            row_tint = (
                colors.HexColor("#FEF2F2")
                if al.severidad == "ROJA"
                else colors.HexColor("#FFFBEB")
            )
            al_styles.append(("BACKGROUND", (0, idx), (-1, idx), row_tint))
        al_table.setStyle(TableStyle(al_styles))
        story.append(al_table)
    else:
        story.append(Paragraph("Sin alertas registradas en este pozo.", style_cell))

    story.append(Spacer(1, 4 * mm))

    # Bitácora cronológica con trazabilidad SHA-256
    story.append(
        Paragraph(f"3. BITÁCORA CRONOLÓGICA Y TRAZABILIDAD SHA-256 ({len(eventos)})", style_section)
    )
    if eventos:
        ev_rows = [
            [
                Paragraph("<b>#</b>", style_cell_bold),
                Paragraph("<b>Hora</b>", style_cell_bold),
                Paragraph("<b>Cat.</b>", style_cell_bold),
                Paragraph("<b>Operador</b>", style_cell_bold),
                Paragraph("<b>Resumen Técnico</b>", style_cell_bold),
                Paragraph("<b>NPT</b>", style_cell_bold),
                Paragraph("<b>SHA-256</b>", style_cell_bold),
            ]
        ]
        for idx, ev in enumerate(eventos, start=1):
            ts = _format_art_time(ev.created_at)
            eq_label = _pdf_safe_text(ev.equipo or "Por confirmar")
            st_label = _pdf_safe_text(ev.estado or "CERRADO")
            ev_rows.append(
                [
                    Paragraph(str(idx), style_cell),
                    Paragraph(ts, style_cell),
                    Paragraph(f"{_pdf_safe_text(ev.categoria)}<br/>({st_label})", style_cell_bold),
                    Paragraph(_pdf_safe_text(ev.operador), style_cell),
                    Paragraph(
                        f"<b>Equipo:</b> {eq_label}<br/>{_pdf_safe_text(ev.resumen_tecnico)}",
                        style_cell,
                    ),
                    Paragraph(f"{ev.npt_minutos}m", style_cell),
                    Paragraph(_pdf_safe_text(ev.hash_integridad), style_cell_mono),
                ]
            )
        ev_table = Table(
            ev_rows,
            colWidths=[8 * mm, 14 * mm, 20 * mm, 28 * mm, 74 * mm, 12 * mm, 26 * mm],
            repeatRows=1,
        )
        ev_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F5F3EA")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ]
            )
        )
        story.append(ev_table)
    else:
        story.append(Paragraph("Sin eventos registrados en la bitácora.", style_cell))

    # Sello global de integridad
    digest_source = "|".join(
        [pozo.codigo, str(pozo.etapa_actual), str(npt_minutos)]
        + [ev.hash_integridad for ev in eventos]
    )
    seal = compute_hash(digest_source)
    story.append(Spacer(1, 6 * mm))
    story.append(
        Paragraph(
            f"<b>Sello de Integridad del Parte (SHA-256):</b> {_pdf_safe_text(seal)} &nbsp;|&nbsp; "
            "Che, Raúl · Pase de turno por pozo · Un turno termina. La operación continúa.",
            style_cell_mono,
        )
    )

    doc.build(story)
    return buf.getvalue()


@app.get("/api/pozos/{pozo_id}/reporte.pdf")
async def download_well_pdf(
    pozo_id: int,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    pozo, turno = await _resolve_pozo_and_turno(db, pozo_id=pozo_id, turno_id=pozo_id)
    await _check_well_access(db, user, pozo, require_write=False)

    eventos_res = await db.execute(
        select(Evento)
        .where(Evento.turno_id == turno.id)
        .order_by(Evento.created_at.asc(), Evento.id.asc())
    )
    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id, Alerta.activa.is_(True))
        .order_by(Alerta.created_at.asc(), Alerta.id.asc())
    )

    eventos = list(eventos_res.scalars().all())
    alertas = list(alertas_res.scalars().all())

    npt_minutos = sum(ev.npt_minutos for ev in eventos)
    npt_usd = npt_minutos * NPT_USD_PER_MIN
    riesgo_global, riesgo_motivo = _compute_global_risk(alertas, eventos)

    pdf_bytes = _build_well_pdf(
        pozo=pozo,
        user=user,
        eventos=eventos,
        alertas=alertas,
        npt_minutos=npt_minutos,
        npt_usd=npt_usd,
        riesgo_global=riesgo_global,
        riesgo_motivo=riesgo_motivo,
    )

    safe_code = re.sub(r"[^A-Za-z0-9_-]+", "_", pozo.codigo)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="Informe_CheRaul_{safe_code}.pdf"'
        },
    )


@app.patch("/api/usuarios/me")
async def update_my_profile(
    payload: UpdateProfileRequest,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if payload.nombre is not None:
        clean_name = payload.nombre.strip()
        if len(clean_name) < 2:
            raise HTTPException(status_code=400, detail="El nombre debe tener al menos 2 caracteres.")
        user.nombre = clean_name

    if payload.cargo is not None:
        clean_cargo = payload.cargo.strip()
        if len(clean_cargo) < 2:
            raise HTTPException(status_code=400, detail="El cargo debe tener al menos 2 caracteres.")
        user.cargo = clean_cargo

    if payload.pin_nuevo is not None:
        pin_nuevo = payload.pin_nuevo.strip()
        if not pin_nuevo.isdigit() or not (4 <= len(pin_nuevo) <= 8):
            raise HTTPException(status_code=400, detail="El nuevo PIN debe tener entre 4 y 8 dígitos.")
        if not payload.pin_actual or not verify_pin_hash(
            payload.pin_actual, user.legajo, user.pin_hash
        ):
            raise HTTPException(status_code=401, detail="El PIN actual es incorrecto.")
        user.pin_hash = hash_pin(pin_nuevo, user.legajo)

    await db.commit()
    await db.refresh(user)

    return {
        "status": "ok",
        "usuario": _serialize_usuario(user),
    }


@app.post("/api/seed-demo")
async def seed_demo(
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    legajo_actual = user.legajo
    _DRAFT_EVENTS_STORE.clear()
    summary = await _seed_demo_data(db)

    # Recuperar usuario re-sembrado con el mismo legajo para refrescar su vista
    res = await db.execute(select(Usuario).where(Usuario.legajo == legajo_actual))
    refreshed_user = res.scalar_one_or_none()
    if refreshed_user:
        pozo_default, pozos_disponibles = await _get_pozos_for_user(db, refreshed_user)
        summary["token"] = create_auth_token(
            refreshed_user.id, refreshed_user.legajo, refreshed_user.rol
        )
        summary["usuario"] = _serialize_usuario(refreshed_user)
        summary["pozo_activo_default"] = pozo_default
        summary["pozos_disponibles"] = pozos_disponibles

    return summary


@app.post("/api/telemetry/mock")
async def telemetry_mock(
    payload: TelemetryMockRequest,
    request: Request,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if user.rol != "SUPERVISOR":
        log_security_event(
            "rbac_forbidden_iot",
            ip=get_client_ip(request),
            legajo=user.legajo,
            rol=user.rol,
        )
        raise HTTPException(
            status_code=403,
            detail="El simulador IoT está habilitado únicamente para el rol SUPERVISOR.",
        )
    pozo, turno = await _resolve_pozo_and_turno(
        db, pozo_id=payload.pozo_id, turno_id=payload.turno_id
    )
    await _check_well_access(db, user, pozo, require_write=True)

    sensor_norm = payload.sensor.strip().lower()
    unidad_norm = payload.unidad.strip().lower()

    alerta: Alerta | None = None
    if (
        "viento" in sensor_norm
        or "wind" in sensor_norm
        or "anem" in sensor_norm
        or "km/h" in unidad_norm
    ) and payload.valor > 55:
        alerta = Alerta(
            turno_id=turno.id,
            eje="HSE",
            severidad="ROJA",
            titulo="Viento supera umbral de 55 km/h",
            descripcion=(
                f"El sensor '{payload.sensor}' registró {payload.valor:g} {payload.unidad}, "
                "superando el umbral fijo de 55 km/h establecido en las reglas operativas de la empresa."
            ),
        )
    elif (
        "presion" in sensor_norm
        or "presión" in sensor_norm
        or "pressure" in sensor_norm
        or "psi" in unidad_norm
    ) and payload.valor > 9500:
        alerta = Alerta(
            turno_id=turno.id,
            eje="ENERGIA",
            severidad="ROJA",
            titulo="Presión supera umbral de 9500 psi",
            descripcion=(
                f"El sensor '{payload.sensor}' registró {payload.valor:g} {payload.unidad}, "
                "superando el umbral fijo de 9500 psi establecido en las reglas operativas de la empresa."
            ),
        )

    if alerta:
        db.add(alerta)
        await db.commit()
        await db.refresh(alerta)

    return {
        "status": "ok",
        "alerta_generada": alerta is not None,
        "alerta": _serialize_alerta(alerta) if alerta else None,
    }


# ==================== ENDPOINTS EXCLUSIVOS GERENCIA ====================


@app.get("/api/admin/overview")
async def admin_overview(
    _admin: Usuario = Depends(require_gerencia),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozos_res = await db.execute(select(Pozo).order_by(Pozo.id.asc()))
    pozos = list(pozos_res.scalars().all())
    pozos.sort(key=lambda p: (0 if p.estado == "ACTIVO" else 1, p.id))

    turnos_res = await db.execute(select(Turno))
    turnos_by_pozo = {t.pozo_id: t for t in turnos_res.scalars().all() if t.pozo_id}

    eventos_res = await db.execute(select(Evento))
    eventos_by_turno: dict[int, list[Evento]] = {}
    for ev in eventos_res.scalars().all():
        eventos_by_turno.setdefault(ev.turno_id, []).append(ev)

    alertas_res = await db.execute(select(Alerta).where(Alerta.activa.is_(True)))
    alertas_by_turno: dict[int, list[Alerta]] = {}
    for al in alertas_res.scalars().all():
        alertas_by_turno.setdefault(al.turno_id, []).append(al)

    asig_res = await db.execute(
        select(AsignacionPozo, Usuario, Pozo)
        .join(Usuario, AsignacionPozo.usuario_id == Usuario.id)
        .join(Pozo, AsignacionPozo.pozo_id == Pozo.id)
        .where(AsignacionPozo.activa.is_(True))
    )
    crew_by_pozo: dict[int, list[dict]] = {}
    active_pozos_by_user: dict[int, list[str]] = {}
    for _asig, usr, pz in asig_res.all():
        crew_by_pozo.setdefault(pz.id, []).append(_serialize_usuario(usr))
        active_pozos_by_user.setdefault(usr.id, []).append(pz.codigo)

    pozos_summary: list[dict] = []
    for p in pozos:
        turno = turnos_by_pozo.get(p.id)
        ev_list = eventos_by_turno.get(turno.id, []) if turno else []
        al_list = alertas_by_turno.get(turno.id, []) if turno else []
        npt_minutos = sum(ev.npt_minutos for ev in ev_list)
        npt_usd = npt_minutos * NPT_USD_PER_MIN
        riesgo_global, riesgo_motivo = _compute_global_risk(al_list, ev_list)
        pozos_summary.append(
            {
                "id": p.id,
                "turno_id": turno.id if turno else p.id,
                "codigo": p.codigo,
                "nombre": p.nombre,
                "set_activo": p.set_activo,
                "etapa_actual": p.etapa_actual,
                "estado": p.estado,
                "fecha_cierre": p.fecha_cierre.isoformat() if p.fecha_cierre else None,
                "npt_minutos": npt_minutos,
                "npt_usd": npt_usd,
                "riesgo_global": riesgo_global,
                "riesgo_motivo": riesgo_motivo,
                "total_eventos": len(ev_list),
                "total_alertas": len(al_list),
                "asignados": crew_by_pozo.get(p.id, []),
            }
        )

    users_res = await db.execute(
        select(Usuario)
        .where(Usuario.rol.in_(["SUPERVISOR", "HSE", "MANTENIMIENTO"]), Usuario.activo.is_(True))
        .order_by(Usuario.rol.desc(), Usuario.nombre.asc())
    )
    usuarios_asignables = [
        {
            **_serialize_usuario(u),
            "pozos_activos": active_pozos_by_user.get(u.id, []),
        }
        for u in users_res.scalars().all()
    ]

    return {
        "pozos": pozos_summary,
        "usuarios": usuarios_asignables,
    }


@app.post("/api/admin/pozos")
async def admin_create_pozo(
    payload: CreatePozoRequest,
    _admin: Usuario = Depends(require_gerencia),
    db: AsyncSession = Depends(get_db),
) -> dict:
    codigo_norm = payload.codigo.strip().upper()
    existing = await db.execute(select(Pozo).where(Pozo.codigo == codigo_norm))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"Ya existe un pozo con código {codigo_norm}.")

    pozo = Pozo(
        codigo=codigo_norm,
        nombre=payload.nombre.strip(),
        set_activo=payload.set_activo.strip().upper(),
        etapa_actual=payload.etapa_actual,
        estado="ACTIVO",
        fecha_cierre=None,
    )
    db.add(pozo)
    await db.flush()

    turno = Turno(
        pozo_id=pozo.id,
        pozo=pozo.codigo,
        set_fractura=pozo.set_activo,
        etapa_actual=pozo.etapa_actual,
        activo=True,
    )
    db.add(turno)
    await db.commit()
    await db.refresh(pozo)
    await db.refresh(turno)

    return {
        "status": "ok",
        "pozo": {
            "id": pozo.id,
            "turno_id": turno.id,
            "codigo": pozo.codigo,
            "nombre": pozo.nombre,
            "set_activo": pozo.set_activo,
            "etapa_actual": pozo.etapa_actual,
            "estado": pozo.estado,
            "fecha_cierre": None,
        },
    }


@app.post("/api/admin/pozos/{pozo_id}/cerrar")
async def admin_close_pozo(
    pozo_id: int,
    _admin: Usuario = Depends(require_gerencia),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo = await db.get(Pozo, pozo_id)
    if not pozo:
        raise HTTPException(status_code=404, detail="Pozo no encontrado.")
    if pozo.estado == "CERRADO":
        raise HTTPException(status_code=400, detail="El pozo ya se encuentra cerrado.")

    pozo.estado = "CERRADO"
    pozo.fecha_cierre = _utcnow()

    turnos_res = await db.execute(select(Turno).where(Turno.pozo_id == pozo.id))
    for turno in turnos_res.scalars().all():
        turno.activo = False

    # Libera asignaciones activas preservándolas como historial (activa=False)
    asig_res = await db.execute(
        select(AsignacionPozo).where(
            AsignacionPozo.pozo_id == pozo.id,
            AsignacionPozo.activa.is_(True),
        )
    )
    liberadas = 0
    for asig in asig_res.scalars().all():
        asig.activa = False
        liberadas += 1

    await db.commit()
    await db.refresh(pozo)

    return {
        "status": "ok",
        "pozo_id": pozo.id,
        "codigo": pozo.codigo,
        "estado": pozo.estado,
        "fecha_cierre": pozo.fecha_cierre.isoformat() if pozo.fecha_cierre else None,
        "asignaciones_liberadas": liberadas,
    }


@app.post("/api/admin/asignaciones")
async def admin_assign_users(
    payload: AssignUsersRequest,
    _admin: Usuario = Depends(require_gerencia),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo = await db.get(Pozo, payload.pozo_id)
    if not pozo:
        raise HTTPException(status_code=404, detail="Pozo no encontrado.")
    if pozo.estado != "ACTIVO":
        raise HTTPException(
            status_code=400,
            detail="Solo se puede asignar cuadrilla o HSE a pozos en estado ACTIVO.",
        )

    target_ids: list[int] = []
    if payload.usuario_ids:
        target_ids.extend(payload.usuario_ids)
    if payload.usuario_id is not None and payload.usuario_id not in target_ids:
        target_ids.append(payload.usuario_id)
    if not target_ids:
        raise HTTPException(status_code=400, detail="Seleccioná al menos un usuario para asignar.")

    reassigned_notes: list[str] = []

    for uid in target_ids:
        usuario = await db.get(Usuario, uid)
        if not usuario:
            raise HTTPException(status_code=404, detail=f"Usuario {uid} no encontrado.")
        if usuario.rol in {"GERENCIA", "ADMIN"}:
            continue

        # Regla clave para SUPERVISOR: máximo 1 pozo activo simultáneo
        if usuario.rol == "SUPERVISOR":
            prev_res = await db.execute(
                select(AsignacionPozo, Pozo)
                .join(Pozo, AsignacionPozo.pozo_id == Pozo.id)
                .where(
                    AsignacionPozo.usuario_id == usuario.id,
                    AsignacionPozo.pozo_id != pozo.id,
                    AsignacionPozo.activa.is_(True),
                )
            )
            for prev_asig, prev_pozo in prev_res.all():
                prev_asig.activa = False
                reassigned_notes.append(
                    f"{usuario.nombre} pasó de {prev_pozo.codigo} (historial) a {pozo.codigo}."
                )

        existing_res = await db.execute(
            select(AsignacionPozo).where(
                AsignacionPozo.usuario_id == usuario.id,
                AsignacionPozo.pozo_id == pozo.id,
            )
        )
        existing = existing_res.scalar_one_or_none()
        if existing:
            existing.activa = True
        else:
            db.add(AsignacionPozo(usuario_id=usuario.id, pozo_id=pozo.id, activa=True))

    await db.commit()
    crew = await _get_well_crew(db, pozo.id)

    return {
        "status": "ok",
        "pozo_id": pozo.id,
        "codigo": pozo.codigo,
        "cuadrilla_activa": crew,
        "reasignaciones": reassigned_notes,
    }



@app.patch("/api/admin/pozos/{pozo_id}")
async def admin_update_pozo(
    pozo_id: int,
    payload: UpdatePozoRequest,
    _admin: Usuario = Depends(require_gerencia),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pozo = await db.get(Pozo, pozo_id)
    if not pozo:
        raise HTTPException(status_code=404, detail="Pozo no encontrado.")

    if payload.codigo is not None:
        codigo_norm = payload.codigo.strip().upper()
        if codigo_norm != pozo.codigo:
            dup = await db.execute(
                select(Pozo).where(Pozo.codigo == codigo_norm, Pozo.id != pozo.id)
            )
            if dup.scalar_one_or_none():
                raise HTTPException(
                    status_code=409,
                    detail=f"Ya existe otro pozo con el código {codigo_norm}.",
                )
            pozo.codigo = codigo_norm

    if payload.nombre is not None:
        pozo.nombre = payload.nombre.strip()

    if payload.set_activo is not None:
        pozo.set_activo = payload.set_activo.strip().upper()

    if payload.etapa_actual is not None:
        pozo.etapa_actual = payload.etapa_actual

    # Sincronizar el turno asociado con los datos actualizados del pozo
    turnos_res = await db.execute(select(Turno).where(Turno.pozo_id == pozo.id))
    for turno in turnos_res.scalars().all():
        turno.pozo = pozo.codigo
        turno.set_fractura = pozo.set_activo
        turno.etapa_actual = pozo.etapa_actual

    reassigned_notes: list[str] = []

    if payload.integrantes_ids is not None:
        if pozo.estado != "ACTIVO" and len(payload.integrantes_ids) > 0:
            raise HTTPException(
                status_code=400,
                detail="No se pueden activar integrantes en un pozo cerrado.",
            )

        desired_set = set(payload.integrantes_ids)

        # Desactivar asignaciones activas de usuarios que ya no integran este pozo
        current_res = await db.execute(
            select(AsignacionPozo).where(
                AsignacionPozo.pozo_id == pozo.id,
                AsignacionPozo.activa.is_(True),
            )
        )
        for cur_asig in current_res.scalars().all():
            if cur_asig.usuario_id not in desired_set:
                cur_asig.activa = False

        # Activar/reasignar integrantes seleccionados respetando reglas por rol
        for uid in desired_set:
            usuario = await db.get(Usuario, uid)
            if not usuario or usuario.rol in {"GERENCIA", "ADMIN"}:
                continue

            if usuario.rol == "SUPERVISOR":
                prev_res = await db.execute(
                    select(AsignacionPozo, Pozo)
                    .join(Pozo, AsignacionPozo.pozo_id == Pozo.id)
                    .where(
                        AsignacionPozo.usuario_id == usuario.id,
                        AsignacionPozo.pozo_id != pozo.id,
                        AsignacionPozo.activa.is_(True),
                    )
                )
                for prev_asig, prev_pozo in prev_res.all():
                    prev_asig.activa = False
                    reassigned_notes.append(
                        f"{usuario.nombre} pasó de {prev_pozo.codigo} (historial) a {pozo.codigo}."
                    )

            existing_res = await db.execute(
                select(AsignacionPozo).where(
                    AsignacionPozo.usuario_id == usuario.id,
                    AsignacionPozo.pozo_id == pozo.id,
                )
            )
            existing = existing_res.scalar_one_or_none()
            if existing:
                existing.activa = True
            else:
                db.add(AsignacionPozo(usuario_id=usuario.id, pozo_id=pozo.id, activa=True))

    await db.commit()
    await db.refresh(pozo)
    crew = await _get_well_crew(db, pozo.id)

    return {
        "status": "ok",
        "pozo": {
            "id": pozo.id,
            "codigo": pozo.codigo,
            "nombre": pozo.nombre,
            "set_activo": pozo.set_activo,
            "etapa_actual": pozo.etapa_actual,
            "estado": pozo.estado,
        },
        "cuadrilla_activa": crew,
        "reasignaciones": reassigned_notes,
    }


# ==================== ENDPOINTS EXCLUSIVOS ADMIN (GESTIÓN DE USUARIOS) ====================


@app.get("/api/admin/usuarios")
async def admin_list_usuarios(
    _admin: Usuario = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    res = await db.execute(select(Usuario).order_by(Usuario.id.asc()))
    usuarios = [_serialize_usuario(u) for u in res.scalars().all()]
    return {"usuarios": usuarios}


@app.post("/api/admin/usuarios")
async def admin_create_usuario(
    payload: AdminCreateUserRequest,
    request: Request,
    admin: Usuario = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    nombre_clean = limpiarTextoPlano(payload.nombre)
    cargo_clean = limpiarTextoPlano(payload.cargo)
    legajo_norm = payload.legajo.strip().upper()
    dni_digits = _digits_only(payload.dni)
    pin_clean = payload.pin.strip()

    if len(nombre_clean) < 2 or len(cargo_clean) < 2:
        raise HTTPException(status_code=400, detail="Nombre y cargo deben tener al menos 2 caracteres.")
    if len(dni_digits) < 6 or len(dni_digits) > 12:
        raise HTTPException(status_code=400, detail="Ingresá un DNI válido (solo dígitos).")
    if not pin_clean.isdigit() or not (4 <= len(pin_clean) <= 8):
        raise HTTPException(status_code=400, detail="El PIN inicial debe tener entre 4 y 8 dígitos.")

    dup_leg = await db.execute(select(Usuario).where(func.upper(Usuario.legajo) == legajo_norm))
    if dup_leg.scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"Ya existe un usuario con legajo {legajo_norm}.")

    dup_dni = await db.execute(select(Usuario).where(Usuario.dni == dni_digits))
    if dup_dni.scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"Ya existe un usuario con DNI {dni_digits}.")

    nuevo = Usuario(
        legajo=legajo_norm,
        dni=dni_digits,
        nombre=nombre_clean,
        cargo=cargo_clean,
        rol=payload.rol,
        pin_hash=hash_pin(pin_clean, legajo_norm),
        activo=True,
    )
    db.add(nuevo)
    await db.commit()
    await db.refresh(nuevo)

    log_security_event(
        "admin_user_created",
        level="info",
        ip=get_client_ip(request),
        actor=admin.legajo,
        target=nuevo.legajo,
        rol=nuevo.rol,
    )
    return {"status": "ok", "usuario": _serialize_usuario(nuevo)}


@app.patch("/api/admin/usuarios/{user_id}")
async def admin_update_usuario(
    user_id: int,
    payload: AdminUpdateUserRequest,
    request: Request,
    admin: Usuario = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    target = await db.get(Usuario, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")

    if target.id == admin.id:
        if payload.activo is False:
            raise HTTPException(status_code=400, detail="No podés desactivar tu propia cuenta ADMIN.")
        if payload.rol is not None and payload.rol != "ADMIN":
            raise HTTPException(status_code=400, detail="No podés cambiar tu propio rol ADMIN.")

    if payload.nombre is not None:
        clean_nombre = limpiarTextoPlano(payload.nombre)
        if len(clean_nombre) < 2:
            raise HTTPException(status_code=400, detail="El nombre debe tener al menos 2 caracteres.")
        target.nombre = clean_nombre

    if payload.cargo is not None:
        clean_cargo = limpiarTextoPlano(payload.cargo)
        if len(clean_cargo) < 2:
            raise HTTPException(status_code=400, detail="El cargo debe tener al menos 2 caracteres.")
        target.cargo = clean_cargo

    if payload.rol is not None:
        target.rol = payload.rol

    if payload.activo is not None:
        target.activo = bool(payload.activo)
        if not target.activo:
            asig_res = await db.execute(
                select(AsignacionPozo).where(
                    AsignacionPozo.usuario_id == target.id,
                    AsignacionPozo.activa.is_(True),
                )
            )
            for asig in asig_res.scalars().all():
                asig.activa = False

    pin_reset = False
    if payload.pin_nuevo is not None:
        pin_nuevo = payload.pin_nuevo.strip()
        if not pin_nuevo.isdigit() or not (4 <= len(pin_nuevo) <= 8):
            raise HTTPException(status_code=400, detail="El nuevo PIN debe tener entre 4 y 8 dígitos.")
        target.pin_hash = hash_pin(pin_nuevo, target.legajo)
        pin_reset = True

    await db.commit()
    await db.refresh(target)

    log_security_event(
        "admin_user_updated",
        level="info",
        ip=get_client_ip(request),
        actor=admin.legajo,
        target=target.legajo,
        rol=target.rol,
        activo=target.activo,
        pin_reset=pin_reset,
    )
    return {"status": "ok", "usuario": _serialize_usuario(target)}


@app.delete("/api/admin/usuarios/{user_id}")
async def admin_deactivate_usuario(
    user_id: int,
    request: Request,
    admin: Usuario = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    target = await db.get(Usuario, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    if target.id == admin.id:
        raise HTTPException(status_code=400, detail="No podés desactivar tu propia cuenta ADMIN.")

    target.activo = False
    asig_res = await db.execute(
        select(AsignacionPozo).where(
            AsignacionPozo.usuario_id == target.id,
            AsignacionPozo.activa.is_(True),
        )
    )
    for asig in asig_res.scalars().all():
        asig.activa = False

    await db.commit()
    await db.refresh(target)

    log_security_event(
        "admin_user_deactivated",
        level="info",
        ip=get_client_ip(request),
        actor=admin.legajo,
        target=target.legajo,
    )
    return {"status": "ok", "desactivado": True, "usuario": _serialize_usuario(target)}


# ==================== MÓDULO DE EQUIPOS, QR Y FICHA DE CAMPO ====================


def _event_matches_equipo(evento: Evento, equipo: Equipo) -> bool:
    code_fold = _fold_text(equipo.codigo_interno)
    name_fold = _fold_text(equipo.nombre)
    ev_text = _fold_text(
        f"{evento.equipo or ''} {evento.mensaje_original} {evento.resumen_tecnico}"
    )
    if code_fold and code_fold in ev_text:
        return True
    if name_fold and name_fold in ev_text:
        return True

    # También contemplar coincidencias por unidad numerada (ej. "Grúa Auxiliar 2" <-> "Grúa 2")
    eq_units = _extract_equipment_units(name_fold)
    ev_units = _extract_equipment_units(ev_text)
    if eq_units and ev_units and (eq_units & ev_units):
        return True

    # Coincidencia por tokens clave del nombre (excluyendo palabras genéricas)
    name_tokens = _extract_sig_tokens(name_fold)
    if len(name_tokens) >= 2:
        ev_tokens = _extract_sig_tokens(ev_text)
        if len(name_tokens & ev_tokens) >= 2:
            return True
    return False


async def _get_assigned_pozo_ids(db: AsyncSession, user: Usuario) -> set[int]:
    if user.rol in {"GERENCIA", "ADMIN"}:
        res = await db.execute(select(Pozo.id))
        return {row[0] for row in res.all()}
    res = await db.execute(
        select(AsignacionPozo.pozo_id).where(AsignacionPozo.usuario_id == user.id)
    )
    return {row[0] for row in res.all()}


@app.get("/api/equipos")
async def list_equipos(
    pozo_id: int | None = None,
    q: str | None = None,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    allowed_pozo_ids = await _get_assigned_pozo_ids(db, user)

    if pozo_id is not None and user.rol not in {"GERENCIA", "ADMIN"} and pozo_id not in allowed_pozo_ids:
        log_security_event(
            "idor_equipos_list_denied",
            legajo=user.legajo,
            rol=user.rol,
            pozo_id=pozo_id,
        )
        raise HTTPException(status_code=403, detail="No tenés acceso asignado a ese pozo.")

    pozos_res = await db.execute(select(Pozo))
    pozos_by_id = {p.id: p for p in pozos_res.scalars().all()}

    stmt = select(Equipo).order_by(Equipo.created_at.desc(), Equipo.id.desc())
    if pozo_id is not None:
        stmt = stmt.where(Equipo.pozo_id == pozo_id)

    res = await db.execute(stmt)
    equipos = list(res.scalars().all())

    # IDOR: personal de campo solo ve equipos de sus pozos asignados o sin asignar
    if user.rol not in {"GERENCIA", "ADMIN"}:
        equipos = [
            eq for eq in equipos if eq.pozo_id is None or eq.pozo_id in allowed_pozo_ids
        ]

    if q and q.strip():
        q_fold = _fold_text(q)
        equipos = [
            eq
            for eq in equipos
            if q_fold in _fold_text(eq.nombre)
            or q_fold in _fold_text(eq.codigo_interno)
            or q_fold in _fold_text(eq.marca_modelo or "")
            or q_fold in _fold_text(eq.numero_serie or "")
            or q_fold in _fold_text(eq.categoria)
        ]

    return {
        "equipos": [_serialize_equipo(eq, pozos_by_id.get(eq.pozo_id)) for eq in equipos],
        "puede_editar": user.rol in EQUIPO_WRITE_ROLES,
    }


@app.post("/api/equipos")
async def create_equipo(
    payload: CreateEquipoRequest,
    request: Request,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if user.rol not in EQUIPO_WRITE_ROLES:
        log_security_event(
            "rbac_forbidden_equipo_create",
            ip=get_client_ip(request),
            legajo=user.legajo,
            rol=user.rol,
        )
        raise HTTPException(
            status_code=403,
            detail="Solo MANTENIMIENTO, SUPERVISOR o ADMIN pueden dar de alta equipos.",
        )

    codigo_norm = limpiarTextoPlano(payload.codigo_interno).upper()
    nombre_clean = limpiarTextoPlano(payload.nombre)
    if len(codigo_norm) < 2 or len(nombre_clean) < 2:
        raise HTTPException(status_code=400, detail="Código interno y nombre son obligatorios.")

    dup = await db.execute(
        select(Equipo).where(func.upper(Equipo.codigo_interno) == codigo_norm)
    )
    if dup.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail=f"Ya existe un equipo con código interno {codigo_norm}.",
        )

    target_pozo: Pozo | None = None
    if payload.pozo_id is not None:
        target_pozo = await db.get(Pozo, payload.pozo_id)
        if not target_pozo:
            raise HTTPException(status_code=404, detail="Pozo asignado no encontrado.")
        if user.rol != "ADMIN":
            await _check_well_access(db, user, target_pozo, require_write=True)

    equipo = Equipo(
        qr_token=uuid.uuid4().hex,
        codigo_interno=codigo_norm,
        nombre=nombre_clean,
        categoria=payload.categoria,
        marca_modelo=limpiarTextoPlano(payload.marca_modelo or "") or None,
        numero_serie=limpiarTextoPlano(payload.numero_serie or "") or None,
        fecha_compra=payload.fecha_compra,
        proximo_mantenimiento=payload.proximo_mantenimiento,
        estado=payload.estado,
        pozo_id=target_pozo.id if target_pozo else None,
        notas_tecnicas=limpiarTextoPlano(payload.notas_tecnicas or "") or None,
    )
    db.add(equipo)
    await db.commit()
    await db.refresh(equipo)

    return {"status": "ok", "equipo": _serialize_equipo(equipo, target_pozo)}


@app.patch("/api/equipos/{equipo_id}")
async def update_equipo(
    equipo_id: int,
    payload: UpdateEquipoRequest,
    request: Request,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if user.rol not in EQUIPO_WRITE_ROLES:
        log_security_event(
            "rbac_forbidden_equipo_update",
            ip=get_client_ip(request),
            legajo=user.legajo,
            rol=user.rol,
            equipo_id=equipo_id,
        )
        raise HTTPException(
            status_code=403,
            detail="Solo MANTENIMIENTO, SUPERVISOR o ADMIN pueden editar equipos.",
        )

    equipo = await db.get(Equipo, equipo_id)
    if not equipo:
        raise HTTPException(status_code=404, detail="Equipo no encontrado.")

    if equipo.pozo_id is not None and user.rol != "ADMIN":
        cur_pozo = await db.get(Pozo, equipo.pozo_id)
        if cur_pozo:
            await _check_well_access(db, user, cur_pozo, require_write=True)

    if payload.nombre is not None:
        nombre_clean = limpiarTextoPlano(payload.nombre)
        if len(nombre_clean) >= 2:
            equipo.nombre = nombre_clean
    if payload.categoria is not None:
        equipo.categoria = payload.categoria
    if payload.marca_modelo is not None:
        equipo.marca_modelo = limpiarTextoPlano(payload.marca_modelo) or None
    if payload.numero_serie is not None:
        equipo.numero_serie = limpiarTextoPlano(payload.numero_serie) or None
    if "fecha_compra" in payload.model_fields_set:
        equipo.fecha_compra = payload.fecha_compra
    if "proximo_mantenimiento" in payload.model_fields_set:
        equipo.proximo_mantenimiento = payload.proximo_mantenimiento
    if payload.estado is not None:
        equipo.estado = payload.estado
    if "notas_tecnicas" in payload.model_fields_set:
        equipo.notas_tecnicas = limpiarTextoPlano(payload.notas_tecnicas or "") or None
    if "pozo_id" in payload.model_fields_set:
        if payload.pozo_id is None:
            equipo.pozo_id = None
        else:
            new_pozo = await db.get(Pozo, payload.pozo_id)
            if not new_pozo:
                raise HTTPException(status_code=404, detail="Pozo destino no encontrado.")
            if user.rol != "ADMIN":
                await _check_well_access(db, user, new_pozo, require_write=True)
            equipo.pozo_id = new_pozo.id

    await db.commit()
    await db.refresh(equipo)

    pozo_rel = await db.get(Pozo, equipo.pozo_id) if equipo.pozo_id else None
    return {"status": "ok", "equipo": _serialize_equipo(equipo, pozo_rel)}


@app.get("/api/equipos/qr/{qr_token}")
async def get_equipo_by_qr(
    qr_token: str,
    user: Usuario = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    token_clean = qr_token.strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", token_clean):
        raise HTTPException(status_code=400, detail="Token QR inválido.")

    res = await db.execute(select(Equipo).where(Equipo.qr_token == token_clean))
    equipo = res.scalar_one_or_none()
    if not equipo:
        # También permitir búsqueda directa por código interno si el operario lo ingresó manualmente
        res_code = await db.execute(
            select(Equipo).where(func.upper(Equipo.codigo_interno) == token_clean.upper())
        )
        equipo = res_code.scalar_one_or_none()
    if not equipo:
        raise HTTPException(status_code=404, detail="Equipo no encontrado para el código QR escaneado.")

    pozo: Pozo | None = await db.get(Pozo, equipo.pozo_id) if equipo.pozo_id else None
    if pozo is not None and user.rol not in {"GERENCIA", "ADMIN"}:
        await _check_well_access(db, user, pozo, require_write=False)

    # Recuperar los últimos 10 eventos de bitácora del pozo donde figure este equipo o su código interno
    historial_eventos: list[dict] = []
    if pozo is not None:
        turnos_res = await db.execute(select(Turno.id).where(Turno.pozo_id == pozo.id))
        turno_ids = [row[0] for row in turnos_res.all()]
        if turno_ids:
            ev_res = await db.execute(
                select(Evento)
                .where(Evento.turno_id.in_(turno_ids))
                .order_by(Evento.created_at.desc(), Evento.id.desc())
                .limit(100)
            )
            for ev in ev_res.scalars().all():
                if _event_matches_equipo(ev, equipo):
                    historial_eventos.append(_serialize_evento(ev))
                    if len(historial_eventos) >= 10:
                        break
    else:
        allowed_pozo_ids = await _get_assigned_pozo_ids(db, user)
        if allowed_pozo_ids:
            turnos_res = await db.execute(
                select(Turno.id).where(Turno.pozo_id.in_(allowed_pozo_ids))
            )
            turno_ids = [row[0] for row in turnos_res.all()]
            if turno_ids:
                ev_res = await db.execute(
                    select(Evento)
                    .where(Evento.turno_id.in_(turno_ids))
                    .order_by(Evento.created_at.desc(), Evento.id.desc())
                    .limit(100)
                )
                for ev in ev_res.scalars().all():
                    if _event_matches_equipo(ev, equipo):
                        historial_eventos.append(_serialize_evento(ev))
                        if len(historial_eventos) >= 10:
                            break

    return {
        "equipo": _serialize_equipo(equipo, pozo),
        "eventos": historial_eventos,
        "puede_editar": user.rol in EQUIPO_WRITE_ROLES,
    }


_UPLOAD_MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


@app.get("/api/uploads/{filename}")
async def serve_uploaded_image(filename: str, request: Request) -> FileResponse:
    """Sirve imágenes subidas bajo /api/uploads/ (compatible con proxy inverso /api/*)."""
    api_rate_limiter.enforce(
        "uploads_read",
        f"ip:{get_client_ip(request)}",
        max_requests=120,
        window_seconds=60,
    )
    clean_name = (filename or "").strip()
    if not SAFE_UPLOAD_FILENAME_RE.fullmatch(clean_name):
        log_security_event("upload_read_invalid_filename", ip=get_client_ip(request), filename=clean_name[:64])
        raise HTTPException(status_code=400, detail="Nombre de archivo inválido.")

    upload_root = UPLOAD_DIR.resolve()
    file_path = (upload_root / clean_name).resolve()
    if file_path.parent != upload_root or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Imagen no encontrada.")

    media_type = _UPLOAD_MEDIA_TYPES.get(file_path.suffix.lower(), "application/octet-stream")
    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers={
            "Cache-Control": "private, max-age=86400",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.post("/api/tts")
async def synthesize_speech(
    payload: TTSRequest,
    request: Request,
    user: Usuario = Depends(get_current_user),
) -> Response:
    api_rate_limiter.enforce(
        "tts",
        f"u:{user.id}:{get_client_ip(request)}",
        max_requests=30,
        window_seconds=60,
    )
    # Identidad de voz fija del asistente "Che, Raúl" sin depender del usuario ni del rol
    texto_limpio = _prepare_tts_text(payload.text)
    if not texto_limpio:
        raise HTTPException(status_code=400, detail="No hay texto válido para sintetizar.")

    api_key = os.getenv("OPENROUTER_API_KEY", "").strip() or settings.OPENROUTER_API_KEY
    tts_model = os.getenv("TTS_MODEL", "").strip() or settings.TTS_MODEL or "elevenlabs/eleven-flash-v2.5"
    tts_voice = os.getenv("TTS_VOICE", "").strip() or settings.TTS_VOICE or "brian"
    tts_url = f"{settings.OPENROUTER_BASE_URL}/audio/speech"

    # 1. Primario: ElevenLabs vía OpenRouter (/audio/speech)
    if api_key:
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=6.0)) as client:
                resp = await client.post(
                    tts_url,
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                        "HTTP-Referer": "https://cheraul.local",
                        "X-Title": "Che Raul Vaca Muerta Ops",
                    },
                    json={
                        "model": tts_model,
                        "input": texto_limpio,
                        "voice": tts_voice,
                        "response_format": "mp3",
                    },
                )
            content_type = (resp.headers.get("content-type") or "").lower()
            if (
                resp.status_code == 200
                and content_type.startswith("audio/")
                and len(resp.content) > 500
            ):
                return Response(
                    content=resp.content,
                    media_type="audio/mpeg",
                    headers={"Cache-Control": "no-store"},
                )

            logger.warning(
                "[TTS OpenRouter FALLBACK] status=%s content_type=%s bytes=%s",
                resp.status_code,
                content_type,
                len(resp.content or b""),
            )
        except Exception as exc:
            logger.warning("[TTS OpenRouter EXCEPTION -> FALLBACK edge-tts] %s: %s", type(exc).__name__, exc)

    # 2. Respaldo automático: edge-tts con voz masculina argentina (es-AR-TomasNeural)
    try:
        import edge_tts

        communicate = edge_tts.Communicate(texto_limpio, "es-AR-TomasNeural", rate="+12%")
        raw_stream = communicate.stream()

        async def _next_audio_chunk(stream_iter, timeout_s: float) -> bytes | None:
            while True:
                try:
                    chunk = await asyncio.wait_for(stream_iter.__anext__(), timeout=timeout_s)
                except StopAsyncIteration:
                    return None
                if chunk.get("type") == "audio" and chunk.get("data"):
                    return chunk["data"]

        # Esperar el primer chunk con timeout estricto para evitar bloqueos de workers
        first_audio_chunk = await _next_audio_chunk(raw_stream, timeout_s=15.0)

        if not first_audio_chunk:
            logger.error("[TTS edge-tts ERROR] No se recibieron chunks de audio de es-AR-TomasNeural.")
            raise HTTPException(
                status_code=503,
                detail="Servicio de síntesis de voz temporalmente no disponible.",
            )

        async def audio_stream():
            yield first_audio_chunk
            try:
                while True:
                    next_chunk = await _next_audio_chunk(raw_stream, timeout_s=10.0)
                    if next_chunk is None:
                        break
                    yield next_chunk
            except (TimeoutError, asyncio.TimeoutError):
                logger.warning("[TTS edge-tts TIMEOUT] Stream interrumpido por timeout de chunk.")

        return StreamingResponse(
            audio_stream(),
            media_type="audio/mpeg",
            headers={
                "Cache-Control": "no-store",
                "X-Accel-Buffering": "no",
            },
        )
    except HTTPException:
        raise
    except (TimeoutError, asyncio.TimeoutError) as exc:
        logger.error("[TTS edge-tts TIMEOUT] Timeout esperando primer chunk de audio.")
        raise HTTPException(
            status_code=503,
            detail="Servicio de síntesis de voz temporalmente no disponible.",
        ) from exc
    except Exception as exc:
        logger.error("[TTS edge-tts EXCEPTION] %s: %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=503,
            detail="Servicio de síntesis de voz temporalmente no disponible.",
        ) from exc
