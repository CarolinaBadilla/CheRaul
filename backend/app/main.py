import asyncio
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import httpx
from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai_service import (
    answer_management_query,
    get_embedding,
    process_supervisor_input,
)
from app.database import get_db, init_db
from app.models import Alerta, Evento, SOP, Turno
from app.security import UPLOAD_DIR, compute_hash, validate_and_save_image, verify_pin

DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data"))
NPT_USD_PER_MIN = 85
HSE_WARNING_KEYWORDS = ("suspensión", "suspension", "viento", "58 km/h", "barro")
AXIS_DISPLAY_LABELS = {
    "HSE": "HSE",
    "LOGISTICA": "LOGÍSTICA",
    "ENERGIA": "ENERGÍA",
}


def _compute_global_risk(alertas: list[Alerta], eventos: list[Evento]) -> tuple[str, str]:
    ordered_alertas = sorted(alertas, key=lambda al: al.id or 0, reverse=True)

    for al in ordered_alertas:
        if al.severidad == "ROJA":
            eje_label = AXIS_DISPLAY_LABELS.get(al.eje, al.eje)
            return "ROJO", f"ROJO · ALERTA CRÍTICA EN {eje_label}"

    for al in ordered_alertas:
        if al.severidad == "AMARILLA":
            eje_label = AXIS_DISPLAY_LABELS.get(al.eje, al.eje)
            return "AMARILLO", f"AMARILLO · PRECAUCIÓN EN {eje_label}"

    for ev in eventos:
        if ev.categoria == "HSE":
            combined = f"{ev.mensaje_original} {ev.resumen_tecnico}".lower()
            if any(keyword in combined for keyword in HSE_WARNING_KEYWORDS):
                return "AMARILLO", "AMARILLO · PRECAUCIÓN OPERATIVA HSE"

    return "VERDE", "VERDE · OPERACIÓN NORMAL"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    await init_db()
    yield


app = FastAPI(title="Che Raúl API", version="1.0.0", lifespan=lifespan)

allowed_origins = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Demo-Pin"],
)

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


class ChatRequest(BaseModel):
    turno_id: int
    operador: str = Field(..., min_length=1, max_length=120)
    rol: Literal["supervisor", "gerencia"] = "supervisor"
    texto: str = ""
    audio_b64: str | None = None
    mime_type: str | None = None
    foto_url: str | None = None


class TelemetryMockRequest(BaseModel):
    turno_id: int
    sensor: str = Field(..., min_length=1, max_length=80)
    valor: float
    unidad: str = Field(..., min_length=1, max_length=32)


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


def _serialize_turno(turno: Turno) -> dict:
    return {
        "id": turno.id,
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
        "mensaje_original": evento.mensaje_original,
        "resumen_tecnico": evento.resumen_tecnico,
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
        "created_at": alerta.created_at.isoformat() if alerta.created_at else None,
    }


async def _get_turno_or_404(db: AsyncSession, turno_id: int) -> Turno:
    turno = await db.get(Turno, turno_id)
    if not turno:
        raise HTTPException(status_code=404, detail=f"Turno {turno_id} no encontrado.")
    return turno


async def _build_rag_context(db: AsyncSession, turno: Turno, query_text: str) -> str:
    if query_text.strip():
        query_emb = await get_embedding(query_text)
        sops_res = await db.execute(
            select(SOP)
            .where(SOP.embedding.is_not(None))
            .order_by(SOP.embedding.cosine_distance(query_emb))
            .limit(3)
        )
        eventos_res = await db.execute(
            select(Evento)
            .where(Evento.turno_id == turno.id, Evento.embedding.is_not(None))
            .order_by(Evento.embedding.cosine_distance(query_emb))
            .limit(6)
        )
    else:
        sops_res = await db.execute(select(SOP).limit(4))
        eventos_res = await db.execute(
            select(Evento)
            .where(Evento.turno_id == turno.id)
            .order_by(Evento.created_at.desc(), Evento.id.desc())
            .limit(6)
        )

    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id)
        .order_by(Alerta.created_at.desc(), Alerta.id.desc())
        .limit(6)
    )

    sops = list(sops_res.scalars().all())
    eventos = list(eventos_res.scalars().all())
    alertas = list(alertas_res.scalars().all())

    lines = [
        f"TURNO ACTIVO: Pozo {turno.pozo} | Set {turno.set_fractura} | Etapa actual: {turno.etapa_actual}",
        "",
        "SOPS APLICABLES:",
    ]
    for sop in sops:
        lines.append(f"- [{sop.categoria}] {sop.titulo}: {sop.contenido}")

    lines.append("\nEVENTOS RELEVANTES DEL TURNO:")
    if eventos:
        for ev in eventos:
            lines.append(
                f"- [{ev.categoria}] {ev.operador} (NPT {ev.npt_minutos} min, hash {ev.hash_integridad}): {ev.resumen_tecnico}"
            )
    else:
        lines.append("- Sin eventos previos registrados.")

    lines.append("\nALERTAS ACTIVAS:")
    if alertas:
        for al in alertas:
            lines.append(f"- [{al.eje} / {al.severidad}] {al.titulo}: {al.descripcion}")
    else:
        lines.append("- Sin alertas activas.")

    return "\n".join(lines)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.post("/api/upload-photo", dependencies=[Depends(verify_pin)])
async def upload_photo(file: UploadFile = File(...)) -> dict:
    foto_url = await validate_and_save_image(file)
    return {"foto_url": foto_url}


@app.post("/api/chat", dependencies=[Depends(verify_pin)])
async def chat(payload: ChatRequest, db: AsyncSession = Depends(get_db)) -> dict:
    turno = await _get_turno_or_404(db, payload.turno_id)

    if not payload.texto.strip() and not payload.audio_b64:
        raise HTTPException(status_code=400, detail="Debés enviar texto o audio.")

    try:
        context = await _build_rag_context(db, turno, payload.texto)

        if payload.rol == "gerencia":
            if not payload.texto.strip():
                raise HTTPException(status_code=400, detail="Las consultas de gerencia requieren texto.")
            answer = await answer_management_query(payload.texto, context)
            return {
                "rol": "gerencia",
                "respuesta_chat": answer,
                "evento": None,
                "alerta": None,
            }

        ai_result = await process_supervisor_input(
            text=payload.texto,
            audio_b64=payload.audio_b64,
            mime_type=payload.mime_type,
            context=context,
        )
        mensaje_original = payload.texto.strip() or "[Reporte por audio]"
        resumen_tecnico = ai_result["resumen_tecnico"]
        categoria = ai_result["categoria"]
        npt_minutos = ai_result["npt_minutos"]

        embedding = await get_embedding(f"{categoria} | {resumen_tecnico} | {mensaje_original}")
    except HTTPException:
        raise
    except (RuntimeError, httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Error al procesar con IA: {exc}") from exc

    hash_integridad = compute_hash(
        f"{turno.id}|{payload.operador}|{mensaje_original}|{resumen_tecnico}|{categoria}|{npt_minutos}"
    )

    evento = Evento(
        turno_id=turno.id,
        operador=payload.operador.strip(),
        usuario_rol="supervisor",
        mensaje_original=mensaje_original,
        resumen_tecnico=resumen_tecnico,
        categoria=categoria,
        npt_minutos=npt_minutos,
        foto_url=payload.foto_url,
        hash_integridad=hash_integridad,
        embedding=embedding,
    )
    db.add(evento)

    created_alerta: Alerta | None = None
    alerta_data = ai_result.get("alerta")
    if alerta_data:
        created_alerta = Alerta(
            turno_id=turno.id,
            eje=alerta_data["eje"],
            severidad=alerta_data["severidad"],
            titulo=alerta_data["titulo"],
            descripcion=alerta_data["descripcion"],
        )
        db.add(created_alerta)

    await db.commit()
    await db.refresh(evento)
    if created_alerta:
        await db.refresh(created_alerta)

    return {
        "rol": "supervisor",
        "respuesta_chat": ai_result["respuesta_chat"],
        "resumen_tecnico": resumen_tecnico,
        "categoria": categoria,
        "npt_minutos": npt_minutos,
        "evento": _serialize_evento(evento),
        "alerta": _serialize_alerta(created_alerta) if created_alerta else None,
    }


@app.get("/api/dashboard/{turno_id}", dependencies=[Depends(verify_pin)])
async def dashboard(turno_id: int, db: AsyncSession = Depends(get_db)) -> dict:
    turno = await _get_turno_or_404(db, turno_id)

    eventos_res = await db.execute(
        select(Evento)
        .where(Evento.turno_id == turno.id)
        .order_by(Evento.created_at.desc(), Evento.id.desc())
    )
    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id)
        .order_by(Alerta.created_at.desc(), Alerta.id.desc())
    )

    eventos = list(eventos_res.scalars().all())
    alertas = list(alertas_res.scalars().all())

    npt_minutos = sum(ev.npt_minutos for ev in eventos)
    npt_usd = npt_minutos * NPT_USD_PER_MIN
    riesgo_global, riesgo_motivo = _compute_global_risk(alertas, eventos)

    return {
        "turno": _serialize_turno(turno),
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


@app.get("/api/handover-report/{turno_id}", dependencies=[Depends(verify_pin)])
async def handover_report(turno_id: int, db: AsyncSession = Depends(get_db)) -> dict:
    turno = await _get_turno_or_404(db, turno_id)

    eventos_res = await db.execute(
        select(Evento)
        .where(Evento.turno_id == turno.id)
        .order_by(Evento.created_at.asc(), Evento.id.asc())
    )
    alertas_res = await db.execute(
        select(Alerta)
        .where(Alerta.turno_id == turno.id)
        .order_by(Alerta.created_at.asc(), Alerta.id.asc())
    )

    eventos = list(eventos_res.scalars().all())
    alertas = list(alertas_res.scalars().all())

    npt_minutos = sum(ev.npt_minutos for ev in eventos)
    npt_usd = npt_minutos * NPT_USD_PER_MIN
    _riesgo_global, riesgo_motivo = _compute_global_risk(alertas, eventos)

    md = [
        f"# Parte de Relevo Gerencial — {turno.pozo}",
        "",
        f"- **Set de Fractura:** {turno.set_fractura}",
        f"- **Etapa Actual:** {turno.etapa_actual}",
        f"- **NPT Acumulado:** {npt_minutos} min (Impacto estimado: USD {npt_usd:,})",
        f"- **Estado Operativo y Riesgo:** {riesgo_motivo}",
        "",
        "## Alertas Activas",
    ]

    if alertas:
        for al in alertas:
            md.append(f"- **[{al.eje} | {al.severidad}] {al.titulo}**: {al.descripcion}")
    else:
        md.append("- Sin alertas activas en el turno.")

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
        md.append("- Sin eventos registrados en el turno.")

    report_body = "\n".join(md)
    report_hash = compute_hash(report_body)
    markdown = f"{report_body}\n\n---\n**Sello de Integridad del Parte (SHA-256):** `{report_hash}`\n"

    return {"markdown": markdown}


@app.post("/api/seed-demo", dependencies=[Depends(verify_pin)])
async def seed_demo(db: AsyncSession = Depends(get_db)) -> dict:
    sops_path = DATA_DIR / "sops_vaca_muerta.json"
    seed_path = DATA_DIR / "demo_seed.json"

    if not sops_path.exists() or not seed_path.exists():
        raise HTTPException(
            status_code=500,
            detail=f"No se encontraron archivos seed en {DATA_DIR}.",
        )

    sops_data = json.loads(sops_path.read_text(encoding="utf-8"))
    seed_data = json.loads(seed_path.read_text(encoding="utf-8"))

    await db.execute(text("TRUNCATE TABLE alertas, eventos, turnos, sops RESTART IDENTITY CASCADE;"))

    turno_data = seed_data["turno"]
    turno = Turno(
        pozo=turno_data["pozo"],
        set_fractura=turno_data["set_fractura"],
        etapa_actual=int(turno_data["etapa_actual"]),
        activo=True,
    )
    db.add(turno)
    await db.flush()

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

    eventos_data = seed_data.get("eventos", [])
    evento_embeddings = await asyncio.gather(
        *[
            get_embedding(f"{ev['categoria']} | {ev['resumen_tecnico']} | {ev['mensaje_original']}")
            for ev in eventos_data
        ]
    )
    for ev_item, emb in zip(eventos_data, evento_embeddings):
        categoria = _normalize_category(ev_item["categoria"])
        npt_minutos = int(ev_item.get("npt_minutos", 0))
        hash_integridad = compute_hash(
            f"{turno.id}|{ev_item['operador']}|{ev_item['mensaje_original']}|{ev_item['resumen_tecnico']}|{categoria}|{npt_minutos}"
        )
        db.add(
            Evento(
                turno_id=turno.id,
                operador=ev_item["operador"],
                usuario_rol=_normalize_role(ev_item.get("usuario_rol", "supervisor")),
                mensaje_original=ev_item["mensaje_original"],
                resumen_tecnico=ev_item["resumen_tecnico"],
                categoria=categoria,
                npt_minutos=npt_minutos,
                foto_url=ev_item.get("foto_url"),
                hash_integridad=hash_integridad,
                embedding=emb,
            )
        )

    alertas_data = seed_data.get("alertas", [])
    for al_item in alertas_data:
        db.add(
            Alerta(
                turno_id=turno.id,
                eje=_normalize_category(al_item["eje"]),
                severidad=_normalize_severity(al_item["severidad"]),
                titulo=al_item["titulo"],
                descripcion=al_item["descripcion"],
            )
        )

    await db.commit()

    return {
        "status": "ok",
        "turno_id": turno.id,
        "sops_cargados": len(sops_data),
        "eventos_cargados": len(eventos_data),
        "alertas_cargadas": len(alertas_data),
    }


@app.post("/api/telemetry/mock", dependencies=[Depends(verify_pin)])
async def telemetry_mock(payload: TelemetryMockRequest, db: AsyncSession = Depends(get_db)) -> dict:
    turno = await _get_turno_or_404(db, payload.turno_id)

    sensor_norm = payload.sensor.strip().lower()
    unidad_norm = payload.unidad.strip().lower()

    alerta: Alerta | None = None
    if ("viento" in sensor_norm or "wind" in sensor_norm or "anem" in sensor_norm or "km/h" in unidad_norm) and payload.valor > 55:
        alerta = Alerta(
            turno_id=turno.id,
            eje="HSE",
            severidad="ROJA",
            titulo=f"Alerta IoT: Viento sobre límite operativo ({payload.valor:g} {payload.unidad})",
            descripcion=(
                f"El sensor '{payload.sensor}' registró {payload.valor:g} {payload.unidad}, "
                "superando el límite SOP de 55 km/h para izaje y descarga de arena en tolva. "
                "Suspender maniobras de izaje de inmediato."
            ),
        )
    elif ("presion" in sensor_norm or "presión" in sensor_norm or "pressure" in sensor_norm or "psi" in unidad_norm) and payload.valor > 9500:
        alerta = Alerta(
            turno_id=turno.id,
            eje="ENERGIA",
            severidad="ROJA",
            titulo=f"Alerta IoT: Sobrepresión en manifold ({payload.valor:g} {payload.unidad})",
            descripcion=(
                f"El sensor '{payload.sensor}' registró {payload.valor:g} {payload.unidad}, "
                "superando el umbral de seguridad de 9.500 psi. Verificar válvulas de alivio, "
                "reducir régimen de bombeo y validar integridad del manifold."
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
