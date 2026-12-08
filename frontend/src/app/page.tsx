"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  Gauge,
  HardHat,
  Info,
  LogOut,
  MessageSquare,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wind,
  X,
} from "lucide-react";

import AudioRecorder from "@/components/AudioRecorder";
import BrandLogo, { BrandIsotype } from "@/components/BrandLogo";
import OfflineQueueBanner, {
  enqueueOfflineMessage,
} from "@/components/OfflineQueueBanner";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const SESSION_STORAGE_KEY = "cheraul_session";

type ApiRole = "supervisor" | "gerencia";
type ProfileMode = "supervisor" | "relevo" | "gerencia";
type AxisCategory = "ENERGIA" | "LOGISTICA" | "HSE";
type MobileTab = "chat" | "bitacora" | "iot";

interface UserSession {
  operador: string;
  rol: ApiRole;
  profileMode: ProfileMode;
  cargo: string;
  cuadrilla: string;
  pin: string;
}

interface PresetProfile {
  id: string;
  operador: string;
  cargo: string;
  cuadrilla: string;
  profileMode: ProfileMode;
  rol: ApiRole;
  descripcion: string;
}

const PRESET_PROFILES: PresetProfile[] = [
  {
    id: "supervisor",
    operador: "Martín Pereyra",
    cargo: "Supervisor Campo (Saliente)",
    cuadrilla: "SET-04 · Turno Día",
    profileMode: "supervisor",
    rol: "supervisor",
    descripcion: "Reporta novedades de campo por voz, texto y foto contra SOPs.",
  },
  {
    id: "relevo",
    operador: "Facundo Ríos",
    cargo: "Operario Entrante (Relevo)",
    cuadrilla: "SET-04 · Turno Noche",
    profileMode: "relevo",
    rol: "gerencia",
    descripcion: "Consulta rápida de pase de turno con chips operativos antes de asumir.",
  },
  {
    id: "gerencia",
    operador: "Ing. Laura Méndez",
    cargo: "Gerencia / Company Man",
    cuadrilla: "Dirección Operaciones VM",
    profileMode: "gerencia",
    rol: "gerencia",
    descripcion: "Vista ejecutiva limpia (sin simulador IoT) enfocada en NPT y riesgos.",
  },
];

const RELEVO_CHIPS = [
  "¿Qué pasó en la última guardia?",
  "¿Quedaron alertas abiertas?",
  "¿Estado de bombas y arena?",
];

const GERENCIA_CHIPS = [
  "Resumen ejecutivo del turno",
  "Impacto acumulado de NPT",
  "Cumplimiento de SOPs y riesgos",
];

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
    riesgo_global?: "VERDE" | "AMARILLO" | "ROJO";
    riesgo_motivo?: string;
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

function getInitials(name: string): string {
  const cleaned = name
    .replace(/^(ing\.|lic\.|sr\.|sra\.)\s+/i, "")
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "OP";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function buildWelcomeMessage(user: UserSession): ChatMessage {
  let text = `Listo para copiar, ${user.operador}. Reportame novedades por voz, texto o foto y las cruzamos con los SOPs del pad.`;
  if (user.profileMode === "relevo") {
    text = `Bienvenido al relevo, ${user.operador}. Usá los accesos rápidos o preguntame qué pasó en la guardia saliente antes de tomar el set.`;
  } else if (user.profileMode === "gerencia") {
    text = `Buen día, ${user.operador}. Vista ejecutiva lista para consultar resumen del turno, impacto de NPT y estado de riesgos.`;
  }
  return {
    id: `welcome-${Date.now()}`,
    sender: "assistant",
    author: "Che, Raúl",
    text,
    timestamp: new Date().toISOString(),
  };
}

export default function HomePage() {
  const [session, setSession] = useState<UserSession | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Login form state
  const [loginName, setLoginName] = useState(PRESET_PROFILES[0].operador);
  const [loginMode, setLoginMode] = useState<ProfileMode>(PRESET_PROFILES[0].profileMode);
  const [loginCargo, setLoginCargo] = useState(PRESET_PROFILES[0].cargo);
  const [loginCuadrilla, setLoginCuadrilla] = useState(PRESET_PROFILES[0].cuadrilla);
  const [loginPin, setLoginPin] = useState("1234");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  // Profile Modal state
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCargo, setEditCargo] = useState("");
  const [editCuadrilla, setEditCuadrilla] = useState("");
  const [editMode, setEditMode] = useState<ProfileMode>("supervisor");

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
        if (parsed.operador && parsed.pin) {
          const restoredMode: ProfileMode =
            parsed.profileMode === "relevo" ||
            parsed.profileMode === "gerencia" ||
            parsed.profileMode === "supervisor"
              ? parsed.profileMode
              : parsed.rol === "gerencia"
              ? "gerencia"
              : "supervisor";
          const restored: UserSession = {
            operador: parsed.operador,
            rol: restoredMode === "supervisor" ? "supervisor" : "gerencia",
            profileMode: restoredMode,
            cargo:
              parsed.cargo ||
              (restoredMode === "gerencia"
                ? "Gerencia / Company Man"
                : restoredMode === "relevo"
                ? "Operario Entrante (Relevo)"
                : "Supervisor Campo (Saliente)"),
            cuadrilla: parsed.cuadrilla || "SET-04 · Turno Día",
            pin: parsed.pin,
          };
          setSession(restored);
          setMessages([buildWelcomeMessage(restored)]);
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

  const applySessionUpdate = (nextSession: UserSession, bannerText?: string) => {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    if (nextSession.profileMode === "gerencia" && activeTab === "iot") {
      setActiveTab("chat");
    }
    if (bannerText) {
      setStatusBanner(bannerText);
    }
  };

  const openProfileModal = () => {
    if (!session) return;
    setEditName(session.operador);
    setEditCargo(session.cargo);
    setEditCuadrilla(session.cuadrilla);
    setEditMode(session.profileMode);
    setShowProfileModal(true);
  };

  const handleSelectPresetInModal = (preset: PresetProfile) => {
    if (!session) return;
    const nextSession: UserSession = {
      operador: preset.operador,
      rol: preset.rol,
      profileMode: preset.profileMode,
      cargo: preset.cargo,
      cuadrilla: preset.cuadrilla,
      pin: session.pin,
    };
    applySessionUpdate(
      nextSession,
      `Perfil activo: ${preset.operador} · ${preset.cargo}`
    );
    setMessages((prev) => [
      ...prev,
      {
        id: `switch-${Date.now()}`,
        sender: "system",
        author: "Cambio de Perfil",
        text: `Ahora operás como ${preset.operador} (${preset.cargo} · ${preset.cuadrilla}).`,
        timestamp: new Date().toISOString(),
      },
    ]);
    setShowProfileModal(false);
  };

  const handleSaveManualProfile = (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    const cleanName = editName.trim();
    if (!cleanName) return;
    const cleanCargo =
      editCargo.trim() ||
      (editMode === "gerencia"
        ? "Gerencia / Company Man"
        : editMode === "relevo"
        ? "Operario Entrante (Relevo)"
        : "Supervisor Campo");
    const cleanCuadrilla = editCuadrilla.trim() || "SET-04";

    const nextSession: UserSession = {
      operador: cleanName,
      rol: editMode === "supervisor" ? "supervisor" : "gerencia",
      profileMode: editMode,
      cargo: cleanCargo,
      cuadrilla: cleanCuadrilla,
      pin: session.pin,
    };
    applySessionUpdate(
      nextSession,
      `Perfil actualizado: ${cleanName} · ${cleanCargo}`
    );
    setShowProfileModal(false);
  };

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
      rol: loginMode === "supervisor" ? "supervisor" : "gerencia",
      profileMode: loginMode,
      cargo: loginCargo.trim() || "Supervisor Campo",
      cuadrilla: loginCuadrilla.trim() || "SET-04 · Turno Día",
      pin: cleanPin,
    };
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    setMessages([buildWelcomeMessage(nextSession)]);
    setLoginLoading(false);
  };

  const handleLogout = () => {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    setShowProfileModal(false);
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
        const match = data.markdown.match(
          /Sello de Integridad del Parte \(SHA-256\):\*\*\s*`([^`]+)`/
        );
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
          author: "Che, Raúl",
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
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] text-slate-400">
        Cargando Che, Raúl...
      </div>
    );
  }

  // Pantalla inicial de ingreso con PIN y perfiles rápidos
  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#090D16] bg-[radial-gradient(ellipse_at_top,_rgba(163,247,0,0.08),_transparent_55%)] p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-6 shadow-2xl shadow-black/50 backdrop-blur-md">
          <div className="mb-5">
            <BrandLogo size="lg" />
            <div className="mt-4 rounded-xl border border-[#1F2937] bg-[#090D16]/85 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
                Pase de turno por pozo
              </p>
              <p className="mt-1 text-base font-bold leading-snug text-[#F5F3EA]">
                Un turno termina. La operación{" "}
                <span className="text-[#A3F700]">continúa.</span>
              </p>
            </div>
          </div>

          {/* Selección rápida de perfil */}
          <div className="mb-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Perfil rápido de demostración
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {PRESET_PROFILES.map((preset) => {
                const selected =
                  loginName === preset.operador && loginMode === preset.profileMode;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setLoginName(preset.operador);
                      setLoginMode(preset.profileMode);
                      setLoginCargo(preset.cargo);
                      setLoginCuadrilla(preset.cuadrilla);
                    }}
                    className={`rounded-xl border px-2 py-2 text-left transition ${
                      selected
                        ? "border-[#A3F700] bg-[#A3F700]/15 text-[#F5F3EA]"
                        : "border-[#1F2937] bg-[#090D16] text-slate-400 hover:border-slate-600 hover:text-[#F5F3EA]"
                    }`}
                  >
                    <p className="truncate text-[11px] font-bold">
                      {preset.operador.split(" ").slice(-1)[0]}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] opacity-80">
                      {preset.profileMode === "supervisor"
                        ? "Campo"
                        : preset.profileMode === "relevo"
                        ? "Relevo"
                        : "Gerencia"}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Nombre del Operador
              </label>
              <input
                type="text"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                placeholder="Ej. Martín Pereyra"
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 text-sm text-[#F5F3EA] placeholder-slate-500 outline-none transition focus:border-[#A3F700]"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                PIN de Acceso (4 dígitos)
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={loginPin}
                onChange={(e) => setLoginPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="1234"
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 font-mono text-base tracking-[0.4em] text-[#F5F3EA] outline-none transition focus:border-[#A3F700]"
                required
              />
            </div>

            {loginError && (
              <p className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3F700] py-3 text-sm font-extrabold text-[#090D16] shadow-lg shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] disabled:opacity-50"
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
  const riesgoGlobal = dashboard?.kpis.riesgo_global ?? dashboard?.kpis.riesgo_hse ?? "VERDE";
  const riesgoMotivo =
    dashboard?.kpis.riesgo_motivo ||
    (riesgoGlobal === "ROJO"
      ? "ROJO · ALERTA CRÍTICA ACTIVA"
      : riesgoGlobal === "AMARILLO"
      ? "AMARILLO · PRECAUCIÓN OPERATIVA"
      : "VERDE · OPERACIÓN NORMAL");

  const riskBadge =
    riesgoGlobal === "ROJO"
      ? {
          dot: "bg-red-500 animate-ping",
          solid: "bg-red-500",
          text: "text-red-300",
          border: "border-red-500/40 bg-red-500/10",
        }
      : riesgoGlobal === "AMARILLO"
      ? {
          dot: "bg-amber-400",
          solid: "bg-amber-400",
          text: "text-amber-300",
          border: "border-amber-400/40 bg-amber-500/10",
        }
      : {
          dot: "bg-[#A3F700]",
          solid: "bg-[#A3F700]",
          text: "text-[#A3F700]",
          border: "border-[#A3F700]/35 bg-[#A3F700]/10",
        };

  const isExecutiveView = session.profileMode === "gerencia";
  const quickChips =
    session.profileMode === "relevo"
      ? RELEVO_CHIPS
      : session.profileMode === "gerencia"
      ? GERENCIA_CHIPS
      : [];

  const modeBadgeLabel =
    session.profileMode === "gerencia"
      ? "Modo Gerencia"
      : session.profileMode === "relevo"
      ? "Modo Relevo"
      : "Modo Supervisor";

  const filteredAlerts = (dashboard?.alertas ?? []).filter(
    (al) => axisFilter === "TODOS" || al.eje === axisFilter
  );

  const eventos = dashboard?.eventos ?? [];
  const chronologicalEventos = [...eventos].reverse();

  return (
    <>
      <div className="flex min-h-screen flex-col bg-[#090D16] text-[#F5F3EA] pb-20 print:hidden lg:pb-0">
        {/* Header + Barra KPI */}
        <header className="sticky top-0 z-30 border-b border-[#1F2937] bg-[#090D16]/90 backdrop-blur-md">
          <div className="mx-auto max-w-[1440px] px-3 py-3 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col">
                <BrandLogo
                  size="sm"
                  subtitle="Pase de turno por pozo · Vaca Muerta Ops"
                />
                {dashboard?.turno && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-[3.1rem]">
                    <span className="inline-flex items-center rounded-md border border-[#1F2937] bg-[#111827] px-2 py-0.5 text-[11px] font-semibold text-[#F5F3EA]">
                      {dashboard.turno.pozo}
                    </span>
                    <span className="inline-flex items-center rounded-md border border-[#A3F700]/30 bg-[#A3F700]/10 px-2 py-0.5 text-[11px] font-bold text-[#A3F700]">
                      {dashboard.turno.set_fractura} · Etapa {dashboard.turno.etapa_actual}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3F700] px-3.5 py-2 text-xs font-extrabold text-[#090D16] shadow-md shadow-[#A3F700]/15 transition hover:bg-[#b5ff2e] disabled:opacity-50"
                >
                  <Database className="h-3.5 w-3.5" />
                  {busyAction === "seed" ? "Cargando..." : "Cargar Demo"}
                </button>

                <button
                  type="button"
                  onClick={handlePrintHandover}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F2937] bg-[#111827] px-3 py-2 text-xs font-semibold text-[#F5F3EA] transition hover:border-[#A3F700]/60 hover:text-[#A3F700] disabled:opacity-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  {busyAction === "handover" ? "Preparando PDF..." : "Parte Gerencial"}
                </button>

                {/* Botón de Usuario -> Modal de Perfiles y Edición */}
                <button
                  type="button"
                  onClick={openProfileModal}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#1F2937] bg-[#111827] py-1.5 pl-2 pr-2.5 text-left transition hover:border-[#A3F700]/60"
                  title="Cambiar perfil o editar operador"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#A3F700]/15 text-[11px] font-extrabold text-[#A3F700] ring-1 ring-[#A3F700]/30">
                    {getInitials(session.operador)}
                  </span>
                  <div className="hidden leading-tight sm:block">
                    <p className="max-w-[130px] truncate text-xs font-bold text-[#F5F3EA]">
                      {session.operador}
                    </p>
                    <p className="max-w-[130px] truncate text-[10px] text-slate-400">
                      {session.cargo}
                    </p>
                  </div>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>
              </div>
            </div>

            {/* Barra KPI Superior */}
            <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* KPI 1: NPT */}
              <div
                title="Tiempo No Productivo (equipo detenido) · Impacto estimado en USD"
                className="flex items-center justify-between gap-3 rounded-2xl border border-[#1F2937] bg-[#111827]/90 px-4 py-3 shadow-md shadow-black/20 backdrop-blur-sm"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                      NPT Detectado / En Riesgo
                    </p>
                    <Info className="h-3 w-3 shrink-0 text-slate-500" />
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                    <span className="text-xl font-extrabold tracking-tight text-[#F5F3EA]">
                      {nptMinutos} min
                    </span>
                    <span className="rounded-md bg-[#A3F700]/10 px-2 py-0.5 font-mono text-xs font-bold text-[#A3F700]">
                      USD {nptUsd.toLocaleString("es-AR")}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Tiempo No Productivo (equipo detenido) · Impacto estimado en USD
                  </p>
                </div>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#1F2937] bg-[#090D16]">
                  <Clock className="h-5 w-5 text-slate-400" />
                </div>
              </div>

              {/* KPI 2: Estado Operativo y Riesgo Global */}
              <div
                className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-md shadow-black/20 backdrop-blur-sm ${riskBadge.border}`}
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-300/80">
                    Estado Operativo y Riesgo
                  </p>
                  <div className="mt-1.5 flex items-center gap-2.5">
                    <span className="relative flex h-3 w-3 shrink-0">
                      <span
                        className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${riskBadge.dot}`}
                      />
                      <span
                        className={`relative inline-flex h-3 w-3 rounded-full ${riskBadge.solid}`}
                      />
                    </span>
                    <span className={`truncate text-sm font-extrabold sm:text-base ${riskBadge.text}`}>
                      {riesgoMotivo}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Evaluación global en tiempo real · HSE, Logística y Energía
                  </p>
                </div>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#090D16]/60">
                  {riesgoGlobal === "VERDE" ? (
                    <ShieldCheck className="h-5 w-5 text-[#A3F700]" />
                  ) : (
                    <ShieldAlert className={`h-5 w-5 ${riskBadge.text}`} />
                  )}
                </div>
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
          <div className="border-b border-[#A3F700]/20 bg-[#A3F700]/10 px-4 py-2 text-xs text-[#F5F3EA]">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#A3F700]" />
                {statusBanner}
              </span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="text-slate-400 hover:text-[#F5F3EA]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Contenido principal: 2 columnas limpias en Gerencia, 3 columnas en Supervisor/Relevo */}
        <main
          className={`mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-5 p-3 sm:p-5 ${
            isExecutiveView
              ? "lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"
              : "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_225px]"
          }`}
        >
          {/* TAB 1: Chat Che, Raúl */}
          <section
            className={`flex h-[calc(100vh-19rem)] min-h-[480px] flex-col rounded-2xl border border-[#1F2937] bg-[#111827]/90 shadow-xl shadow-black/25 backdrop-blur-sm lg:h-[calc(100vh-14.5rem)] ${
              activeTab === "chat" ? "flex" : "hidden lg:flex"
            }`}
          >
            <div className="flex items-center justify-between border-b border-[#1F2937] px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#090D16] ring-1 ring-[#1F2937]">
                  <MessageSquare className="h-4 w-4 text-[#A3F700]" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-[#F5F3EA]">Chat &quot;Che, Raúl&quot;</h2>
                  <p className="text-[11px] text-slate-400">{session.cuadrilla}</p>
                </div>
              </div>
              <span className="rounded-full border border-[#A3F700]/35 bg-[#A3F700]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#A3F700]">
                {modeBadgeLabel}
              </span>
            </div>

            {/* Historial con avatares e iniciales */}
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {messages.map((msg) => {
                if (msg.sender === "system") {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <div className="max-w-[92%] rounded-xl border border-[#1F2937] bg-[#090D16]/90 px-3.5 py-2 text-center text-xs text-slate-300">
                        <span className="font-semibold text-[#A3F700]">{msg.author}</span>
                        <span className="mx-1.5 text-slate-600">·</span>
                        <span>{msg.text}</span>
                      </div>
                    </div>
                  );
                }

                const isUser = msg.sender === "user";

                return (
                  <div
                    key={msg.id}
                    className={`flex items-end gap-2.5 ${
                      isUser ? "flex-row-reverse" : "flex-row"
                    }`}
                  >
                    {/* Avatar */}
                    {isUser ? (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#A3F700]/40 bg-[#A3F700]/15 text-[11px] font-extrabold text-[#A3F700]">
                        {getInitials(msg.author)}
                      </div>
                    ) : (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#1F2937] bg-[#090D16] p-1">
                        <BrandIsotype className="h-6 w-6" cutoutColor="#090D16" />
                      </div>
                    )}

                    {/* Burbuja */}
                    <div
                      className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                        isUser
                          ? "rounded-br-md bg-[#F5F3EA] text-[#090D16]"
                          : "rounded-bl-md border border-[#1F2937] bg-[#090D16]/95 text-[#F5F3EA]"
                      }`}
                    >
                      <div
                        className={`mb-1 flex items-center justify-between gap-4 text-[10px] ${
                          isUser ? "text-slate-600" : "text-slate-400"
                        }`}
                      >
                        <span className="font-bold">{msg.author}</span>
                        <span className="font-mono opacity-80">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>

                      <p className="whitespace-pre-wrap">{msg.text}</p>

                      {msg.fotoUrl && (
                        <a
                          href={resolveMediaUrl(msg.fotoUrl) || "#"}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2.5 block overflow-hidden rounded-xl border border-[#1F2937]"
                        >
                          <img
                            src={resolveMediaUrl(msg.fotoUrl) || ""}
                            alt="Evidencia adjunta"
                            className="max-h-44 w-full object-cover"
                          />
                        </a>
                      )}

                      {(msg.categoria || (msg.nptMinutos ?? 0) > 0) && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {msg.categoria && (
                            <span className="rounded-md border border-[#A3F700]/30 bg-[#A3F700]/10 px-2 py-0.5 text-[10px] font-bold text-[#A3F700]">
                              {msg.categoria}
                            </span>
                          )}
                          {(msg.nptMinutos ?? 0) > 0 && (
                            <span className="rounded-md bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                              NPT {msg.nptMinutos} min
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {sendingChat && (
                <div className="flex items-end gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#1F2937] bg-[#090D16] p-1">
                    <BrandIsotype className="h-6 w-6" cutoutColor="#090D16" />
                  </div>
                  <div className="rounded-2xl rounded-bl-md border border-[#1F2937] bg-[#090D16] px-4 py-2.5 text-xs text-[#A3F700]">
                    Che, Raúl está analizando el turno y los SOPs...
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Chips de consulta rápida para Relevo y Gerencia */}
            {quickChips.length > 0 && (
              <div className="border-t border-[#1F2937] bg-[#090D16]/60 px-3.5 py-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <Sparkles className="h-3 w-3 text-[#A3F700]" />
                  <span>
                    {session.profileMode === "relevo"
                      ? "Preguntas rápidas de relevo"
                      : "Consultas ejecutivas"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {quickChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={sendingChat}
                      onClick={() => void sendChatPayload(chip)}
                      className="rounded-full border border-[#1F2937] bg-[#111827] px-3 py-1.5 text-xs font-medium text-[#F5F3EA] transition hover:border-[#A3F700]/60 hover:text-[#A3F700] disabled:opacity-50"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Preview de foto adjunta */}
            {pendingPhotoUrl && (
              <div className="flex items-center justify-between border-t border-[#1F2937] bg-[#090D16]/90 px-3.5 py-2">
                <div className="flex items-center gap-2.5">
                  <img
                    src={resolveMediaUrl(pendingPhotoUrl) || ""}
                    alt="Vista previa"
                    className="h-10 w-10 rounded-lg border border-[#1F2937] object-cover"
                  />
                  <span className="text-xs font-medium text-[#A3F700]">
                    Foto lista para adjuntar al reporte
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingPhotoUrl(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-[#111827] hover:text-[#F5F3EA]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Barra de entrada */}
            <form
              onSubmit={handleChatSubmit}
              className="flex items-center gap-2 border-t border-[#1F2937] p-3"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handlePhotoSelected}
                className="hidden"
              />

              {session.profileMode === "supervisor" && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingPhoto || sendingChat}
                  title="Adjuntar foto de campo"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#1F2937] bg-[#090D16] text-[#F5F3EA] transition hover:border-[#A3F700] hover:text-[#A3F700] disabled:opacity-50"
                >
                  <Camera
                    className={`h-5 w-5 ${
                      uploadingPhoto ? "animate-pulse text-[#A3F700]" : ""
                    }`}
                  />
                </button>
              )}

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  session.profileMode === "gerencia"
                    ? "Consultá KPIs, NPT o riesgos del turno..."
                    : session.profileMode === "relevo"
                    ? "Preguntá sobre la guardia saliente antes de asumir..."
                    : "Reportá novedad en el pozo..."
                }
                disabled={sendingChat}
                className="h-12 flex-1 rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 text-sm text-[#F5F3EA] placeholder-slate-500 outline-none transition focus:border-[#A3F700]"
              />

              {(inputText.trim() || session.profileMode !== "supervisor") && (
                <button
                  type="submit"
                  disabled={sendingChat || !inputText.trim()}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#A3F700] text-[#090D16] shadow-lg shadow-[#A3F700]/15 transition hover:bg-[#b5ff2e] disabled:opacity-40"
                  aria-label="Enviar mensaje"
                >
                  <Send className="h-5 w-5" />
                </button>
              )}

              {session.profileMode === "supervisor" && (
                <AudioRecorder
                  disabled={sendingChat}
                  onAudioReady={(b64, mimeType) => void sendChatPayload("", b64, mimeType)}
                />
              )}
            </form>
          </section>

          {/* TAB 2: Alertas & Bitácora */}
          <section
            className={`flex flex-col gap-5 lg:h-[calc(100vh-14.5rem)] lg:overflow-y-auto lg:pr-1 ${
              activeTab === "bitacora" ? "flex" : "hidden lg:flex"
            }`}
          >
            {/* Alertas activas */}
            <div className="rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-4 shadow-xl shadow-black/20 backdrop-blur-sm">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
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
                      className={`rounded-lg px-2.5 py-1 text-[10px] font-bold transition ${
                        axisFilter === axis
                          ? "bg-[#A3F700] text-[#090D16]"
                          : "border border-[#1F2937] bg-[#090D16] text-slate-400 hover:text-[#F5F3EA]"
                      }`}
                    >
                      {axis}
                    </button>
                  ))}
                </div>
              </div>

              {filteredAlerts.length === 0 ? (
                <p className="rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-4 text-center text-xs text-slate-400">
                  Sin alertas activas para el filtro seleccionado.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {filteredAlerts.map((al) => (
                    <article
                      key={al.id}
                      className={`rounded-xl border p-3.5 ${
                        al.severidad === "ROJA"
                          ? "border-red-500/40 bg-red-500/10"
                          : "border-amber-400/35 bg-amber-500/10"
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="rounded-md bg-[#090D16]/85 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#F5F3EA]">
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
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        {al.descripcion}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </div>

            {/* Bitácora cronológica */}
            <div className="flex-1 rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-4 shadow-xl shadow-black/20 backdrop-blur-sm">
              <div className="mb-3.5 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#F5F3EA]">
                  Bitácora del Turno ({eventos.length})
                </h2>
                <span className="text-[11px] text-slate-400">Trazabilidad SHA-256</span>
              </div>

              {eventos.length === 0 ? (
                <div className="rounded-xl border border-[#1F2937] bg-[#090D16] px-4 py-6 text-center">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    Pase de turno por pozo
                  </p>
                  <p className="mt-1 text-sm font-bold text-[#F5F3EA]">
                    Un turno termina. La operación{" "}
                    <span className="text-[#A3F700]">continúa.</span>
                  </p>
                  <p className="mt-2 text-xs text-slate-400">
                    Presioná &quot;Cargar Demo&quot; o enviá un reporte para iniciar la bitácora.
                  </p>
                </div>
              ) : (
                <ol className="relative space-y-3 border-l border-[#1F2937] pl-4">
                  {eventos.map((ev) => (
                    <li
                      key={ev.id}
                      className="relative rounded-xl border border-[#1F2937] bg-[#090D16] p-3.5"
                    >
                      <span className="absolute -left-[21px] top-4 h-2.5 w-2.5 rounded-full bg-[#A3F700] ring-4 ring-[#111827]" />
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-[#A3F700]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#A3F700]">
                            {ev.categoria}
                          </span>
                          <span className="text-xs font-bold text-[#F5F3EA]">
                            {ev.operador}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatTime(ev.created_at)}
                        </span>
                      </div>

                      <p className="text-xs leading-relaxed text-slate-300">
                        {ev.resumen_tecnico}
                      </p>

                      {ev.foto_url && (
                        <a
                          href={resolveMediaUrl(ev.foto_url) || "#"}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2.5 block overflow-hidden rounded-lg border border-[#1F2937]"
                        >
                          <img
                            src={resolveMediaUrl(ev.foto_url) || ""}
                            alt={`Evidencia evento ${ev.id}`}
                            className="max-h-32 w-full object-cover"
                          />
                        </a>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-md border border-[#1F2937] bg-[#111827] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                          #{ev.hash_integridad}
                        </span>
                        {ev.npt_minutos > 0 && (
                          <span className="rounded-md bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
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

          {/* TAB 3: Simulador IoT (oculto en perfil Gerencia para vista ejecutiva limpia) */}
          {!isExecutiveView && (
            <aside
              className={`flex flex-col gap-3 rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-3.5 shadow-xl shadow-black/20 backdrop-blur-sm lg:h-fit ${
                activeTab === "iot" ? "flex" : "hidden lg:flex"
              }`}
            >
              <div className="flex items-center gap-2 border-b border-[#1F2937] pb-2.5">
                <Cpu className="h-4 w-4 shrink-0 text-[#A3F700]" />
                <div>
                  <h2 className="text-xs font-bold text-[#F5F3EA]">Simulador IoT</h2>
                  <p className="text-[10px] text-slate-400">Telemetría en vivo</p>
                </div>
              </div>

              <div className="space-y-2.5">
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
                  className="flex w-full items-start justify-between gap-2 rounded-xl border border-[#1F2937] bg-[#090D16] p-3 text-left transition hover:border-[#A3F700]/60 disabled:opacity-50"
                >
                  <div>
                    <p className="text-[11px] font-bold leading-snug text-[#F5F3EA]">
                      Ráfaga Viento 68 km/h
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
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
                  className="flex w-full items-start justify-between gap-2 rounded-xl border border-[#1F2937] bg-[#090D16] p-3 text-left transition hover:border-[#A3F700]/60 disabled:opacity-50"
                >
                  <div>
                    <p className="text-[11px] font-bold leading-snug text-[#F5F3EA]">
                      Pico Presión 9800 psi
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      Umbral &gt; 9500 psi · Energía
                    </p>
                  </div>
                  <Gauge className="mt-0.5 h-4 w-4 shrink-0 text-[#A3F700]" />
                </button>
              </div>

              <div className="rounded-xl border border-[#1F2937] bg-[#090D16]/75 p-2.5 text-[10px] leading-relaxed text-slate-400">
                Dispara <code className="text-[#A3F700]">/api/telemetry/mock</code> y actualiza el
                Estado Operativo al instante.
              </div>
            </aside>
          )}
        </main>

        {/* Navegación inferior fija en móvil */}
        <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#1F2937] bg-[#090D16]/95 backdrop-blur-md lg:hidden">
          <div className={`grid ${isExecutiveView ? "grid-cols-2" : "grid-cols-3"}`}>
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-bold transition ${
                activeTab === "chat" ? "text-[#A3F700]" : "text-slate-400"
              }`}
            >
              <MessageSquare className="h-5 w-5" />
              <span>Chat</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("bitacora")}
              className={`relative flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-bold transition ${
                activeTab === "bitacora" ? "text-[#A3F700]" : "text-slate-400"
              }`}
            >
              <div className="relative">
                <AlertTriangle className="h-5 w-5" />
                {(dashboard?.alertas.length ?? 0) > 0 && (
                  <span className="absolute -right-2 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-[#A3F700] px-1 text-[9px] font-extrabold text-[#090D16]">
                    {dashboard?.alertas.length}
                  </span>
                )}
              </div>
              <span>Alertas &amp; Bitácora</span>
            </button>

            {!isExecutiveView && (
              <button
                type="button"
                onClick={() => setActiveTab("iot")}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-bold transition ${
                  activeTab === "iot" ? "text-[#A3F700]" : "text-slate-400"
                }`}
              >
                <Cpu className="h-5 w-5" />
                <span>IoT</span>
              </button>
            )}
          </div>
        </nav>

        {/* Modal de Gestión de Usuario y Perfiles */}
        {showProfileModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setShowProfileModal(false)}
          >
            <div
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#1F2937] bg-[#111827] p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between border-b border-[#1F2937] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[#F5F3EA]">
                    Perfiles y Usuario Activo
                  </h2>
                  <p className="text-xs text-slate-400">
                    Cambiá de rol en 1 clic o editá los datos de tu guardia
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1F2937] hover:text-[#F5F3EA]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 3 Perfiles Preconfigurados */}
              <div className="mb-5">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Cambiar perfil en 1 clic
                </p>
                <div className="space-y-2">
                  {PRESET_PROFILES.map((preset) => {
                    const isCurrent =
                      session.operador === preset.operador &&
                      session.profileMode === preset.profileMode;
                    const Icon =
                      preset.profileMode === "supervisor"
                        ? HardHat
                        : preset.profileMode === "relevo"
                        ? RefreshCw
                        : Briefcase;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPresetInModal(preset)}
                        className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
                          isCurrent
                            ? "border-[#A3F700] bg-[#A3F700]/10"
                            : "border-[#1F2937] bg-[#090D16] hover:border-[#A3F700]/50"
                        }`}
                      >
                        <div
                          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                            isCurrent
                              ? "bg-[#A3F700] text-[#090D16]"
                              : "border border-[#1F2937] bg-[#111827] text-[#A3F700]"
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#F5F3EA]">
                              {preset.operador} — {preset.cargo}
                            </p>
                            {isCurrent && (
                              <span className="shrink-0 rounded-full bg-[#A3F700] px-2 py-0.5 text-[10px] font-extrabold text-[#090D16]">
                                Activo
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {preset.descripcion}
                          </p>
                          <p className="mt-1 font-mono text-[10px] text-slate-500">
                            {preset.cuadrilla}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Edición manual del usuario activo */}
              <form
                onSubmit={handleSaveManualProfile}
                className="space-y-3 border-t border-[#1F2937] pt-4"
              >
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Editar usuario manualmente
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                      Nombre
                    </label>
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-xs text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                      required
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                      Rol / Cargo
                    </label>
                    <input
                      type="text"
                      value={editCargo}
                      onChange={(e) => setEditCargo(e.target.value)}
                      placeholder="Ej. Supervisor Fractura"
                      className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-xs text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                      Cuadrilla / Set
                    </label>
                    <input
                      type="text"
                      value={editCuadrilla}
                      onChange={(e) => setEditCuadrilla(e.target.value)}
                      placeholder="Ej. SET-04 · Turno Día"
                      className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-xs text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                      Modo de Vista
                    </label>
                    <select
                      value={editMode}
                      onChange={(e) => setEditMode(e.target.value as ProfileMode)}
                      className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-xs text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    >
                      <option value="supervisor">Supervisor Campo</option>
                      <option value="relevo">Operario Entrante (Relevo)</option>
                      <option value="gerencia">Gerencia / Company Man</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Cerrar sesión
                  </button>

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3F700] px-4 py-2 text-xs font-extrabold text-[#090D16] shadow-md shadow-[#A3F700]/15 transition hover:bg-[#b5ff2e]"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Guardar cambios
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Vista imprimible limpia del Parte Gerencial (solo visible al imprimir / Guardar como PDF) */}
      <article className="hidden bg-white text-slate-900 print:block">
        <header className="border-b-2 border-[#090D16] pb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <BrandLogo
                size="md"
                variant="light"
                subtitle="Pase de turno por pozo · Vaca Muerta Ops"
              />
              <h1 className="mt-3 text-xl font-bold text-[#090D16]">
                Parte de Relevo Gerencial
              </h1>
              <p className="mt-0.5 text-sm text-slate-600">
                {dashboard?.turno
                  ? `Pozo: ${dashboard.turno.pozo} · Set: ${dashboard.turno.set_fractura} · Etapa Actual: ${dashboard.turno.etapa_actual}`
                  : `Turno #${turnoId}`}
              </p>
            </div>
            <div className="text-right text-xs text-slate-600">
              <p>
                <span className="font-semibold text-slate-800">Emitido por:</span>{" "}
                {session.operador} ({session.cargo})
              </p>
              <p className="mt-0.5">
                <span className="font-semibold text-slate-800">Cuadrilla/Set:</span>{" "}
                {session.cuadrilla}
              </p>
              <p className="mt-0.5">
                <span className="font-semibold text-slate-800">Fecha/Hora:</span>{" "}
                {printedAt || new Date().toLocaleString("es-AR")}
              </p>
            </div>
          </div>
        </header>

        {/* Tabla de KPIs */}
        <section className="mt-5">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Resumen Ejecutivo y KPIs del Turno
          </h2>
          <table className="w-full border-collapse border border-slate-300 text-sm">
            <thead>
              <tr className="bg-[#F5F3EA] text-left text-xs uppercase text-[#090D16]">
                <th className="border border-slate-300 px-3 py-2">NPT Acumulado</th>
                <th className="border border-slate-300 px-3 py-2">Impacto Estimado</th>
                <th className="border border-slate-300 px-3 py-2">
                  Estado Operativo y Riesgo
                </th>
                <th className="border border-slate-300 px-3 py-2">Eventos</th>
                <th className="border border-slate-300 px-3 py-2">Alertas Activas</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-300 px-3 py-2 font-bold text-slate-900">
                  {nptMinutos} min
                </td>
                <td className="border border-slate-300 px-3 py-2 font-mono font-bold text-[#090D16]">
                  USD {nptUsd.toLocaleString("es-AR")}
                </td>
                <td className="border border-slate-300 px-3 py-2 font-bold">
                  <span
                    className={`inline-block rounded px-2 py-0.5 text-xs ${
                      riesgoGlobal === "ROJO"
                        ? "bg-red-100 text-red-800"
                        : riesgoGlobal === "AMARILLO"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-[#A3F700]/35 text-[#090D16]"
                    }`}
                  >
                    {riesgoMotivo}
                  </span>
                </td>
                <td className="border border-slate-300 px-3 py-2">
                  {chronologicalEventos.length}
                </td>
                <td className="border border-slate-300 px-3 py-2">
                  {dashboard?.alertas.length ?? 0}
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        {/* Alertas Activas */}
        <section className="mt-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Alertas Activas ({dashboard?.alertas.length ?? 0})
          </h2>
          {(dashboard?.alertas.length ?? 0) === 0 ? (
            <p className="rounded border border-slate-200 p-3 text-xs text-slate-600">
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
                    <span className="text-slate-900">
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
                  <p className="mt-1 text-xs leading-relaxed text-slate-700">
                    {al.descripcion}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Bitácora Cronológica con Hash SHA-256 y Fotos */}
        <section className="mt-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Bitácora Cronológica y Evidencia Trazable
          </h2>
          {chronologicalEventos.length === 0 ? (
            <p className="rounded border border-slate-200 p-3 text-xs text-slate-600">
              Sin eventos registrados en el turno.
            </p>
          ) : (
            <div className="space-y-3">
              {chronologicalEventos.map((ev, index) => (
                <div
                  key={ev.id}
                  className="break-inside-avoid rounded border border-slate-300 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-1.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">#{index + 1}</span>
                      <span className="rounded bg-[#090D16] px-1.5 py-0.5 text-[10px] font-bold text-[#A3F700]">
                        {ev.categoria}
                      </span>
                      <span className="font-semibold text-slate-800">{ev.operador}</span>
                      <span className="text-slate-500">{formatTime(ev.created_at)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {ev.npt_minutos > 0 && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                          NPT: {ev.npt_minutos} min
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-slate-600">
                        SHA-256: {ev.hash_integridad}
                      </span>
                    </div>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-800">
                    {ev.resumen_tecnico}
                  </p>
                  {ev.foto_url && (
                    <div className="mt-2.5">
                      <img
                        src={resolveMediaUrl(ev.foto_url) || ""}
                        alt={`Evidencia fotográfica evento ${ev.id}`}
                        className="max-h-52 rounded border border-slate-300 object-contain"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Pie de Auditoría */}
        <footer className="mt-8 border-t border-slate-300 pt-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Che, Raúl · Pase de turno por pozo · Un turno termina. La operación continúa.
            </span>
            {reportSealHash && (
              <span className="font-mono font-semibold text-[#090D16]">
                Sello de Integridad (SHA-256): {reportSealHash}
              </span>
            )}
          </div>
        </footer>
      </article>
    </>
  );
}
