"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Gauge,
  LogOut,
  MessageSquare,
  Printer,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wind,
  X,
} from "lucide-react";

import AudioRecorder from "@/components/AudioRecorder";
import BrandLogo from "@/components/BrandLogo";
import OfflineQueueBanner, {
  enqueueOfflineMessage,
} from "@/components/OfflineQueueBanner";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const SESSION_STORAGE_KEY = "cheraul_session";

type UserRole = "supervisor" | "gerencia";
type AxisCategory = "ENERGIA" | "LOGISTICA" | "HSE";
type MobileTab = "chat" | "bitacora" | "iot";

interface UserSession {
  operador: string;
  rol: UserRole;
  pin: string;
}

interface TurnoData {
  id: number;
  pozo: string;
  set_fractura: string;
  etapa_actual: number;
  activo: boolean;
  created_at: string | null;
}

interface EventoData {
  id: number;
  turno_id: number;
  operador: string;
  usuario_rol: string;
  mensaje_original: string;
  resumen_tecnico: string;
  categoria: AxisCategory;
  npt_minutos: number;
  foto_url: string | null;
  hash_integridad: string;
  created_at: string | null;
}

interface AlertaData {
  id: number;
  turno_id: number;
  eje: AxisCategory;
  severidad: "AMARILLA" | "ROJA";
  titulo: string;
  descripcion: string;
  created_at: string | null;
}

interface DashboardData {
  turno: TurnoData;
  kpis: {
    npt_minutos: number;
    npt_usd: number;
    riesgo_hse: "VERDE" | "AMARILLO" | "ROJO";
  };
  eventos: EventoData[];
  alertas: AlertaData[];
}

interface ChatMessage {
  id: string;
  sender: "user" | "assistant" | "system";
  author: string;
  text: string;
  fotoUrl?: string | null;
  categoria?: string;
  nptMinutos?: number;
  queued?: boolean;
  timestamp: string;
}

function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return `${API_URL}${url}`;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function HomePage() {
  const [session, setSession] = useState<UserSession | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Login form state
  const [loginName, setLoginName] = useState("Martín Pereyra");
  const [loginRole, setLoginRole] = useState<UserRole>("supervisor");
  const [loginPin, setLoginPin] = useState("1234");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  // App state
  const [activeTab, setActiveTab] = useState<MobileTab>("chat");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [axisFilter, setAxisFilter] = useState<"TODOS" | AxisCategory>("TODOS");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [reportSealHash, setReportSealHash] = useState<string | null>(null);
  const [printedAt, setPrintedAt] = useState<string>("");

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [pendingPhotoUrl, setPendingPhotoUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [queueVersion, setQueueVersion] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const turnoId = dashboard?.turno?.id ?? 1;

  const fetchDashboard = useCallback(
    async (pinValue: string, targetTurnoId = 1) => {
      try {
        const resp = await fetch(`${API_URL}/api/dashboard/${targetTurnoId}`, {
          headers: { "X-Demo-Pin": pinValue },
        });
        if (resp.status === 401) {
          setStatusBanner("PIN inválido. Volvé a iniciar sesión.");
          return null;
        }
        if (!resp.ok) {
          return null;
        }
        const data: DashboardData = await resp.json();
        setDashboard(data);
        return data;
      } catch {
        return null;
      }
    },
    []
  );

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<UserSession>;
        if (parsed.operador && parsed.pin && (parsed.rol === "supervisor" || parsed.rol === "gerencia")) {
          const restored: UserSession = {
            operador: parsed.operador,
            rol: parsed.rol,
            pin: parsed.pin,
          };
          setSession(restored);
          setMessages([
            {
              id: "welcome",
              sender: "assistant",
              author: "Che Raúl",
              text:
                restored.rol === "gerencia"
                  ? `Hola ${restored.operador}. Estoy listo para consultas de relevo, KPIs de NPT y riesgos del turno.`
                  : `¿Cómo andás, ${restored.operador}? Reportame novedades por voz, texto o foto y las cruzamos con los SOPs del pad.`,
              timestamp: new Date().toISOString(),
            },
          ]);
          void fetchDashboard(restored.pin, 1);
        }
      }
    } catch {
      // Ignorar sesión corrupta
    } finally {
      setHydrated(true);
    }
  }, [fetchDashboard]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);

    const cleanName = loginName.trim();
    const cleanPin = loginPin.trim();
    if (!cleanName) {
      setLoginError("Ingresá tu nombre de operador.");
      return;
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      setLoginError("El PIN debe tener 4 dígitos.");
      return;
    }

    setLoginLoading(true);
    try {
      const resp = await fetch(`${API_URL}/api/dashboard/1`, {
        headers: { "X-Demo-Pin": cleanPin },
      });
      if (resp.status === 401) {
        setLoginError("PIN incorrecto. Verificá la clave de acceso.");
        setLoginLoading(false);
        return;
      }
      if (resp.ok) {
        const data: DashboardData = await resp.json();
        setDashboard(data);
      }
    } catch {
      // Permitir ingreso en modo offline si no hay señal
    }

    const nextSession: UserSession = {
      operador: cleanName,
      rol: loginRole,
      pin: cleanPin,
    };
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    setMessages([
      {
        id: "welcome",
        sender: "assistant",
        author: "Che Raúl",
        text:
          loginRole === "gerencia"
            ? `Buen turno, ${cleanName}. Consultame sobre el estado del pozo, NPT acumulado o alertas HSE/Logística.`
            : `Listo para copiar, ${cleanName}. Dictame por voz, escribí la novedad o adjuntá una foto del pad.`,
        timestamp: new Date().toISOString(),
      },
    ]);
    setLoginLoading(false);
  };

  const handleLogout = () => {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    setSession(null);
    setMessages([]);
    setPendingPhotoUrl(null);
  };

  const handleSeedDemo = async () => {
    if (!session) return;
    setBusyAction("seed");
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/seed-demo`, {
        method: "POST",
        headers: { "X-Demo-Pin": session.pin },
      });
      if (!resp.ok) {
        throw new Error("No se pudo cargar la demo.");
      }
      const result = await resp.json();
      const freshDashboard = await fetchDashboard(session.pin, result.turno_id ?? 1);
      const pozoLabel = freshDashboard?.turno
        ? `${freshDashboard.turno.pozo} (${freshDashboard.turno.set_fractura} · Etapa ${freshDashboard.turno.etapa_actual})`
        : "PAD-AGUADA-PICHANA-04 (SET-04 · Etapa 16)";
      setPendingPhotoUrl(null);
      setInputText("");
      setStatusBanner(`Escenario ${pozoLabel} cargado.`);
      setMessages([
        {
          id: `seed-${Date.now()}`,
          sender: "system",
          author: "Inicio de Turno",
          text: `Turno activo iniciado en ${pozoLabel}. Cargados ${result.sops_cargados} SOPs, ${result.eventos_cargados} eventos base y ${result.alertas_cargadas} alerta activa.`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch {
      setStatusBanner("Error al cargar datos demo. Revisá la conexión con el backend.");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintHandover = async () => {
    if (!session) return;
    setBusyAction("handover");
    setStatusBanner(null);
    try {
      const [freshDashboard, reportResp] = await Promise.all([
        fetchDashboard(session.pin, turnoId),
        fetch(`${API_URL}/api/handover-report/${turnoId}`, {
          headers: { "X-Demo-Pin": session.pin },
        }),
      ]);

      if (!freshDashboard && !dashboard) {
        throw new Error("No hay datos del turno para imprimir.");
      }

      if (reportResp.ok) {
        const data: { markdown: string } = await reportResp.json();
        const match = data.markdown.match(/Sello de Integridad del Parte \(SHA-256\):\*\*\s*`([^`]+)`/);
        setReportSealHash(match ? match[1] : null);
      } else {
        setReportSealHash(null);
      }

      setPrintedAt(
        new Date().toLocaleString("es-AR", {
          dateStyle: "short",
          timeStyle: "short",
        })
      );

      setTimeout(() => {
        window.print();
      }, 150);
    } catch {
      setStatusBanner("No se pudo preparar el Parte Gerencial. Cargá la demo primero.");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePhotoSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!session) return;
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingPhoto(true);
    setStatusBanner(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const resp = await fetch(`${API_URL}/api/upload-photo`, {
        method: "POST",
        headers: { "X-Demo-Pin": session.pin },
        body: formData,
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "Error al subir imagen." }));
        throw new Error(err.detail || "Error al subir imagen.");
      }
      const data: { foto_url: string } = await resp.json();
      setPendingPhotoUrl(data.foto_url);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "No se pudo subir la foto.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const sendChatPayload = async (
    textValue: string,
    audioB64: string | null = null,
    mimeType: string | null = null
  ) => {
    if (!session) return;
    const trimmed = textValue.trim();
    if (!trimmed && !audioB64) return;

    const attachedPhoto = pendingPhotoUrl;
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      author: session.operador,
      text: trimmed || "🎙️ Reporte de voz enviado",
      fotoUrl: attachedPhoto,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText("");
    setPendingPhotoUrl(null);

    const requestBody = {
      turno_id: turnoId,
      operador: session.operador,
      rol: session.rol,
      texto: trimmed,
      audio_b64: audioB64,
      mime_type: mimeType,
      foto_url: attachedPhoto,
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      enqueueOfflineMessage(requestBody);
      setQueueVersion((v) => v + 1);
      setMessages((prev) => [
        ...prev,
        {
          id: `queued-${Date.now()}`,
          sender: "system",
          author: "Cola Local",
          text: "Sin señal. El reporte quedó guardado en cola local y se enviará automáticamente al recuperar conectividad.",
          queued: true,
          timestamp: new Date().toISOString(),
        },
      ]);
      return;
    }

    setSendingChat(true);
    try {
      const resp = await fetch(`${API_URL}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-Pin": session.pin,
        },
        body: JSON.stringify(requestBody),
      });

      if (!resp.ok) {
        if (resp.status >= 500) {
          throw new Error("network_or_server_error");
        }
        const err = await resp.json().catch(() => ({ detail: "Error en el reporte." }));
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sender: "system",
            author: "Sistema",
            text: err.detail || "No se pudo procesar el mensaje.",
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      const data = await resp.json();
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          sender: "assistant",
          author: "Che Raúl",
          text: data.respuesta_chat,
          categoria: data.categoria,
          nptMinutos: data.npt_minutos,
          timestamp: new Date().toISOString(),
        },
      ]);

      await fetchDashboard(session.pin, turnoId);
    } catch {
      enqueueOfflineMessage(requestBody);
      setQueueVersion((v) => v + 1);
      setMessages((prev) => [
        ...prev,
        {
          id: `queued-${Date.now()}`,
          sender: "system",
          author: "Cola Local",
          text: "Falló la conexión con la base. Guardamos tu reporte localmente para sincronizarlo al volver la señal.",
          queued: true,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSendingChat(false);
    }
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendChatPayload(inputText);
  };

  const handleSimulateTelemetry = async (
    sensor: string,
    valor: number,
    unidad: string,
    actionKey: string
  ) => {
    if (!session) return;
    setBusyAction(actionKey);
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/telemetry/mock`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-Pin": session.pin,
        },
        body: JSON.stringify({
          turno_id: turnoId,
          sensor,
          valor,
          unidad,
        }),
      });
      if (!resp.ok) {
        throw new Error("Error al enviar telemetría.");
      }
      const result = await resp.json();
      await fetchDashboard(session.pin, turnoId);
      setStatusBanner(
        result.alerta_generada
          ? `Alerta IoT disparada: ${result.alerta.titulo}`
          : `Telemetría enviada (${valor} ${unidad}).`
      );
    } catch {
      setStatusBanner("No se pudo enviar telemetría IoT. Verificá que el turno esté cargado.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleOfflineSynced = useCallback(
    (count: number) => {
      if (!session) return;
      setStatusBanner(
        `Señal recuperada: se sincronizaron ${count} ${
          count === 1 ? "reporte" : "reportes"
        } de la cola local.`
      );
      void fetchDashboard(session.pin, turnoId);
    },
    [fetchDashboard, session, turnoId]
  );

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#06261E] text-[#9DB8AF]">
        Cargando Che, Raúl...
      </div>
    );
  }

  // Modal / Pantalla inicial de Login rápido
  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#06261E] p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#164D3E] bg-[#0B352A] p-6 shadow-2xl shadow-black/40">
          <div className="mb-5">
            <BrandLogo size="lg" />
            <div className="mt-4 rounded-xl border border-[#164D3E] bg-[#06261E]/75 px-3.5 py-3">
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#9DB8AF]">
                Pase de turno por pozo
              </p>
              <p className="mt-1 text-base font-bold leading-snug text-[#F5F3EA]">
                Un turno termina. La operación{" "}
                <span className="text-[#A3F700]">continúa.</span>
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#9DB8AF]">
                Nombre del Operador
              </label>
              <input
                type="text"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                placeholder="Ej. Martín Pereyra"
                className="w-full rounded-xl border border-[#164D3E] bg-[#06261E] px-3.5 py-2.5 text-sm text-[#F5F3EA] placeholder-[#9DB8AF]/60 outline-none focus:border-[#A3F700]"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#9DB8AF]">
                Rol de Guardia
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLoginRole("supervisor")}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition ${
                    loginRole === "supervisor"
                      ? "border-[#A3F700] bg-[#A3F700] text-[#06261E]"
                      : "border-[#164D3E] bg-[#06261E] text-[#9DB8AF] hover:border-[#A3F700]/50 hover:text-[#F5F3EA]"
                  }`}
                >
                  Supervisor Campo
                </button>
                <button
                  type="button"
                  onClick={() => setLoginRole("gerencia")}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition ${
                    loginRole === "gerencia"
                      ? "border-[#A3F700] bg-[#A3F700] text-[#06261E]"
                      : "border-[#164D3E] bg-[#06261E] text-[#9DB8AF] hover:border-[#A3F700]/50 hover:text-[#F5F3EA]"
                  }`}
                >
                  Gerencia
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#9DB8AF]">
                PIN de Acceso (4 dígitos)
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={loginPin}
                onChange={(e) => setLoginPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="1234"
                className="w-full rounded-xl border border-[#164D3E] bg-[#06261E] px-3.5 py-2.5 font-mono text-base tracking-[0.4em] text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                required
              />
            </div>

            {loginError && (
              <p className="rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3F700] py-3 text-sm font-extrabold text-[#06261E] shadow-lg shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] disabled:opacity-50"
            >
              {loginLoading ? "Validando acceso..." : "Ingresar al Turno"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  const nptMinutos = dashboard?.kpis.npt_minutos ?? 0;
  const nptUsd = dashboard?.kpis.npt_usd ?? 0;
  const riesgoHse = dashboard?.kpis.riesgo_hse ?? "VERDE";

  const hseBadge =
    riesgoHse === "ROJO"
      ? {
          dot: "bg-red-500 animate-ping",
          solid: "bg-red-500",
          text: "text-red-300",
          border: "border-red-500/45 bg-red-500/15",
          label: "ROJO · CRÍTICO",
        }
      : riesgoHse === "AMARILLO"
      ? {
          dot: "bg-amber-400",
          solid: "bg-amber-400",
          text: "text-amber-300",
          border: "border-amber-400/45 bg-amber-500/15",
          label: "AMARILLO · PRECAUCIÓN",
        }
      : {
          dot: "bg-[#A3F700]",
          solid: "bg-[#A3F700]",
          text: "text-[#A3F700]",
          border: "border-[#A3F700]/40 bg-[#A3F700]/10",
          label: "VERDE · CONTROLADO",
        };

  const filteredAlerts = (dashboard?.alertas ?? []).filter(
    (al) => axisFilter === "TODOS" || al.eje === axisFilter
  );

  const eventos = dashboard?.eventos ?? [];
  const chronologicalEventos = [...eventos].reverse();

  return (
    <>
      <div className="flex min-h-screen flex-col bg-[#06261E] text-[#F5F3EA] pb-20 print:hidden lg:pb-0">
      {/* Header + Barra KPI */}
      <header className="sticky top-0 z-30 border-b border-[#164D3E] bg-[#06261E]/95 backdrop-blur">
        <div className="mx-auto max-w-[1400px] px-3 py-3 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col">
              <BrandLogo
                size="sm"
                subtitle="Pase de turno por pozo · Vaca Muerta Ops"
              />
              {dashboard?.turno && (
                <p className="mt-1 pl-[3.1rem] text-[11px] font-medium text-[#A3F700]/90">
                  {dashboard.turno.pozo} · {dashboard.turno.set_fractura} · Etapa{" "}
                  {dashboard.turno.etapa_actual}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#A3F700] px-3 py-1.5 text-xs font-extrabold text-[#06261E] shadow-sm shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5" />
                {busyAction === "seed" ? "Cargando..." : "Cargar Demo"}
              </button>

              <button
                type="button"
                onClick={handlePrintHandover}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#164D3E] bg-[#0B352A] px-2.5 py-1.5 text-xs font-semibold text-[#F5F3EA] transition hover:border-[#A3F700]/60 hover:text-[#A3F700] disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                {busyAction === "handover" ? "Preparando PDF..." : "Parte Gerencial"}
              </button>

              <button
                type="button"
                onClick={handleLogout}
                title="Cambiar operador"
                className="inline-flex items-center gap-1 rounded-lg border border-[#164D3E] bg-[#0B352A] px-2.5 py-1.5 text-xs text-[#9DB8AF] transition hover:border-[#A3F700]/40 hover:text-[#F5F3EA]"
              >
                <span className="hidden max-w-[110px] truncate sm:inline">
                  {session.operador}
                </span>
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Estado de Salud del Turno */}
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="flex items-center justify-between rounded-xl border border-[#164D3E] bg-[#0B352A] px-3 py-2.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#9DB8AF]">
                  NPT Detectado / En Riesgo
                </p>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-base font-bold text-[#F5F3EA] sm:text-lg">
                    {nptMinutos} min
                  </span>
                  <span className="font-mono text-xs font-bold text-[#A3F700]">
                    USD {nptUsd.toLocaleString("es-AR")}
                  </span>
                </div>
              </div>
              <Clock className="h-5 w-5 shrink-0 text-[#9DB8AF]" />
            </div>

            <div
              className={`flex items-center justify-between rounded-xl border px-3 py-2.5 ${hseBadge.border}`}
            >
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#9DB8AF]">
                  Índice de Riesgo HSE
                </p>
                <div className="mt-0.5 flex items-center gap-2">
                  <span className="relative flex h-2.5 w-2.5">
                    <span
                      className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${hseBadge.dot}`}
                    />
                    <span
                      className={`relative inline-flex h-2.5 w-2.5 rounded-full ${hseBadge.solid}`}
                    />
                  </span>
                  <span className={`text-xs font-bold sm:text-sm ${hseBadge.text}`}>
                    {hseBadge.label}
                  </span>
                </div>
              </div>
              {riesgoHse === "VERDE" ? (
                <ShieldCheck className="h-5 w-5 shrink-0 text-[#A3F700]" />
              ) : (
                <ShieldAlert className={`h-5 w-5 shrink-0 ${hseBadge.text}`} />
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Banner Cola Offline */}
      <OfflineQueueBanner
        apiUrl={API_URL}
        demoPin={session.pin}
        queueVersion={queueVersion}
        onSynced={handleOfflineSynced}
      />

      {/* Toast / Status inline */}
      {statusBanner && (
        <div className="border-b border-[#A3F700]/25 bg-[#A3F700]/10 px-4 py-2 text-xs text-[#F5F3EA]">
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#A3F700]" />
              {statusBanner}
            </span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="text-[#9DB8AF] hover:text-[#F5F3EA]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Contenido principal: Tabs en móvil, 3 columnas en desktop (IoT compacto a la derecha) */}
      <main className="mx-auto grid w-full max-w-[1400px] flex-1 grid-cols-1 gap-4 p-3 sm:p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_225px]">
        {/* TAB 1: Chat Che, Raúl */}
        <section
          className={`flex h-[calc(100vh-17.5rem)] min-h-[460px] flex-col rounded-2xl border border-[#164D3E] bg-[#0B352A] lg:h-[calc(100vh-13.5rem)] ${
            activeTab === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="flex items-center justify-between border-b border-[#164D3E] px-4 py-3">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#A3F700]" />
              <h2 className="text-sm font-bold text-[#F5F3EA]">Chat &quot;Che, Raúl&quot;</h2>
            </div>
            <span className="rounded-full border border-[#A3F700]/40 bg-[#A3F700]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#A3F700]">
              {session.rol === "gerencia" ? "Modo Gerencia" : "Modo Supervisor"}
            </span>
          </div>

          {/* Historial */}
          <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.sender === "user"
                    ? "items-end"
                    : msg.sender === "system"
                    ? "items-center"
                    : "items-start"
                }`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    msg.sender === "user"
                      ? "rounded-br-sm bg-[#F5F3EA] text-[#06261E] shadow-sm"
                      : msg.sender === "system"
                      ? "border border-[#A3F700]/30 bg-[#06261E]/80 text-xs text-[#9DB8AF]"
                      : "rounded-bl-sm border border-[#164D3E] bg-[#06261E] text-[#F5F3EA]"
                  }`}
                >
                  <div
                    className={`mb-1 flex items-center justify-between gap-3 text-[10px] ${
                      msg.sender === "user" ? "text-[#06261E]/70" : "text-[#9DB8AF]"
                    }`}
                  >
                    <span className="font-bold">{msg.author}</span>
                    <span>{formatTime(msg.timestamp)}</span>
                  </div>

                  <p className="whitespace-pre-wrap">{msg.text}</p>

                  {msg.fotoUrl && (
                    <a
                      href={resolveMediaUrl(msg.fotoUrl) || "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 block overflow-hidden rounded-xl border border-[#164D3E]"
                    >
                      <img
                        src={resolveMediaUrl(msg.fotoUrl) || ""}
                        alt="Evidencia adjunta"
                        className="max-h-40 w-full object-cover"
                      />
                    </a>
                  )}

                  {(msg.categoria || (msg.nptMinutos ?? 0) > 0) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.categoria && (
                        <span className="rounded-md bg-[#A3F700]/15 px-2 py-0.5 text-[10px] font-bold text-[#A3F700]">
                          {msg.categoria}
                        </span>
                      )}
                      {(msg.nptMinutos ?? 0) > 0 && (
                        <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          NPT {msg.nptMinutos} min
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {sendingChat && (
              <div className="flex items-start">
                <div className="rounded-2xl border border-[#164D3E] bg-[#06261E] px-3.5 py-2.5 text-xs text-[#A3F700]">
                  Che, Raúl está analizando el reporte contra los SOPs...
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Preview de foto adjunta */}
          {pendingPhotoUrl && (
            <div className="flex items-center justify-between border-t border-[#164D3E] bg-[#06261E]/85 px-3.5 py-2">
              <div className="flex items-center gap-2.5">
                <img
                  src={resolveMediaUrl(pendingPhotoUrl) || ""}
                  alt="Vista previa"
                  className="h-10 w-10 rounded-lg border border-[#164D3E] object-cover"
                />
                <span className="text-xs font-medium text-[#A3F700]">
                  Foto lista para adjuntar al reporte
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingPhotoUrl(null)}
                className="rounded-lg p-1 text-[#9DB8AF] hover:bg-[#0B352A] hover:text-[#F5F3EA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Barra de entrada */}
          <form
            onSubmit={handleChatSubmit}
            className="flex items-center gap-2 border-t border-[#164D3E] p-3"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={handlePhotoSelected}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingPhoto || sendingChat}
              title="Adjuntar foto de campo"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#164D3E] bg-[#06261E] text-[#F5F3EA] transition hover:border-[#A3F700] hover:text-[#A3F700] disabled:opacity-50"
            >
              <Camera className={`h-5 w-5 ${uploadingPhoto ? "animate-pulse text-[#A3F700]" : ""}`} />
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                session.rol === "gerencia"
                  ? "Consultá estado del turno o NPT..."
                  : "Reportá novedad en el pozo..."
              }
              disabled={sendingChat}
              className="h-12 flex-1 rounded-xl border border-[#164D3E] bg-[#06261E] px-3.5 text-sm text-[#F5F3EA] placeholder-[#9DB8AF]/70 outline-none focus:border-[#A3F700]"
            />

            {(inputText.trim() || session.rol === "gerencia") && (
              <button
                type="submit"
                disabled={sendingChat || !inputText.trim()}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#A3F700] text-[#06261E] shadow-lg shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] disabled:opacity-40"
                aria-label="Enviar mensaje"
              >
                <Send className="h-5 w-5" />
              </button>
            )}

            {session.rol === "supervisor" && (
              <AudioRecorder
                disabled={sendingChat}
                onAudioReady={(b64, mimeType) => void sendChatPayload("", b64, mimeType)}
              />
            )}
          </form>
        </section>

        {/* TAB 2: Alertas & Bitácora */}
        <section
          className={`flex flex-col gap-4 lg:h-[calc(100vh-13.5rem)] lg:overflow-y-auto lg:pr-1 ${
            activeTab === "bitacora" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Alertas activas */}
          <div className="rounded-2xl border border-[#164D3E] bg-[#0B352A] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#A3F700]" />
                <h2 className="text-sm font-bold text-[#F5F3EA]">
                  Alertas Activas ({filteredAlerts.length})
                </h2>
              </div>
              <div className="flex flex-wrap gap-1">
                {(["TODOS", "ENERGIA", "LOGISTICA", "HSE"] as const).map((axis) => (
                  <button
                    key={axis}
                    type="button"
                    onClick={() => setAxisFilter(axis)}
                    className={`rounded-lg px-2 py-1 text-[10px] font-bold transition ${
                      axisFilter === axis
                        ? "bg-[#A3F700] text-[#06261E]"
                        : "border border-[#164D3E] bg-[#06261E] text-[#9DB8AF] hover:text-[#F5F3EA]"
                    }`}
                  >
                    {axis}
                  </button>
                ))}
              </div>
            </div>

            {filteredAlerts.length === 0 ? (
              <p className="rounded-xl border border-[#164D3E] bg-[#06261E] px-3 py-4 text-center text-xs text-[#9DB8AF]">
                Sin alertas activas para el filtro seleccionado.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredAlerts.map((al) => (
                  <article
                    key={al.id}
                    className={`rounded-xl border p-3 ${
                      al.severidad === "ROJA"
                        ? "border-red-500/45 bg-red-500/15"
                        : "border-amber-400/40 bg-amber-500/15"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="rounded-md bg-[#06261E]/80 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#F5F3EA]">
                        {al.eje}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase ${
                          al.severidad === "ROJA" ? "text-red-300" : "text-amber-300"
                        }`}
                      >
                        {al.severidad} · {formatTime(al.created_at)}
                      </span>
                    </div>
                    <h3 className="text-xs font-bold text-[#F5F3EA]">{al.titulo}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#F5F3EA]/85">
                      {al.descripcion}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Bitácora cronológica */}
          <div className="flex-1 rounded-2xl border border-[#164D3E] bg-[#0B352A] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F5F3EA]">
                Bitácora del Turno ({eventos.length})
              </h2>
              <span className="text-[11px] text-[#9DB8AF]">Trazabilidad SHA-256</span>
            </div>

            {eventos.length === 0 ? (
              <div className="rounded-xl border border-[#164D3E] bg-[#06261E] px-4 py-6 text-center">
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#9DB8AF]">
                  Pase de turno por pozo
                </p>
                <p className="mt-1 text-sm font-bold text-[#F5F3EA]">
                  Un turno termina. La operación{" "}
                  <span className="text-[#A3F700]">continúa.</span>
                </p>
                <p className="mt-2 text-xs text-[#9DB8AF]">
                  Presioná &quot;Cargar Demo&quot; o enviá un reporte para iniciar la bitácora.
                </p>
              </div>
            ) : (
              <ol className="relative space-y-3 border-l border-[#164D3E] pl-4">
                {eventos.map((ev) => (
                  <li
                    key={ev.id}
                    className="relative rounded-xl border border-[#164D3E] bg-[#06261E] p-3"
                  >
                    <span className="absolute -left-[21px] top-4 h-2.5 w-2.5 rounded-full bg-[#A3F700] ring-4 ring-[#0B352A]" />
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-[#A3F700]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#A3F700]">
                          {ev.categoria}
                        </span>
                        <span className="text-xs font-bold text-[#F5F3EA]">
                          {ev.operador}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#9DB8AF]">
                        {formatTime(ev.created_at)}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-[#F5F3EA]/90">
                      {ev.resumen_tecnico}
                    </p>

                    {ev.foto_url && (
                      <a
                        href={resolveMediaUrl(ev.foto_url) || "#"}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 block overflow-hidden rounded-lg border border-[#164D3E]"
                      >
                        <img
                          src={resolveMediaUrl(ev.foto_url) || ""}
                          alt={`Evidencia evento ${ev.id}`}
                          className="max-h-32 w-full object-cover"
                        />
                      </a>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-md border border-[#164D3E] bg-[#0B352A] px-2 py-0.5 font-mono text-[10px] text-[#9DB8AF]">
                        #{ev.hash_integridad}
                      </span>
                      {ev.npt_minutos > 0 && (
                        <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          NPT {ev.npt_minutos} min
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>

        {/* TAB 3: Simulador IoT (columna compacta en desktop) */}
        <aside
          className={`flex flex-col gap-2.5 rounded-2xl border border-[#164D3E] bg-[#0B352A] p-3 lg:h-fit ${
            activeTab === "iot" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="flex items-center gap-2 border-b border-[#164D3E] pb-2.5">
            <Cpu className="h-4 w-4 shrink-0 text-[#A3F700]" />
            <div>
              <h2 className="text-xs font-bold text-[#F5F3EA]">Simulador IoT</h2>
              <p className="text-[10px] text-[#9DB8AF]">Telemetría en vivo</p>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void handleSimulateTelemetry(
                  "Anemómetro Pad-04",
                  68,
                  "km/h",
                  "iot-wind"
                )
              }
              className="flex w-full items-start justify-between gap-2 rounded-xl border border-[#164D3E] bg-[#06261E] p-2.5 text-left transition hover:border-[#A3F700]/60 hover:bg-[#06261E]/80 disabled:opacity-50"
            >
              <div>
                <p className="text-[11px] font-bold leading-snug text-[#F5F3EA]">
                  Ráfaga Viento 68 km/h
                </p>
                <p className="mt-0.5 text-[10px] text-[#9DB8AF]">
                  SOP &gt; 55 km/h · HSE Roja
                </p>
              </div>
              <Wind className="mt-0.5 h-4 w-4 shrink-0 text-[#A3F700]" />
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void handleSimulateTelemetry(
                  "Manifold Alta Presión SET-04",
                  9800,
                  "psi",
                  "iot-pressure"
                )
              }
              className="flex w-full items-start justify-between gap-2 rounded-xl border border-[#164D3E] bg-[#06261E] p-2.5 text-left transition hover:border-[#A3F700]/60 hover:bg-[#06261E]/80 disabled:opacity-50"
            >
              <div>
                <p className="text-[11px] font-bold leading-snug text-[#F5F3EA]">
                  Pico Presión 9800 psi
                </p>
                <p className="mt-0.5 text-[10px] text-[#9DB8AF]">
                  Umbral &gt; 9500 psi · Energía
                </p>
              </div>
              <Gauge className="mt-0.5 h-4 w-4 shrink-0 text-[#A3F700]" />
            </button>
          </div>

          <div className="rounded-xl border border-[#164D3E] bg-[#06261E]/70 p-2.5 text-[10px] leading-relaxed text-[#9DB8AF]">
            Dispara <code className="text-[#A3F700]">/api/telemetry/mock</code> y actualiza el semáforo HSE al instante.
          </div>
        </aside>
      </main>

      {/* Navegación inferior fija en móvil */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#164D3E] bg-[#06261E]/95 backdrop-blur lg:hidden">
        <div className="grid grid-cols-3">
          <button
            type="button"
            onClick={() => setActiveTab("chat")}
            className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-bold transition ${
              activeTab === "chat" ? "text-[#A3F700]" : "text-[#9DB8AF]"
            }`}
          >
            <MessageSquare className="h-5 w-5" />
            <span>Chat</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("bitacora")}
            className={`relative flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-bold transition ${
              activeTab === "bitacora" ? "text-[#A3F700]" : "text-[#9DB8AF]"
            }`}
          >
            <div className="relative">
              <AlertTriangle className="h-5 w-5" />
              {(dashboard?.alertas.length ?? 0) > 0 && (
                <span className="absolute -right-2 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-[#A3F700] px-1 text-[9px] font-extrabold text-[#06261E]">
                  {dashboard?.alertas.length}
                </span>
              )}
            </div>
            <span>Alertas &amp; Bitácora</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("iot")}
            className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-bold transition ${
              activeTab === "iot" ? "text-[#A3F700]" : "text-[#9DB8AF]"
            }`}
          >
            <Cpu className="h-5 w-5" />
            <span>IoT</span>
          </button>
        </div>
      </nav>
      </div>

      {/* Vista imprimible limpia del Parte Gerencial (solo visible al imprimir / Guardar como PDF) */}
      <article className="hidden bg-white text-zinc-900 print:block">
        <header className="border-b-2 border-[#06261E] pb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <BrandLogo
                size="md"
                variant="light"
                subtitle="Pase de turno por pozo · Vaca Muerta Ops"
              />
              <h1 className="mt-3 text-xl font-bold text-[#06261E]">
                Parte de Relevo Gerencial
              </h1>
              <p className="mt-0.5 text-sm text-zinc-600">
                {dashboard?.turno
                  ? `Pozo: ${dashboard.turno.pozo} · Set: ${dashboard.turno.set_fractura} · Etapa Actual: ${dashboard.turno.etapa_actual}`
                  : `Turno #${turnoId}`}
              </p>
            </div>
            <div className="text-right text-xs text-zinc-600">
              <p>
                <span className="font-semibold text-zinc-800">Emitido por:</span>{" "}
                {session.operador} ({session.rol === "gerencia" ? "Gerencia" : "Supervisor Campo"})
              </p>
              <p className="mt-0.5">
                <span className="font-semibold text-zinc-800">Fecha/Hora:</span>{" "}
                {printedAt || new Date().toLocaleString("es-AR")}
              </p>
            </div>
          </div>
        </header>

        {/* Tabla de KPIs */}
        <section className="mt-5">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-500">
            Resumen Ejecutivo y KPIs del Turno
          </h2>
          <table className="w-full border-collapse border border-zinc-300 text-sm">
            <thead>
              <tr className="bg-[#F5F3EA] text-left text-xs uppercase text-[#06261E]">
                <th className="border border-zinc-300 px-3 py-2">NPT Acumulado</th>
                <th className="border border-zinc-300 px-3 py-2">Impacto Estimado</th>
                <th className="border border-zinc-300 px-3 py-2">Índice de Riesgo HSE</th>
                <th className="border border-zinc-300 px-3 py-2">Eventos</th>
                <th className="border border-zinc-300 px-3 py-2">Alertas Activas</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-zinc-300 px-3 py-2 font-bold text-zinc-900">
                  {nptMinutos} min
                </td>
                <td className="border border-zinc-300 px-3 py-2 font-mono font-bold text-[#06261E]">
                  USD {nptUsd.toLocaleString("es-AR")}
                </td>
                <td className="border border-zinc-300 px-3 py-2 font-bold">
                  <span
                    className={`inline-block rounded px-2 py-0.5 text-xs ${
                      riesgoHse === "ROJO"
                        ? "bg-red-100 text-red-800"
                        : riesgoHse === "AMARILLO"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-[#A3F700]/35 text-[#06261E]"
                    }`}
                  >
                    {riesgoHse}
                  </span>
                </td>
                <td className="border border-zinc-300 px-3 py-2">{chronologicalEventos.length}</td>
                <td className="border border-zinc-300 px-3 py-2">
                  {dashboard?.alertas.length ?? 0}
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        {/* Alertas Activas */}
        <section className="mt-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-500">
            Alertas Activas ({dashboard?.alertas.length ?? 0})
          </h2>
          {(dashboard?.alertas.length ?? 0) === 0 ? (
            <p className="rounded border border-zinc-200 p-3 text-xs text-zinc-600">
              Sin alertas activas registradas durante el turno.
            </p>
          ) : (
            <div className="space-y-2">
              {(dashboard?.alertas ?? []).map((al) => (
                <div
                  key={al.id}
                  className={`break-inside-avoid rounded border p-3 ${
                    al.severidad === "ROJA"
                      ? "border-red-300 bg-red-50"
                      : "border-amber-300 bg-amber-50"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-zinc-900">
                      [{al.eje}] {al.titulo}
                    </span>
                    <span
                      className={
                        al.severidad === "ROJA" ? "text-red-700" : "text-amber-800"
                      }
                    >
                      {al.severidad} · {formatTime(al.created_at)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-700">
                    {al.descripcion}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Bitácora Cronológica con Hash SHA-256 y Fotos */}
        <section className="mt-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-500">
            Bitácora Cronológica y Evidencia Trazable
          </h2>
          {chronologicalEventos.length === 0 ? (
            <p className="rounded border border-zinc-200 p-3 text-xs text-zinc-600">
              Sin eventos registrados en el turno.
            </p>
          ) : (
            <div className="space-y-3">
              {chronologicalEventos.map((ev, index) => (
                <div
                  key={ev.id}
                  className="break-inside-avoid rounded border border-zinc-300 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 pb-1.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-zinc-900">#{index + 1}</span>
                      <span className="rounded bg-[#06261E] px-1.5 py-0.5 text-[10px] font-bold text-[#A3F700]">
                        {ev.categoria}
                      </span>
                      <span className="font-semibold text-zinc-800">{ev.operador}</span>
                      <span className="text-zinc-500">{formatTime(ev.created_at)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {ev.npt_minutos > 0 && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                          NPT: {ev.npt_minutos} min
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-zinc-600">
                        SHA-256: {ev.hash_integridad}
                      </span>
                    </div>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-800">
                    {ev.resumen_tecnico}
                  </p>
                  {ev.foto_url && (
                    <div className="mt-2.5">
                      <img
                        src={resolveMediaUrl(ev.foto_url) || ""}
                        alt={`Evidencia fotográfica evento ${ev.id}`}
                        className="max-h-52 rounded border border-zinc-300 object-contain"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Pie de Auditoría */}
        <footer className="mt-8 border-t border-zinc-300 pt-3 text-xs text-zinc-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Che, Raúl · Pase de turno por pozo · Un turno termina. La operación continúa.
            </span>
            {reportSealHash && (
              <span className="font-mono font-semibold text-[#06261E]">
                Sello de Integridad (SHA-256): {reportSealHash}
              </span>
            )}
          </div>
        </footer>
      </article>
    </>
  );
}
