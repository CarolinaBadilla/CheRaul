"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  Gauge,
  Info,
  LayoutGrid,
  Lock,
  LogOut,
  MessageSquare,
  Plus,
  Printer,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  Wind,
  X,
} from "lucide-react";

import AudioRecorder from "@/components/AudioRecorder";
import BrandLogo, { BrandIsotype } from "@/components/BrandLogo";
import OfflineQueueBanner, {
  enqueueOfflineMessage,
} from "@/components/OfflineQueueBanner";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const AUTH_STORAGE_KEY = "cheraul_auth_v2";

type UserRole = "SUPERVISOR" | "HSE" | "GERENCIA";
type AxisCategory = "ENERGIA" | "LOGISTICA" | "HSE";
type MobileTab = "chat" | "bitacora" | "iot";
type ChatMode = "reporte" | "consulta";

interface AuthUser {
  id: number;
  legajo: string;
  nombre: string;
  cargo: string;
  rol: UserRole;
}

interface PozoOption {
  id: number;
  turno_id: number;
  codigo: string;
  nombre: string;
  set_activo: string;
  etapa_actual: number;
  estado: "ACTIVO" | "CERRADO";
  fecha_cierre: string | null;
  solo_lectura: boolean;
  asignacion_activa: boolean;
}

interface StoredAuth {
  token: string;
  usuario: AuthUser;
  pozoActivoId: number | null;
  pozosDisponibles: PozoOption[];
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
  pozo: PozoOption;
  turno: {
    id: number;
    pozo_id: number | null;
    pozo: string;
    set_fractura: string;
    etapa_actual: number;
    activo: boolean;
    created_at: string | null;
  };
  cuadrilla: AuthUser[];
  ultimo_evento_relevo: EventoData | null;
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

interface AdminPozoSummary {
  id: number;
  turno_id: number;
  codigo: string;
  nombre: string;
  set_activo: string;
  etapa_actual: number;
  estado: "ACTIVO" | "CERRADO";
  fecha_cierre: string | null;
  npt_minutos: number;
  npt_usd: number;
  riesgo_global: "VERDE" | "AMARILLO" | "ROJO";
  riesgo_motivo: string;
  total_eventos: number;
  total_alertas: number;
  asignados: AuthUser[];
}

interface AdminAssignableUser extends AuthUser {
  pozos_activos: string[];
}

interface AdminOverviewData {
  pozos: AdminPozoSummary[];
  usuarios: AdminAssignableUser[];
}

interface ChatMessage {
  id: string;
  sender: "user" | "assistant" | "system";
  author: string;
  text: string;
  fotoUrl?: string | null;
  categoria?: string;
  nptMinutos?: number;
  timestamp: string;
}

const DEMO_ACCOUNTS = [
  { legajo: "LEG-104", pin: "1111", label: "Martín Pereyra", rol: "Supervisor" },
  { legajo: "LEG-108", pin: "2222", label: "Facundo Ríos", rol: "Sup. Relevo" },
  { legajo: "LEG-312", pin: "3333", label: "Luciana Benítez", rol: "HSE Multi-pozo" },
  { legajo: "LEG-901", pin: "9999", label: "Ing. Laura Méndez", rol: "Gerencia" },
];

const RELEVO_CHIPS = [
  "¿Qué pasó en la última guardia?",
  "¿Quedaron alertas abiertas?",
  "¿Estado de bombas y arena?",
];

const GERENCIA_CHIPS = [
  "Resumen ejecutivo del pozo",
  "Impacto acumulado de NPT",
  "Cumplimiento de SOPs y riesgos",
];

const HISTORICO_CHIPS = [
  "¿Cómo cerró la última etapa de este pozo?",
  "Resumen histórico de NPT y desvíos",
  "¿Qué incidentes HSE quedaron registrados?",
];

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

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function getInitials(name: string): string {
  const cleaned = name.replace(/^(ing\.|lic\.|sr\.|sra\.)\s+/i, "").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "OP";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function buildWellWelcome(user: AuthUser, pozo: PozoOption | null): ChatMessage {
  if (!pozo) {
    return {
      id: `welcome-${Date.now()}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Hola ${user.nombre}. Todavía no tenés un pozo asignado.`,
      timestamp: new Date().toISOString(),
    };
  }
  if (pozo.estado === "CERRADO") {
    return {
      id: `welcome-${Date.now()}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Estás consultando el historial del pozo cerrado ${pozo.codigo}. Podés revisar la bitácora, hacer preguntas sobre lo ocurrido o emitir el Parte Gerencial en PDF.`,
      timestamp: new Date().toISOString(),
    };
  }
  if (user.rol === "GERENCIA") {
    return {
      id: `welcome-${Date.now()}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Vista ejecutiva activa en ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Consultame sobre NPT, desvíos o alertas del pozo.`,
      timestamp: new Date().toISOString(),
    };
  }
  return {
    id: `welcome-${Date.now()}`,
    sender: "assistant",
    author: "Che, Raúl",
    text: `Conectado a ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Reportá novedades por voz, texto o foto, o cambiá a "Consultar Relevo" para revisar la guardia.`,
    timestamp: new Date().toISOString(),
  };
}

export default function HomePage() {
  const [hydrated, setHydrated] = useState(false);
  const [auth, setAuth] = useState<StoredAuth | null>(null);

  // Login form state
  const [legajoInput, setLegajoInput] = useState("LEG-104");
  const [pinInput, setPinInput] = useState("1111");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  // Navigation & Well selection
  const [selectedPozoId, setSelectedPozoId] = useState<number | null>(null);
  const [wellDropdownOpen, setWellDropdownOpen] = useState(false);
  const [gerenciaView, setGerenciaView] = useState<"panel" | "detalle">("panel");
  const [gerenciaTab, setGerenciaTab] = useState<"ACTIVOS" | "CERRADOS">("ACTIVOS");
  const [activeTab, setActiveTab] = useState<MobileTab>("chat");
  const [chatMode, setChatMode] = useState<ChatMode>("reporte");

  // Data state
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminOverviewData | null>(null);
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

  // Admin Modals (Gerencia)
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignPozoId, setAssignPozoId] = useState<number | null>(null);
  const [assignUserIds, setAssignUserIds] = useState<number[]>([]);
  const [showNewPozoModal, setShowNewPozoModal] = useState(false);
  const [newPozoCodigo, setNewPozoCodigo] = useState("");
  const [newPozoNombre, setNewPozoNombre] = useState("");
  const [newPozoSet, setNewPozoSet] = useState("SET-05");
  const [newPozoEtapa, setNewPozoEtapa] = useState("1");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const authHeaders = useCallback(
    (token: string) => ({
      Authorization: `Bearer ${token}`,
    }),
    []
  );

  const fetchDashboard = useCallback(
    async (token: string, pozoId: number) => {
      try {
        const resp = await fetch(`${API_URL}/api/dashboard/${pozoId}`, {
          headers: authHeaders(token),
        });
        if (resp.status === 401) {
          window.localStorage.removeItem(AUTH_STORAGE_KEY);
          setAuth(null);
          return null;
        }
        if (!resp.ok) return null;
        const data: DashboardData = await resp.json();
        setDashboard(data);
        return data;
      } catch {
        return null;
      }
    },
    [authHeaders]
  );

  const fetchAdminOverview = useCallback(
    async (token: string) => {
      try {
        const resp = await fetch(`${API_URL}/api/admin/overview`, {
          headers: authHeaders(token),
        });
        if (!resp.ok) return null;
        const data: AdminOverviewData = await resp.json();
        setAdminOverview(data);
        return data;
      } catch {
        return null;
      }
    },
    [authHeaders]
  );

  const refreshAuthAndPozos = useCallback(
    async (token: string, keepPozoId?: number | null) => {
      try {
        const resp = await fetch(`${API_URL}/api/auth/me`, {
          headers: authHeaders(token),
        });
        if (resp.status === 401) {
          window.localStorage.removeItem(AUTH_STORAGE_KEY);
          setAuth(null);
          return null;
        }
        if (!resp.ok) return null;
        const data: {
          usuario: AuthUser;
          pozo_activo_default: PozoOption | null;
          pozos_disponibles: PozoOption[];
        } = await resp.json();

        const targetId =
          keepPozoId && data.pozos_disponibles.some((p) => p.id === keepPozoId)
            ? keepPozoId
            : data.pozo_activo_default?.id ?? data.pozos_disponibles[0]?.id ?? null;

        const updated: StoredAuth = {
          token,
          usuario: data.usuario,
          pozoActivoId: targetId,
          pozosDisponibles: data.pozos_disponibles,
        };
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
        setAuth(updated);
        setSelectedPozoId(targetId);

        if (targetId) {
          await fetchDashboard(token, targetId);
        }
        if (data.usuario.rol === "GERENCIA") {
          await fetchAdminOverview(token);
        }
        return updated;
      } catch {
        return null;
      }
    },
    [authHeaders, fetchAdminOverview, fetchDashboard]
  );

  // Restore saved session on mount
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(AUTH_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as StoredAuth;
        if (parsed.token && parsed.usuario) {
          setAuth(parsed);
          setSelectedPozoId(parsed.pozoActivoId);
          setGerenciaView(parsed.usuario.rol === "GERENCIA" ? "panel" : "detalle");
          const currentWell =
            parsed.pozosDisponibles.find((p) => p.id === parsed.pozoActivoId) ??
            parsed.pozosDisponibles[0] ??
            null;
          setChatMode(currentWell?.solo_lectura ? "consulta" : "reporte");
          setMessages([buildWellWelcome(parsed.usuario, currentWell)]);
          void refreshAuthAndPozos(parsed.token, parsed.pozoActivoId);
        }
      }
    } catch {
      // Ignorar sesión corrupta
    } finally {
      setHydrated(true);
    }
  }, [refreshAuthAndPozos]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const activePozo: PozoOption | null =
    dashboard?.pozo ??
    auth?.pozosDisponibles.find((p) => p.id === selectedPozoId) ??
    auth?.pozosDisponibles[0] ??
    null;

  const isClosedWell = activePozo?.estado === "CERRADO";
  const isReadOnlyWell = Boolean(activePozo?.solo_lectura || auth?.usuario.rol === "GERENCIA");
  const isGerencia = auth?.usuario.rol === "GERENCIA";

  const handleSelectWell = async (pozo: PozoOption, switchToDetail = true) => {
    if (!auth) return;
    setWellDropdownOpen(false);
    setSelectedPozoId(pozo.id);
    setPendingPhotoUrl(null);
    setInputText("");
    setAxisFilter("TODOS");
    setChatMode(pozo.solo_lectura ? "consulta" : "reporte");
    if (switchToDetail) {
      setGerenciaView("detalle");
    }
    if (pozo.solo_lectura && activeTab === "iot") {
      setActiveTab("chat");
    }

    const updated: StoredAuth = {
      ...auth,
      pozoActivoId: pozo.id,
    };
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
    setAuth(updated);
    setMessages([buildWellWelcome(auth.usuario, pozo)]);
    await fetchDashboard(auth.token, pozo.id);
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const cleanLegajo = legajoInput.trim().toUpperCase();
    const cleanPin = pinInput.trim();
    if (!cleanLegajo || cleanPin.length < 4) {
      setLoginError("Ingresá tu legajo y PIN de 4 dígitos.");
      return;
    }

    setLoginLoading(true);
    try {
      const resp = await fetch(`${API_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ legajo: cleanLegajo, pin: cleanPin }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "Credenciales inválidas." }));
        setLoginError(err.detail || "Legajo o PIN incorrecto.");
        setLoginLoading(false);
        return;
      }

      const data: {
        token: string;
        usuario: AuthUser;
        pozo_activo_default: PozoOption | null;
        pozos_disponibles: PozoOption[];
      } = await resp.json();

      const defaultWell = data.pozo_activo_default ?? data.pozos_disponibles[0] ?? null;
      const stored: StoredAuth = {
        token: data.token,
        usuario: data.usuario,
        pozoActivoId: defaultWell?.id ?? null,
        pozosDisponibles: data.pozos_disponibles,
      };
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(stored));
      setAuth(stored);
      setSelectedPozoId(defaultWell?.id ?? null);
      setGerenciaView(data.usuario.rol === "GERENCIA" ? "panel" : "detalle");
      setChatMode(defaultWell?.solo_lectura ? "consulta" : "reporte");
      setMessages([buildWellWelcome(data.usuario, defaultWell)]);
      setStatusBanner(null);

      if (defaultWell) {
        await fetchDashboard(data.token, defaultWell.id);
      }
      if (data.usuario.rol === "GERENCIA") {
        await fetchAdminOverview(data.token);
      }
    } catch {
      setLoginError("No se pudo conectar con el servidor de autenticación.");
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
    setAuth(null);
    setDashboard(null);
    setAdminOverview(null);
    setSelectedPozoId(null);
    setMessages([]);
    setPendingPhotoUrl(null);
    setStatusBanner(null);
    setWellDropdownOpen(false);
  };

  const handleSeedDemo = async () => {
    if (!auth) return;
    setBusyAction("seed");
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/seed-demo`, {
        method: "POST",
        headers: authHeaders(auth.token),
      });
      if (!resp.ok) throw new Error("No se pudo reiniciar la demo.");
      const result = await resp.json();

      const nextToken = result.token || auth.token;
      const nextPozos: PozoOption[] = result.pozos_disponibles || auth.pozosDisponibles;
      const defaultWell: PozoOption | null =
        result.pozo_activo_default ?? nextPozos[0] ?? null;

      const updated: StoredAuth = {
        token: nextToken,
        usuario: result.usuario || auth.usuario,
        pozoActivoId: defaultWell?.id ?? null,
        pozosDisponibles: nextPozos,
      };
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
      setAuth(updated);
      setSelectedPozoId(defaultWell?.id ?? null);
      setPendingPhotoUrl(null);
      setInputText("");
      setChatMode(defaultWell?.solo_lectura ? "consulta" : "reporte");

      if (defaultWell) {
        await fetchDashboard(nextToken, defaultWell.id);
      }
      if (updated.usuario.rol === "GERENCIA") {
        await fetchAdminOverview(nextToken);
      }

      setStatusBanner("Escenario multi-pozo Vaca Muerta reiniciado correctamente.");
      setMessages([
        {
          id: `seed-${Date.now()}`,
          sender: "system",
          author: "Inicio de Turno",
          text: `Demo reiniciada: ${result.pozos_cargados} pozos, ${result.usuarios_cargados} cuentas y ${result.sops_cargados} SOPs listos.`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch {
      setStatusBanner("Error al reiniciar la demo.");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintHandover = async () => {
    if (!auth || !activePozo) return;
    setBusyAction("handover");
    setStatusBanner(null);
    try {
      const [freshDashboard, reportResp] = await Promise.all([
        fetchDashboard(auth.token, activePozo.id),
        fetch(`${API_URL}/api/handover-report/${activePozo.id}`, {
          headers: authHeaders(auth.token),
        }),
      ]);

      if (!freshDashboard && !dashboard) {
        throw new Error("Sin datos del pozo.");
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
      setStatusBanner("No se pudo preparar el Parte Gerencial.");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePhotoSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!auth || !activePozo || isReadOnlyWell) return;
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingPhoto(true);
    setStatusBanner(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("pozo_id", String(activePozo.id));
      const resp = await fetch(`${API_URL}/api/upload-photo`, {
        method: "POST",
        headers: authHeaders(auth.token),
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
    mimeType: string | null = null,
    overrideMode?: ChatMode
  ) => {
    if (!auth || !activePozo) return;
    const trimmed = textValue.trim();
    if (!trimmed && !audioB64) return;

    const effectiveMode: ChatMode = isReadOnlyWell
      ? "consulta"
      : overrideMode ?? chatMode;

    if (effectiveMode === "consulta" && !trimmed) {
      return;
    }

    const attachedPhoto = effectiveMode === "reporte" ? pendingPhotoUrl : null;
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      author: auth.usuario.nombre,
      text: trimmed || "🎙️ Reporte de voz enviado",
      fotoUrl: attachedPhoto,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText("");
    setPendingPhotoUrl(null);

    const requestBody = {
      pozo_id: activePozo.id,
      turno_id: activePozo.turno_id,
      modo: effectiveMode,
      texto: trimmed,
      audio_b64: effectiveMode === "reporte" ? audioB64 : null,
      mime_type: effectiveMode === "reporte" ? mimeType : null,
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
          text: "Sin señal. El reporte quedó guardado en cola local y se enviará al volver la conexión.",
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
          ...authHeaders(auth.token),
        },
        body: JSON.stringify(requestBody),
      });

      if (!resp.ok) {
        if (resp.status >= 500) {
          throw new Error("server_error");
        }
        const err = await resp.json().catch(() => ({ detail: "Acción no permitida." }));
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

      await fetchDashboard(auth.token, activePozo.id);
      if (isGerencia) {
        await fetchAdminOverview(auth.token);
      }
    } catch {
      enqueueOfflineMessage(requestBody);
      setQueueVersion((v) => v + 1);
      setMessages((prev) => [
        ...prev,
        {
          id: `queued-${Date.now()}`,
          sender: "system",
          author: "Cola Local",
          text: "Falló la conexión. Guardamos el reporte localmente para sincronizarlo automáticamente.",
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
    if (!auth || !activePozo || isReadOnlyWell) return;
    setBusyAction(actionKey);
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/telemetry/mock`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify({
          pozo_id: activePozo.id,
          turno_id: activePozo.turno_id,
          sensor,
          valor,
          unidad,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No permitido." }));
        throw new Error(err.detail || "Error al simular telemetría.");
      }
      const result = await resp.json();
      await fetchDashboard(auth.token, activePozo.id);
      setStatusBanner(
        result.alerta_generada
          ? `Alerta IoT disparada: ${result.alerta.titulo}`
          : `Telemetría enviada (${valor} ${unidad}).`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Error de telemetría IoT.");
    } finally {
      setBusyAction(null);
    }
  };

  // ==================== ACCIONES GERENCIA ====================

  const handleClosePozo = async (pozo: AdminPozoSummary) => {
    if (!auth || !isGerencia) return;
    const confirmed = window.confirm(
      `¿Cerrar el pozo ${pozo.codigo}? Pasará a modo SOLO LECTURA y se liberarán las asignaciones activas de supervisores.`
    );
    if (!confirmed) return;

    setBusyAction(`close-${pozo.id}`);
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/admin/pozos/${pozo.id}/cerrar`, {
        method: "POST",
        headers: authHeaders(auth.token),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo cerrar el pozo." }));
        throw new Error(err.detail || "Error al cerrar pozo.");
      }
      const res = await resp.json();
      await refreshAuthAndPozos(auth.token, selectedPozoId);
      setStatusBanner(
        `Pozo ${res.codigo} cerrado correctamente (${res.asignaciones_liberadas} asignaciones liberadas a historial).`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Error al cerrar pozo.");
    } finally {
      setBusyAction(null);
    }
  };

  const openAssignModal = (pozoId?: number) => {
    const activePozos = (adminOverview?.pozos ?? []).filter((p) => p.estado === "ACTIVO");
    const target = pozoId ?? activePozos[0]?.id ?? null;
    setAssignPozoId(target);
    const pozoObj = activePozos.find((p) => p.id === target);
    setAssignUserIds(pozoObj ? pozoObj.asignados.map((u) => u.id) : []);
    setShowAssignModal(true);
  };

  const handleAssignSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth || !assignPozoId || assignUserIds.length === 0) return;

    setBusyAction("assign");
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/admin/asignaciones`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify({
          pozo_id: assignPozoId,
          usuario_ids: assignUserIds,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo asignar." }));
        throw new Error(err.detail || "Error en asignación.");
      }
      const data = await resp.json();
      await refreshAuthAndPozos(auth.token, selectedPozoId);
      setShowAssignModal(false);
      const notes =
        data.reasignaciones && data.reasignaciones.length > 0
          ? ` (${data.reasignaciones.join(" ")})`
          : "";
      setStatusBanner(`Cuadrilla y HSE actualizados en ${data.codigo}.${notes}`);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Error al asignar personal.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreatePozoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth) return;

    setBusyAction("create-pozo");
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/admin/pozos`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify({
          codigo: newPozoCodigo.trim(),
          nombre: newPozoNombre.trim(),
          set_activo: newPozoSet.trim(),
          etapa_actual: Number(newPozoEtapa) || 1,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo crear el pozo." }));
        throw new Error(err.detail || "Error al crear pozo.");
      }
      const data = await resp.json();
      await refreshAuthAndPozos(auth.token, selectedPozoId);
      setShowNewPozoModal(false);
      setNewPozoCodigo("");
      setNewPozoNombre("");
      setNewPozoSet("SET-05");
      setNewPozoEtapa("1");
      setGerenciaTab("ACTIVOS");
      setStatusBanner(`Nuevo pozo activo creado: ${data.pozo.codigo}.`);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Error al crear pozo.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleOfflineSynced = useCallback(
    (count: number) => {
      if (!auth || !selectedPozoId) return;
      setStatusBanner(
        `Señal recuperada: se sincronizaron ${count} ${
          count === 1 ? "reporte" : "reportes"
        } de la cola local.`
      );
      void fetchDashboard(auth.token, selectedPozoId);
    },
    [auth, fetchDashboard, selectedPozoId]
  );

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] text-slate-400">
        Cargando Che, Raúl...
      </div>
    );
  }

  // ==================== LOGIN POR LEGAJO + PIN ====================
  if (!auth) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#090D16] bg-[radial-gradient(ellipse_at_top,_rgba(163,247,0,0.08),_transparent_55%)] p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#1F2937] bg-[#111827]/95 p-6 shadow-2xl shadow-black/60 backdrop-blur-md">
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

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Legajo de Operador
              </label>
              <input
                type="text"
                value={legajoInput}
                onChange={(e) => setLegajoInput(e.target.value.toUpperCase())}
                placeholder="Ej. LEG-104"
                className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 py-2.5 font-mono text-sm uppercase text-[#F5F3EA] placeholder-slate-500 outline-none transition focus:border-[#A3F700]"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                PIN Personal (4 dígitos)
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="••••"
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
              {loginLoading ? "Validando credenciales..." : "Ingresar por Legajo"}
            </button>
          </form>

          {/* Accesos de prueba para demo */}
          <div className="mt-5 border-t border-[#1F2937] pt-4">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Cuentas habilitadas (clic para completar)
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.legajo}
                  type="button"
                  onClick={() => {
                    setLegajoInput(acc.legajo);
                    setPinInput(acc.pin);
                    setLoginError(null);
                  }}
                  className="rounded-xl border border-[#1F2937] bg-[#090D16] px-2.5 py-2 text-left transition hover:border-[#A3F700]/60"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] font-bold text-[#A3F700]">
                      {acc.legajo}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      PIN {acc.pin}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] font-semibold text-[#F5F3EA]">
                    {acc.label}
                  </p>
                  <p className="text-[10px] text-slate-400">{acc.rol}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </main>
    );
  }

  const nptMinutos = dashboard?.kpis.npt_minutos ?? 0;
  const nptUsd = dashboard?.kpis.npt_usd ?? 0;
  const riesgoGlobal =
    dashboard?.kpis.riesgo_global ?? dashboard?.kpis.riesgo_hse ?? "VERDE";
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

  const activeWellsList = auth.pozosDisponibles.filter((p) => p.estado === "ACTIVO");
  const closedWellsList = auth.pozosDisponibles.filter((p) => p.estado === "CERRADO");

  const filteredAlerts = (dashboard?.alertas ?? []).filter(
    (al) => axisFilter === "TODOS" || al.eje === axisFilter
  );
  const eventos = dashboard?.eventos ?? [];
  const chronologicalEventos = [...eventos].reverse();
  const cuadrilla = dashboard?.cuadrilla ?? [];
  const ultimoRelevo = dashboard?.ultimo_evento_relevo ?? null;

  const quickChips = isClosedWell
    ? HISTORICO_CHIPS
    : isGerencia
    ? GERENCIA_CHIPS
    : chatMode === "consulta"
    ? RELEVO_CHIPS
    : [];

  const showIotPanel = !isGerencia && !isReadOnlyWell;

  const adminPozosFiltered = (adminOverview?.pozos ?? []).filter((p) =>
    gerenciaTab === "ACTIVOS" ? p.estado === "ACTIVO" : p.estado === "CERRADO"
  );
  const adminActivosCount = (adminOverview?.pozos ?? []).filter(
    (p) => p.estado === "ACTIVO"
  ).length;
  const adminCerradosCount = (adminOverview?.pozos ?? []).filter(
    (p) => p.estado === "CERRADO"
  ).length;

  return (
    <>
      <div className="flex min-h-screen flex-col bg-[#090D16] text-[#F5F3EA] pb-20 print:hidden lg:pb-0">
        {/* ==================== HEADER ==================== */}
        <header className="sticky top-0 z-30 border-b border-[#1F2937] bg-[#090D16]/90 backdrop-blur-md">
          <div className="mx-auto max-w-[1440px] px-3 py-3 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Logo + Selector Mis Pozos */}
              <div className="flex flex-wrap items-center gap-3">
                <BrandLogo
                  size="sm"
                  subtitle="Pase de turno por pozo · Vaca Muerta Ops"
                />

                {/* Dropdown Selector de Mis Pozos */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setWellDropdownOpen((o) => !o)}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#1F2937] bg-[#111827] px-3 py-2 text-left transition hover:border-[#A3F700]/60"
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        activePozo?.estado === "ACTIVO" ? "bg-[#A3F700]" : "bg-red-500"
                      }`}
                    />
                    <div className="leading-tight">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Mis Pozos
                      </p>
                      <p className="max-w-[190px] truncate text-xs font-bold text-[#F5F3EA]">
                        {activePozo ? activePozo.codigo : "Sin pozo"}
                      </p>
                    </div>
                    {activePozo && (
                      <span
                        className={`hidden rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase sm:inline ${
                          activePozo.estado === "ACTIVO"
                            ? "bg-[#A3F700]/15 text-[#A3F700]"
                            : "bg-red-500/20 text-red-300"
                        }`}
                      >
                        {activePozo.estado === "ACTIVO" ? "ACTIVO" : "CERRADO"}
                      </span>
                    )}
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  </button>

                  {wellDropdownOpen && (
                    <div className="absolute left-0 top-full z-40 mt-2 w-80 overflow-hidden rounded-2xl border border-[#1F2937] bg-[#111827] shadow-2xl shadow-black/70">
                      {activeWellsList.length > 0 && (
                        <div className="p-2">
                          <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Pozos Activos
                          </p>
                          {activeWellsList.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => void handleSelectWell(p, true)}
                              className={`mt-1 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                                activePozo?.id === p.id
                                  ? "border border-[#A3F700]/40 bg-[#A3F700]/10"
                                  : "hover:bg-[#090D16]"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold text-[#F5F3EA]">
                                  {p.codigo}
                                </p>
                                <p className="truncate text-[10px] text-slate-400">
                                  {p.set_activo} · Etapa {p.etapa_actual}
                                </p>
                              </div>
                              <span className="shrink-0 rounded-full bg-[#A3F700]/15 px-2 py-0.5 text-[10px] font-extrabold text-[#A3F700]">
                                ● ACTIVO
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {closedWellsList.length > 0 && (
                        <div className="border-t border-[#1F2937] bg-[#090D16]/60 p-2">
                          <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Historial · Pozos Cerrados
                          </p>
                          {closedWellsList.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => void handleSelectWell(p, true)}
                              className={`mt-1 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                                activePozo?.id === p.id
                                  ? "border border-red-500/40 bg-red-500/10"
                                  : "hover:bg-[#111827]"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-slate-300">
                                  {p.codigo}
                                </p>
                                <p className="truncate text-[10px] text-slate-500">
                                  Etapa final {p.etapa_actual}
                                  {p.fecha_cierre ? ` · Cerrado ${formatDate(p.fecha_cierre)}` : ""}
                                </p>
                              </div>
                              <span className="shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-[9px] font-bold text-red-300">
                                ● CERRADO · SOLO LECTURA
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Acciones + Cuenta Autenticada + Cerrar Sesión */}
              <div className="flex flex-wrap items-center gap-2">
                {isGerencia && (
                  <div className="inline-flex rounded-xl border border-[#1F2937] bg-[#111827] p-0.5">
                    <button
                      type="button"
                      onClick={() => setGerenciaView("panel")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                        gerenciaView === "panel"
                          ? "bg-[#A3F700] text-[#090D16]"
                          : "text-slate-400 hover:text-[#F5F3EA]"
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                      Panel Gerencial
                    </button>
                    <button
                      type="button"
                      onClick={() => setGerenciaView("detalle")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                        gerenciaView === "detalle"
                          ? "bg-[#A3F700] text-[#090D16]"
                          : "text-slate-400 hover:text-[#F5F3EA]"
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Ver Pozo
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F2937] bg-[#111827] px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-[#A3F700]/60 hover:text-[#A3F700] disabled:opacity-50"
                >
                  <Database className="h-3.5 w-3.5" />
                  {busyAction === "seed" ? "Reiniciando..." : "Reiniciar Demo"}
                </button>

                {activePozo && (
                  <button
                    type="button"
                    onClick={handlePrintHandover}
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3F700] px-3 py-2 text-xs font-extrabold text-[#090D16] shadow-md shadow-[#A3F700]/15 transition hover:bg-[#b5ff2e] disabled:opacity-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {busyAction === "handover" ? "Preparando..." : "Parte PDF"}
                  </button>
                )}

                {/* Identidad fija del usuario autenticado (sin cambio libre) */}
                <div className="inline-flex items-center gap-2 rounded-xl border border-[#1F2937] bg-[#111827] py-1.5 pl-2 pr-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#A3F700]/15 text-[11px] font-extrabold text-[#A3F700] ring-1 ring-[#A3F700]/30">
                    {getInitials(auth.usuario.nombre)}
                  </span>
                  <div className="hidden leading-tight sm:block">
                    <p className="max-w-[140px] truncate text-xs font-bold text-[#F5F3EA]">
                      {auth.usuario.nombre}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      <span className="font-mono text-[#A3F700]">{auth.usuario.legajo}</span> ·{" "}
                      {auth.usuario.rol}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Cerrar Sesión</span>
                </button>
              </div>
            </div>

            {/* Barra KPI (visible en vista Detalle de Pozo) */}
            {(!isGerencia || gerenciaView === "detalle") && activePozo && (
              <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div
                  title="Tiempo No Productivo (equipo detenido) · Impacto estimado en USD"
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[#1F2937] bg-[#111827]/90 px-4 py-3 shadow-md shadow-black/20"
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

                <div
                  className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-md shadow-black/20 ${riskBadge.border}`}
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
                      <span
                        className={`truncate text-sm font-extrabold sm:text-base ${riskBadge.text}`}
                      >
                        {riesgoMotivo}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {activePozo.codigo} · {activePozo.set_activo} · Etapa {activePozo.etapa_actual}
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
            )}
          </div>
        </header>

        {/* Banner Pozo Cerrado — Solo Lectura */}
        {(!isGerencia || gerenciaView === "detalle") && isClosedWell && activePozo && (
          <div className="border-b border-red-500/40 bg-gradient-to-r from-red-500/20 via-amber-500/15 to-red-500/20 px-4 py-2.5 text-red-100">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <div className="flex items-center gap-2 font-bold">
                <Lock className="h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  Pozo Cerrado — Modo Consulta Histórica (Solo Lectura)
                  {activePozo.fecha_cierre
                    ? ` · Cerrado el ${formatDate(activePozo.fecha_cierre)}`
                    : ""}
                </span>
              </div>
              <span className="text-[11px] text-amber-200/90">
                Bitácora, consulta IA y Parte Gerencial PDF habilitados
              </span>
            </div>
          </div>
        )}

        {/* Banner Cola Offline */}
        <OfflineQueueBanner
          apiUrl={API_URL}
          authToken={auth.token}
          queueVersion={queueVersion}
          onSynced={handleOfflineSynced}
        />

        {/* Banner de notificaciones */}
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

        {/* ==================== PANEL GERENCIAL (EXCLUSIVO GERENCIA) ==================== */}
        {isGerencia && gerenciaView === "panel" ? (
          <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-extrabold tracking-tight text-[#F5F3EA]">
                  Panel de Operaciones · Vaca Muerta
                </h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  Comparativa multi-pozo de NPT, riesgo operativo, cierre de pozos y asignación de cuadrillas
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openAssignModal()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#A3F700]/40 bg-[#A3F700]/15 px-3.5 py-2 text-xs font-bold text-[#A3F700] transition hover:bg-[#A3F700]/25"
                >
                  <UserPlus className="h-4 w-4" />
                  Asignar Cuadrilla y HSE
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewPozoModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3F700] px-3.5 py-2 text-xs font-extrabold text-[#090D16] shadow-md shadow-[#A3F700]/15 transition hover:bg-[#b5ff2e]"
                >
                  <Plus className="h-4 w-4" />
                  Nuevo Pozo Activo
                </button>
              </div>
            </div>

            {/* Pestañas Pozos Activos vs Pozos Cerrados */}
            <div className="mb-5 inline-flex rounded-xl border border-[#1F2937] bg-[#111827] p-1">
              <button
                type="button"
                onClick={() => setGerenciaTab("ACTIVOS")}
                className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
                  gerenciaTab === "ACTIVOS"
                    ? "bg-[#A3F700] text-[#090D16]"
                    : "text-slate-400 hover:text-[#F5F3EA]"
                }`}
              >
                Pozos Activos ({adminActivosCount})
              </button>
              <button
                type="button"
                onClick={() => setGerenciaTab("CERRADOS")}
                className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
                  gerenciaTab === "CERRADOS"
                    ? "bg-red-500/25 text-red-200 ring-1 ring-red-500/40"
                    : "text-slate-400 hover:text-[#F5F3EA]"
                }`}
              >
                Pozos Cerrados ({adminCerradosCount})
              </button>
            </div>

            {/* Tarjetas Comparativas */}
            {adminPozosFiltered.length === 0 ? (
              <div className="rounded-2xl border border-[#1F2937] bg-[#111827] p-8 text-center text-sm text-slate-400">
                No hay pozos en esta categoría.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {adminPozosFiltered.map((p) => {
                  const pRiskColor =
                    p.riesgo_global === "ROJO"
                      ? "border-red-500/40 bg-red-500/10 text-red-300"
                      : p.riesgo_global === "AMARILLO"
                      ? "border-amber-400/40 bg-amber-500/10 text-amber-300"
                      : "border-[#A3F700]/35 bg-[#A3F700]/10 text-[#A3F700]";

                  return (
                    <article
                      key={p.id}
                      className="flex flex-col justify-between rounded-2xl border border-[#1F2937] bg-[#111827]/95 p-5 shadow-xl shadow-black/25"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h2 className="text-base font-extrabold text-[#F5F3EA]">
                              {p.codigo}
                            </h2>
                            <p className="text-xs text-slate-400">{p.nombre}</p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                              p.estado === "ACTIVO"
                                ? "bg-[#A3F700]/15 text-[#A3F700]"
                                : "bg-red-500/20 text-red-300"
                            }`}
                          >
                            {p.estado === "ACTIVO" ? "● ACTIVO" : "● CERRADO"}
                          </span>
                        </div>

                        <p className="mt-2 font-mono text-xs text-slate-400">
                          {p.set_activo} · Etapa {p.etapa_actual}
                          {p.fecha_cierre ? ` · Cerrado ${formatDate(p.fecha_cierre)}` : ""}
                        </p>

                        {/* KPIs comparativos */}
                        <div className="mt-4 grid grid-cols-2 gap-2.5">
                          <div className="rounded-xl border border-[#1F2937] bg-[#090D16] p-3">
                            <p className="text-[10px] font-bold uppercase text-slate-500">
                              NPT Acumulado
                            </p>
                            <p className="mt-0.5 text-lg font-extrabold text-[#F5F3EA]">
                              {p.npt_minutos} min
                            </p>
                            <p className="font-mono text-xs font-bold text-[#A3F700]">
                              USD {p.npt_usd.toLocaleString("es-AR")}
                            </p>
                          </div>

                          <div className={`rounded-xl border p-3 ${pRiskColor}`}>
                            <p className="text-[10px] font-bold uppercase opacity-75">
                              Estado Operativo
                            </p>
                            <p className="mt-1 text-xs font-extrabold leading-snug">
                              {p.riesgo_motivo}
                            </p>
                            <p className="mt-1 text-[10px] opacity-80">
                              {p.total_eventos} eventos · {p.total_alertas} alertas
                            </p>
                          </div>
                        </div>

                        {/* Cuadrilla asignada */}
                        <div className="mt-4">
                          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Cuadrilla y HSE Activos ({p.asignados.length})
                          </p>
                          {p.asignados.length === 0 ? (
                            <p className="text-xs italic text-slate-500">
                              Sin personal activo asignado.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {p.asignados.map((u) => (
                                <span
                                  key={u.id}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                                    u.rol === "HSE"
                                      ? "border-sky-500/35 bg-sky-500/10 text-sky-200"
                                      : "border-[#1F2937] bg-[#090D16] text-[#F5F3EA]"
                                  }`}
                                >
                                  <span>{u.nombre}</span>
                                  <span className="text-[9px] opacity-70">{u.rol}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#1F2937] pt-3.5">
                        <button
                          type="button"
                          onClick={() => {
                            const option = auth.pozosDisponibles.find((x) => x.id === p.id);
                            if (option) void handleSelectWell(option, true);
                          }}
                          className="flex-1 rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-xs font-bold text-[#F5F3EA] transition hover:border-[#A3F700]/60 hover:text-[#A3F700]"
                        >
                          Ver Bitácora / Consulta
                        </button>

                        {p.estado === "ACTIVO" && (
                          <>
                            <button
                              type="button"
                              onClick={() => openAssignModal(p.id)}
                              className="rounded-xl border border-[#1F2937] bg-[#090D16] px-2.5 py-2 text-xs font-semibold text-slate-300 transition hover:border-[#A3F700]/50 hover:text-[#A3F700]"
                              title="Asignar personal"
                            >
                              <UserPlus className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleClosePozo(p)}
                              className="inline-flex items-center gap-1 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                            >
                              <Archive className="h-3.5 w-3.5" />
                              Cerrar Pozo
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </main>
        ) : (
          /* ==================== VISTA DETALLE DE POZO (OPERATIVA / RELEVO / CONSULTA) ==================== */
          <main
            className={`mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-5 p-3 sm:p-5 ${
              showIotPanel
                ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_225px]"
                : "lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"
            }`}
          >
            {/* TAB 1: Chat Che, Raúl + Banner de Relevo de Cuadrilla */}
            <section
              className={`flex h-[calc(100vh-19.5rem)] min-h-[480px] flex-col rounded-2xl border border-[#1F2937] bg-[#111827]/90 shadow-xl shadow-black/25 lg:h-[calc(100vh-15rem)] ${
                activeTab === "chat" ? "flex" : "hidden lg:flex"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F2937] px-4 py-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-[#A3F700]" />
                  <h2 className="text-sm font-bold text-[#F5F3EA]">
                    {isClosedWell
                      ? 'Consulta Histórica · "Che, Raúl"'
                      : 'Chat "Che, Raúl"'}
                  </h2>
                </div>

                {/* En pozos activos editables, el supervisor/HSE puede alternar Reporte vs Consulta Relevo */}
                {!isReadOnlyWell ? (
                  <div className="inline-flex rounded-lg border border-[#1F2937] bg-[#090D16] p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setChatMode("reporte")}
                      className={`rounded-md px-2.5 py-1 transition ${
                        chatMode === "reporte"
                          ? "bg-[#A3F700] text-[#090D16]"
                          : "text-slate-400 hover:text-[#F5F3EA]"
                      }`}
                    >
                      Reportar Novedad
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatMode("consulta")}
                      className={`rounded-md px-2.5 py-1 transition ${
                        chatMode === "consulta"
                          ? "bg-[#A3F700] text-[#090D16]"
                          : "text-slate-400 hover:text-[#F5F3EA]"
                      }`}
                    >
                      Consultar Relevo
                    </button>
                  </div>
                ) : (
                  <span className="rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                    Solo Consulta
                  </span>
                )}
              </div>

              {/* Banner de Relevo de Cuadrilla (en pozos activos con cuadrilla asignada) */}
              {activePozo?.estado === "ACTIVO" && cuadrilla.length > 0 && (
                <div className="border-b border-[#1F2937] bg-[#090D16]/75 px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        <Users className="h-3.5 w-3.5 text-[#A3F700]" />
                        Cuadrilla en Pozo:
                      </span>
                      {cuadrilla.map((member) => {
                        const isMe = member.id === auth.usuario.id;
                        return (
                          <span
                            key={member.id}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                              isMe
                                ? "border border-[#A3F700]/40 bg-[#A3F700]/15 text-[#A3F700]"
                                : member.rol === "HSE"
                                ? "border border-sky-500/30 bg-sky-500/10 text-sky-200"
                                : "border border-[#1F2937] bg-[#111827] text-slate-200"
                            }`}
                          >
                            {member.nombre}
                            <span className="opacity-70">
                              ({member.rol === "HSE" ? "HSE" : isMe ? "Vos" : "Turno"})
                            </span>
                          </span>
                        );
                      })}
                    </div>

                    {!isReadOnlyWell && chatMode !== "consulta" && (
                      <button
                        type="button"
                        onClick={() => setChatMode("consulta")}
                        className="text-[10px] font-bold text-[#A3F700] hover:underline"
                      >
                        Consultar relevo →
                      </button>
                    )}
                  </div>

                  {ultimoRelevo && (
                    <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px]">
                      <span className="mt-0.5 shrink-0 rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-amber-300">
                        Pendiente Relevo
                      </span>
                      <p className="line-clamp-2 text-slate-200">
                        <strong className="text-[#F5F3EA]">{ultimoRelevo.operador}</strong> (
                        {ultimoRelevo.categoria}): {ultimoRelevo.resumen_tecnico}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Historial de mensajes */}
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
                      {isUser ? (
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#A3F700]/40 bg-[#A3F700]/15 text-[11px] font-extrabold text-[#A3F700]">
                          {getInitials(msg.author)}
                        </div>
                      ) : (
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#1F2937] bg-[#090D16] p-1">
                          <BrandIsotype className="h-6 w-6" cutoutColor="#090D16" />
                        </div>
                      )}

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
                      Che, Raúl está consultando la bitácora y los SOPs...
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Chips rápidos (Histórico / Relevo / Gerencia) */}
              {quickChips.length > 0 && (
                <div className="border-t border-[#1F2937] bg-[#090D16]/60 px-3.5 py-2.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <Sparkles className="h-3 w-3 text-[#A3F700]" />
                    <span>
                      {isClosedWell
                        ? "Consultas sobre el pozo cerrado"
                        : isGerencia
                        ? "Consultas ejecutivas"
                        : "Preguntas rápidas de relevo"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {quickChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={sendingChat}
                        onClick={() => void sendChatPayload(chip, null, null, "consulta")}
                        className="rounded-full border border-[#1F2937] bg-[#111827] px-3 py-1.5 text-xs font-medium text-[#F5F3EA] transition hover:border-[#A3F700]/60 hover:text-[#A3F700] disabled:opacity-50"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Preview de foto (solo si el pozo es editable y modo reporte) */}
              {pendingPhotoUrl && !isReadOnlyWell && chatMode === "reporte" && (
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

              {/* Barra de entrada (en pozo cerrado solo consulta histórica sin cámara ni audio) */}
              <form
                onSubmit={handleChatSubmit}
                className="flex items-center gap-2 border-t border-[#1F2937] p-3"
              >
                {!isReadOnlyWell && chatMode === "reporte" && (
                  <>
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
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#1F2937] bg-[#090D16] text-[#F5F3EA] transition hover:border-[#A3F700] hover:text-[#A3F700] disabled:opacity-50"
                    >
                      <Camera
                        className={`h-5 w-5 ${
                          uploadingPhoto ? "animate-pulse text-[#A3F700]" : ""
                        }`}
                      />
                    </button>
                  </>
                )}

                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder={
                    isClosedWell
                      ? "Consultá el historial de este pozo cerrado (solo lectura)..."
                      : isGerencia || chatMode === "consulta"
                      ? "Preguntá a Che, Raúl sobre eventos, NPT o SOPs..."
                      : "Reportá novedad operativa en el pozo..."
                  }
                  disabled={sendingChat}
                  className="h-12 flex-1 rounded-xl border border-[#1F2937] bg-[#090D16] px-3.5 text-sm text-[#F5F3EA] placeholder-slate-500 outline-none transition focus:border-[#A3F700]"
                />

                {(inputText.trim() || isReadOnlyWell || chatMode === "consulta") && (
                  <button
                    type="submit"
                    disabled={sendingChat || !inputText.trim()}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#A3F700] text-[#090D16] shadow-lg shadow-[#A3F700]/15 transition hover:bg-[#b5ff2e] disabled:opacity-40"
                    aria-label="Enviar"
                  >
                    <Send className="h-5 w-5" />
                  </button>
                )}

                {!isReadOnlyWell && chatMode === "reporte" && (
                  <AudioRecorder
                    disabled={sendingChat}
                    onAudioReady={(b64, mimeType) =>
                      void sendChatPayload("", b64, mimeType, "reporte")
                    }
                  />
                )}
              </form>
            </section>

            {/* TAB 2: Alertas & Bitácora */}
            <section
              className={`flex flex-col gap-5 lg:h-[calc(100vh-15rem)] lg:overflow-y-auto lg:pr-1 ${
                activeTab === "bitacora" ? "flex" : "hidden lg:flex"
              }`}
            >
              <div className="rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-4 shadow-xl shadow-black/20">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-[#A3F700]" />
                    <h2 className="text-sm font-bold text-[#F5F3EA]">
                      Alertas ({filteredAlerts.length})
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
                    Sin alertas registradas para el filtro seleccionado.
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

              <div className="flex-1 rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-4 shadow-xl shadow-black/20">
                <div className="mb-3.5 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#F5F3EA]">
                    Bitácora del Pozo ({eventos.length})
                  </h2>
                  <span className="text-[11px] text-slate-400">Trazabilidad SHA-256</span>
                </div>

                {eventos.length === 0 ? (
                  <p className="rounded-xl border border-[#1F2937] bg-[#090D16] px-4 py-6 text-center text-xs text-slate-400">
                    Sin eventos registrados todavía en este pozo.
                  </p>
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

            {/* TAB 3: Simulador IoT (solo en pozos activos editables) */}
            {showIotPanel && (
              <aside
                className={`flex flex-col gap-3 rounded-2xl border border-[#1F2937] bg-[#111827]/90 p-3.5 shadow-xl shadow-black/20 lg:h-fit ${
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
                        `Anemómetro ${activePozo?.codigo || "Pad"}`,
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
                        `Manifold ${activePozo?.set_activo || "SET"}`,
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
                  Dispara <code className="text-[#A3F700]">/api/telemetry/mock</code> sobre el
                  pozo activo seleccionado.
                </div>
              </aside>
            )}
          </main>
        )}

        {/* Navegación móvil inferior (en vista Detalle) */}
        {(!isGerencia || gerenciaView === "detalle") && (
          <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#1F2937] bg-[#090D16]/95 backdrop-blur-md lg:hidden">
            <div className={`grid ${showIotPanel ? "grid-cols-3" : "grid-cols-2"}`}>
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

              {showIotPanel && (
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
        )}

        {/* ==================== MODAL GERENCIA: ASIGNAR CUADRILLA Y HSE ==================== */}
        {showAssignModal && isGerencia && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setShowAssignModal(false)}
          >
            <div
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#1F2937] bg-[#111827] p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between border-b border-[#1F2937] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[#F5F3EA]">
                    Asignar Cuadrilla y HSE
                  </h2>
                  <p className="text-xs text-slate-400">
                    Supervisores pasan automáticamente a historial en su pozo previo; HSE suma pozos activos
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAssignModal(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1F2937]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleAssignSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-400">
                    Pozo Activo Destino
                  </label>
                  <select
                    value={assignPozoId ?? ""}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      setAssignPozoId(nextId);
                      const pozoObj = adminOverview?.pozos.find((p) => p.id === nextId);
                      setAssignUserIds(pozoObj ? pozoObj.asignados.map((u) => u.id) : []);
                    }}
                    className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2.5 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  >
                    {(adminOverview?.pozos ?? [])
                      .filter((p) => p.estado === "ACTIVO")
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.codigo} — {p.set_activo} (Etapa {p.etapa_actual})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-400">
                    Personal Disponible (Supervisores y HSE)
                  </label>
                  <div className="space-y-2">
                    {(adminOverview?.usuarios ?? []).map((u) => {
                      const checked = assignUserIds.includes(u.id);
                      return (
                        <label
                          key={u.id}
                          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition ${
                            checked
                              ? "border-[#A3F700] bg-[#A3F700]/10"
                              : "border-[#1F2937] bg-[#090D16] hover:border-slate-600"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setAssignUserIds((prev) =>
                                  prev.includes(u.id)
                                    ? prev.filter((id) => id !== u.id)
                                    : [...prev, u.id]
                                )
                              }
                              className="h-4 w-4 accent-[#A3F700]"
                            />
                            <div>
                              <p className="text-xs font-bold text-[#F5F3EA]">
                                {u.nombre}{" "}
                                <span className="font-mono text-[10px] text-[#A3F700]">
                                  ({u.legajo})
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {u.cargo} ·{" "}
                                {u.pozos_activos.length > 0
                                  ? `Actual: ${u.pozos_activos.join(", ")}`
                                  : "Sin pozo activo"}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              u.rol === "HSE"
                                ? "bg-sky-500/15 text-sky-300"
                                : "bg-[#111827] text-slate-300"
                            }`}
                          >
                            {u.rol}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAssignModal(false)}
                    className="rounded-xl border border-[#1F2937] bg-[#090D16] px-4 py-2 text-xs font-semibold text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction !== null || assignUserIds.length === 0}
                    className="rounded-xl bg-[#A3F700] px-4 py-2 text-xs font-extrabold text-[#090D16] hover:bg-[#b5ff2e] disabled:opacity-50"
                  >
                    {busyAction === "assign" ? "Guardando..." : "Confirmar Asignación"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ==================== MODAL GERENCIA: NUEVO POZO ACTIVO ==================== */}
        {showNewPozoModal && isGerencia && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setShowNewPozoModal(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl border border-[#1F2937] bg-[#111827] p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between border-b border-[#1F2937] pb-3">
                <h2 className="text-base font-bold text-[#F5F3EA]">Dar de Alta Pozo Activo</h2>
                <button
                  type="button"
                  onClick={() => setShowNewPozoModal(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1F2937]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleCreatePozoSubmit} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-400">
                    Código del Pad / Pozo
                  </label>
                  <input
                    type="text"
                    value={newPozoCodigo}
                    onChange={(e) => setNewPozoCodigo(e.target.value.toUpperCase())}
                    placeholder="Ej. PAD-LA-AMARGACHICA-09"
                    className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-sm font-mono text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-400">
                    Nombre / Yacimiento
                  </label>
                  <input
                    type="text"
                    value={newPozoNombre}
                    onChange={(e) => setNewPozoNombre(e.target.value)}
                    placeholder="Ej. La Amarga Chica — Pad 09"
                    className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Set de Fractura
                    </label>
                    <input
                      type="text"
                      value={newPozoSet}
                      onChange={(e) => setNewPozoSet(e.target.value.toUpperCase())}
                      placeholder="SET-05"
                      className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-sm font-mono text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Etapa Inicial
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={newPozoEtapa}
                      onChange={(e) => setNewPozoEtapa(e.target.value)}
                      className="w-full rounded-xl border border-[#1F2937] bg-[#090D16] px-3 py-2 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                      required
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowNewPozoModal(false)}
                    className="rounded-xl border border-[#1F2937] bg-[#090D16] px-4 py-2 text-xs font-semibold text-slate-300"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="rounded-xl bg-[#A3F700] px-4 py-2 text-xs font-extrabold text-[#090D16] hover:bg-[#b5ff2e] disabled:opacity-50"
                  >
                    {busyAction === "create-pozo" ? "Creando..." : "Crear Pozo"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* ==================== VISTA IMPRIMIBLE PDF DEL PARTE GERENCIAL ==================== */}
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
                {activePozo
                  ? `Pozo: ${activePozo.codigo} (${activePozo.estado}) · Set: ${activePozo.set_activo} · Etapa: ${activePozo.etapa_actual}`
                  : "Sin pozo seleccionado"}
              </p>
            </div>
            <div className="text-right text-xs text-slate-600">
              <p>
                <span className="font-semibold text-slate-800">Emitido por:</span>{" "}
                {auth.usuario.nombre} ({auth.usuario.legajo} · {auth.usuario.cargo})
              </p>
              <p className="mt-0.5">
                <span className="font-semibold text-slate-800">Fecha/Hora:</span>{" "}
                {printedAt || new Date().toLocaleString("es-AR")}
              </p>
            </div>
          </div>
        </header>

        <section className="mt-5">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Resumen Ejecutivo y KPIs del Pozo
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
                <th className="border border-slate-300 px-3 py-2">Alertas</th>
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

        <section className="mt-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Alertas ({dashboard?.alertas.length ?? 0})
          </h2>
          {(dashboard?.alertas.length ?? 0) === 0 ? (
            <p className="rounded border border-slate-200 p-3 text-xs text-slate-600">
              Sin alertas registradas en este pozo.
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

        <section className="mt-6">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Bitácora Cronológica y Evidencia Trazable
          </h2>
          {chronologicalEventos.length === 0 ? (
            <p className="rounded border border-slate-200 p-3 text-xs text-slate-600">
              Sin eventos registrados en este pozo.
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
