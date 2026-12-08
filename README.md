# 🛢️ Che Raúl — Copiloto Operativo Inteligente para Vaca Muerta

**Asistente conversacional y motor de detección temprana de desvíos operativos, logísticos y de seguridad (HSE) para operaciones de fractura hidráulica.**

---

## 🎯 El Problema
En operaciones de completación en Vaca Muerta, el conocimiento crítico del turno suele quedar fragmentado entre **partes operativos formales** y comentarios informales que los supervisores intercambian de palabra durante el cambio de guardia. 

Cuando falta contexto técnico (ej. qué válvula específica se intervino, qué bomba levantó temperatura o cuánta arena real queda en tolva), se pierde trazabilidad entre turnos, se retrasan los relevos y aumentan los riesgos operativos y viales.

## 💡 La Solución: "Che Raúl"
**Che Raúl** es un copiloto de campo diseñado para capturar, estructurar y cruzar la información operativa en tiempo real mediante lenguaje natural (texto y dictado por voz):

1. **🎙️ Captura Conversacional con Contextualización Activa:** Los supervisores reportan novedades oralmente o por texto. Si el reporte es ambiguo (ej. *"cambiamos una válvula en el manifold"*), Che Raúl **repregunta automáticamente** para completar el dato crítico (*¿qué set de fractura?, ¿válvula de alta o baja?, ¿quedó purgada?*).
2. **🧠 Memoria Operativa y Consulta entre Turnos (RAG):** Cualquier supervisor entrante o ingeniero senior puede consultarle a Che Raúl qué ocurrió en el pozo, qué pasos se siguieron, qué piezas se intervinieron y qué procedimientos aplican.
3. **🚨 Alertas Cruzadas (Energía · Logística · HSE):** Analiza cada reporte en segundo plano para detectar micro-desvíos ocultos y disparar alertas preventivas (ej. quiebre de stock de arena por demora en ruta, o restricción de tránsito por viento/barro).
4. **📸 Evidencia Visual en Bitácora:** Permite adjuntar fotografías de campo (estado de caminos, manómetros, intervenciones) asociadas directamente al evento del turno.
5. **📡 Módulo IoT Ready (Arquitectura Extensible):** Endpoint preparado para ingestar telemetría de sensores de campo (presión, nivel de silo, viento) y cruzarla con los reportes humanos.

---

## 🏗️ Arquitectura y Stack Tecnológico (Low-Cost / High-Speed)

* **Frontend:** Next.js / React + Tailwind CSS (Chatbox con dictado por voz nativo vía Web Speech API, galería de fotos de turno y panel de alertas por eje).
* **Backend:** Python + FastAPI (gestión de sesiones, motor de reglas de alerta y endpoints REST para sensores).
* **Motor de IA (OpenRouter):**
  * **Extracción y Alertas en segundo plano:** `qwen/qwen3.7-flash` o `deepseek/deepseek-v4-flash` (costo ultra bajo, salida JSON estricta).
  * **Chat Conversacional y Contextualización:** `google/gemini-2.5-flash` (razonamiento rápido en español técnico y manejo de historial).
* **Base de Datos:** SQLite / PostgreSQL (bitácora de eventos, entidades estructuradas y evidencias).

---

## 📁 Estructura del Proyecto

```text
├── backend/           # API FastAPI, lógica de contextualización de Che Raúl y motor de alertas
├── frontend/          # Interfaz conversacional (voz/texto), subida de fotos y tablero de alertas
├── data/              # Procedimientos base (SOPs) y partes operativos de ejemplo
└── iot_mock/          # Esquema y simulador de payload para sensores electrónicos
```

---

## 🚀 Instalación y Uso

```bash
# 1. Clonar el repositorio
git clone [https://github.com/CarolinaBadilla/CheRaul.git](https://github.com/CarolinaBadilla/CheRaul.git)
cd CheRaul

# 2. Configurar variables de entorno
cp .env.example .env

# 3. Levantar Backend (FastAPI)
cd backend
pip install -r requirements.txt
uvicorn main:app --reload

# 4. Levantar Frontend
cd ../frontend
npm install
npm run dev
```

---

## 👥 Equipo
Desarrollado para el **Hackathon Oil & Gas (Energía · Logística · HSE)**.