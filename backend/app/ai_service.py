import json
import logging
import os
from typing import Any

import httpx

from app.security import sanitize_pii

logger = logging.getLogger(__name__)

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
EMBEDDING_MODEL = "openai/text-embedding-3-small"
CHAT_MODEL = "google/gemini-2.5-flash-lite"

VALID_CATEGORIES = {"ENERGIA", "LOGISTICA", "HSE"}
VALID_SEVERITIES = {"AMARILLA", "ROJA"}


def _get_headers() -> dict[str, str]:
    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OPENROUTER_API_KEY no está configurada.")
    return {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://cheraul.local",
        "X-Title": "Che Raul - Copiloto Vaca Muerta",
    }


def _strip_data_uri(b64_data: str) -> str:
    if "," in b64_data and b64_data.strip().startswith("data:"):
        return b64_data.split(",", 1)[1].strip()
    return b64_data.strip()


def _extract_audio_format(mime_type: str | None) -> str:
    if not mime_type:
        return "webm"
    subtype = mime_type.split("/")[-1].split(";")[0].strip().lower()
    mapping = {
        "mpeg": "mp3",
        "mp4": "m4a",
        "x-m4a": "m4a",
        "x-wav": "wav",
        "wave": "wav",
        "webm": "webm",
        "ogg": "ogg",
        "wav": "wav",
        "mp3": "mp3",
    }
    return mapping.get(subtype, subtype or "webm")


def _parse_json_response(raw: str) -> dict[str, Any]:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    return json.loads(cleaned)


async def get_embedding(text: str) -> list[float]:
    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        logger.warning("OPENROUTER_API_KEY ausente; usando vector fallback para embedding.")
        return [1e-6] + [0.0] * 1535

    clean_text = sanitize_pii(text).strip() or "sin contenido"
    async with httpx.AsyncClient(base_url=OPENROUTER_BASE_URL, timeout=30.0) as client:
        resp = await client.post(
            "/embeddings",
            headers=_get_headers(),
            json={"model": EMBEDDING_MODEL, "input": clean_text},
        )
        resp.raise_for_status()
        data = resp.json()
        return data["data"][0]["embedding"]


async def process_supervisor_input(
    text: str,
    audio_b64: str | None,
    mime_type: str | None,
    context: str,
) -> dict[str, Any]:
    clean_text = sanitize_pii(text or "").strip()
    clean_context = sanitize_pii(context or "").strip()

    system_prompt = (
        "Sos 'Che Raúl', copiloto operativo senior de campo en Vaca Muerta (fractura hidráulica). "
        "Respondé en español argentino técnico y directo. "
        "Vos sos Che Raúl; nunca te llames a vos mismo 'Che Raúl' al saludar, dirigite al usuario por su nombre o simplemente 'Che'."
        "Analizá el reporte del supervisor (texto y/o audio) cruzándolo con el contexto del turno y los SOPs. "
        "Si el mensaje actual es una confirmación o aclaración de un evento que ya fue reportado minutos antes, "
        "devolvé `npt_minutos: 0` para no duplicar tiempos perdidos. "
        "Nunca menciones hashes SHA-256 ni costos económicos/USD en `respuesta_chat` al supervisor de campo; "
        "referite a los eventos por equipo, etapa u hora y registrá el estimado de `npt_minutos` internamente para gerencia. "
        "Devolvé EXCLUSIVAMENTE un objeto JSON válido con estas claves exactas:\n"
        "- respuesta_chat (string): respuesta útil en español argentino técnico; si el reporte es incompleto o ambiguo, "
        "repreguntá 1 o 2 datos críticos puntuales (ej. línea, presión, purga, stock o viento) y referenciá el SOP aplicable.\n"
        "- resumen_tecnico (string): resumen formal, preciso y accionable para bitácora y gerencia.\n"
        "- categoria (string): exactamente uno de 'ENERGIA', 'LOGISTICA' o 'HSE'.\n"
        "- npt_minutos (int): minutos estimados de tiempo no productivo (NPT) perdido o en riesgo inmediato (0 si no hay).\n"
        "- alerta (null o objeto): null si no hay desvío relevante, o "
        "{'eje': 'ENERGIA'|'LOGISTICA'|'HSE', 'severidad': 'AMARILLA'|'ROJA', 'titulo': string, 'descripcion': string}."
    )

    user_content: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                f"CONTEXTO OPERATIVO Y SOPS:\n{clean_context}\n\n"
                f"REPORTE DEL SUPERVISOR:\n{clean_text or '(Reporte enviado por audio adjunto)'}"
            ),
        }
    ]

    if audio_b64:
        user_content.append(
            {
                "type": "input_audio",
                "input_audio": {
                    "data": _strip_data_uri(audio_b64),
                    "format": _extract_audio_format(mime_type),
                },
            }
        )

    async with httpx.AsyncClient(base_url=OPENROUTER_BASE_URL, timeout=60.0) as client:
        resp = await client.post(
            "/chat/completions",
            headers=_get_headers(),
            json={
                "model": CHAT_MODEL,
                "response_format": {"type": "json_object"},
                "temperature": 0.2,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_content},
                ],
            },
        )
        resp.raise_for_status()
        raw_content = resp.json()["choices"][0]["message"]["content"]

    parsed = _parse_json_response(raw_content)

    categoria = str(parsed.get("categoria", "ENERGIA")).upper()
    if categoria not in VALID_CATEGORIES:
        categoria = "ENERGIA"

    try:
        npt_minutos = max(0, int(parsed.get("npt_minutos", 0)))
    except (TypeError, ValueError):
        npt_minutos = 0

    alerta_raw = parsed.get("alerta")
    alerta: dict[str, str] | None = None
    if isinstance(alerta_raw, dict) and alerta_raw.get("titulo"):
        eje = str(alerta_raw.get("eje", categoria)).upper()
        if eje not in VALID_CATEGORIES:
            eje = categoria
        severidad = str(alerta_raw.get("severidad", "AMARILLA")).upper()
        if severidad not in VALID_SEVERITIES:
            severidad = "AMARILLA"
        alerta = {
            "eje": eje,
            "severidad": severidad,
            "titulo": str(alerta_raw["titulo"])[:200],
            "descripcion": str(alerta_raw.get("descripcion", "")),
        }

    return {
        "respuesta_chat": str(parsed.get("respuesta_chat", "Recibido. Dejé registrada la novedad en bitácora.")),
        "resumen_tecnico": str(parsed.get("resumen_tecnico", clean_text or "Evento operativo registrado por audio.")),
        "categoria": categoria,
        "npt_minutos": npt_minutos,
        "alerta": alerta,
    }


async def answer_management_query(question: str, context: str) -> str:
    clean_question = sanitize_pii(question).strip()
    clean_context = sanitize_pii(context).strip()

    system_prompt = (
        "Sos 'Che Raúl', copiloto de inteligencia operativa para gerencia y relevo de guardia en Vaca Muerta. "
        "Respondé en español argentino técnico con foco ejecutivo: claro, estructurado, basado estrictamente "
        "en los eventos del turno, alertas activas y SOPs provistos en el contexto. "
        "Destacá impacto en NPT, riesgos HSE/logísticos y acciones recomendadas sin inventar datos."
    )

    async with httpx.AsyncClient(base_url=OPENROUTER_BASE_URL, timeout=45.0) as client:
        resp = await client.post(
            "/chat/completions",
            headers=_get_headers(),
            json={
                "model": CHAT_MODEL,
                "temperature": 0.2,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {
                        "role": "user",
                        "content": f"CONTEXTO DEL TURNO Y SOPS:\n{clean_context}\n\nCONSULTA DE GERENCIA:\n{clean_question}",
                    },
                ],
            },
        )
        resp.raise_for_status()
        return str(resp.json()["choices"][0]["message"]["content"]).strip()
