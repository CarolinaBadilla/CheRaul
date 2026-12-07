# 🛢️ Vaca Muerta Ops-Bridge (Edge IoT + IA)

**Sistema ciberfísico de detección temprana de desvíos operativos, logísticos y de seguridad (HSE) en operaciones de fractura hidráulica.**

---

## 🎯 El Problema
Durante las operaciones de completación en Vaca Muerta, el tiempo no productivo (**NPT**) cuesta miles de dólares por hora. Actualmente, la información crítica del turno queda aislada en **partes operativos en texto libre** (PDFs, reportes escritos) que no se cruzan en tiempo real con la telemetría física de locación ni con el estado de la cadena de suministro.

Un micro-desvío no detectado (ej. mayor consumo real de arena, demora de tolvas por barro en accesos o ráfagas de viento) provoca un efecto dominó que detiene el set de fractura o genera incidentes viales.

## 💡 La Solución
**Ops-Bridge** conecta el campo físico con un motor de Inteligencia Artificial para detectar contradicciones y riesgos cruzados antes de que ocurra una parada o incidente, integrando los tres ejes clave de la operación:

1. **⚡ Energía (E35 - Reconstrucción de Eventos):** Extrae entidades de los partes operativos mediante LLMs con salida estructurada, reconstruyendo la línea de tiempo real del pozo y cuantificando tiempos perdidos ocultos.
2. **🚚 Logística (L07 + L02 - Abastecimiento de Arena):** Cruza el consumo físico medido en el silo/tolva con el stock reportado y las demoras en ruta para alertar quiebres de stock con horas de anticipación.
3. **🦺 HSE (H02 + H17 - Prevención en Tiempo Real):** Detecta condiciones inseguras reportadas informalmente (fatiga, estado de caminos) y las valida contra sensores ambientales en locación (viento/temperatura).

---

## 🏗️ Arquitectura del Sistema

* **Edge Node (Electrónica / IoT):** Microcontrolador **ESP32** con sensor ultrasónico (`HC-SR04`) para medición continua del nivel de arena en silo, sensores ambientales/analógicos (viento y presión de línea), display OLED local y baliza física de alerta bidireccional.
* **Backend & Motor IA:** API en **Python (FastAPI)** integrada con **OpenRouter** (`DeepSeek / Gemini Flash`) utilizando *Structured Outputs* (JSON Schema estricto) + motor de reglas de correlación cruzada.
* **Frontend & Copiloto:** Dashboard operativo en tiempo real con alertas por eje y buscador semántico (RAG) sobre el historial de turnos.

---

## 📁 Estructura del Proyecto

* `backend/` — API FastAPI, motor de reglas y pipeline de extracción LLM
* `frontend/` — Dashboard web y visualización de alertas en vivo
* `data/` — Dataset de partes operativos simulados y esquemas JSON
* `infra/` — Infraestructura de despliegue

---

## 🚀 Inicio Rápido (Desarrollo)

```bash
# Clonar el repositorio
git clone [https://github.com/CarolinaBadilla/CheRaul.git](https://github.com/CarolinaBadilla/CheRaul.git)
cd vaca-muerta-ops-bridge

# Configurar variables de entorno
cp .env.example .env
# Agregar OPENROUTER_API_KEY en el archivo .env