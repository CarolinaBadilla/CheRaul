"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ClipboardList,
  Cpu,
  Database,
  Gauge,
  Info,
  LayoutGrid,
  Lock,
  LogOut,
  MessageSquare,
  MoreVertical,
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
type MobileTab = "chat" | "alertas" | "bitacora" | "iot";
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
  "¿Cómo cerró la última etapa?",
  "Resumen de desvíos del pozo",
  "Alertas HSE registradas",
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

function getCompactRiskLabel(
  nivel: "VERDE" | "AMARILLO" | "ROJO",
  motivo: string
): string {
  const lower = motivo.toLowerCase();
  if (nivel === "ROJO") {
    if (lower.includes("log")) return "ROJO · Logística";
    if (lower.includes("hse")) return "ROJO · HSE";
    if (lower.includes("energ")) return "ROJO · Energía";
    return "ROJO · Crítico";
  }
  if (nivel === "AMARILLO") {
    if (lower.includes("log")) return "AMARILLO · Logística";
    if (lower.includes("hse")) return "AMARILLO · HSE";
    if (lower.includes("energ")) return "AMARILLO · Energía";
    return "AMARILLO · Alerta";
  }
  return "VERDE · Normal";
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
      text: `Estás consultando el historial del pozo cerrado ${pozo.codigo}. Podés revisar la bitácora, consultar a Che, Raúl o exportar el Parte PDF.`,
      timestamp: new Date().toISOString(),
    };
  }
  if (user.rol === "GERENCIA") {
    return {
      id: `welcome-${Date.now()}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Vista ejecutiva en ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Consultame sobre NPT, alertas o SOPs.`,
      timestamp: new Date().toISOString(),
    };
  }
  return {
    id: `welcome-${Date.now()}`,
    sender: "assistant",
    author: "Che, Raúl",
    text: `Conectado a ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Reportá novedades por voz, texto o foto.`,
    timestamp: new Date().toISOString(),
  };
}

export default function HomePage() {
  const [hydrated, setHydrated] = useState(false);
  const [auth, setAuth] = useState<StoredAuth | null>(null);

  // Login form state (Nombre + PIN únicamente)
  const [nombreInput, setNombreInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [operatorSuggestions, setOperatorSuggestions] = useState<string[]>([]);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  // Navigation & compact mobile UI states
  const [selectedPozoId, setSelectedPozoId] = useState<number | null>(null);
  const [wellDropdownOpen, setWellDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileKpiExpanded, setMobileKpiExpanded] = useState(false);
  const [mobileCrewExpanded, setMobileCrewExpanded] = useState(false);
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

  useEffect(() => {
    void fetch(`${API_URL}/api/auth/operators`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { operadores?: string[] } | null) => {
        if (data?.operadores) {
          setOperatorSuggestions(data.operadores);
        }
      })
      .catch(() => {});
  }, []);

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
  const isGerencia = auth?.usuario.rol === "GERENCIA";
  const isReadOnlyWell = Boolean(activePozo?.solo_lectura || isGerencia);

  const handleSelectWell = async (pozo: PozoOption, switchToDetail = true) => {
    if (!auth) return;
    setWellDropdownOpen(false);
    setMobileMenuOpen(false);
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
    const cleanName = nombreInput.trim();
    const cleanPin = pinInput.trim();
    if (cleanName.length < 2 || cleanPin.length < 4) {
      setLoginError("Ingresá tu nombre y PIN de 4 dígitos.");
      return;
    }

    setLoginLoading(true);
    try {
      const resp = await fetch(`${API_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre: cleanName, pin: cleanPin }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "Nombre o PIN incorrecto." }));
        setLoginError(err.detail || "Nombre o PIN incorrecto.");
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
      setLoginError("No se pudo conectar con el servidor.");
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
    setMobileMenuOpen(false);
    setPinInput("");
  };

  const handleSeedDemo = async () => {
    if (!auth) return;
    setMobileMenuOpen(false);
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

      setStatusBanner("Escenario Vaca Muerta reiniciado correctamente.");
      setMessages([
        {
          id: `seed-${Date.now()}`,
          sender: "system",
          author: "Inicio de Turno",
          text: `Turno reiniciado con ${result.pozos_cargados} pozos y ${result.sops_cargados} procedimientos SOP.`,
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
    setMobileMenuOpen(false);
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
          text: "Sin señal. El reporte quedó guardado en cola local para enviarse al volver la conexión.",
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
          text: "Sin conexión. Guardamos el reporte localmente para sincronizarlo automáticamente.",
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
      `¿Cerrar el pozo ${pozo.codigo}? Pasará a modo SOLO LECTURA y se liberarán las asignaciones activas.`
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
        `Pozo ${res.codigo} cerrado (${res.asignaciones_liberadas} asignaciones pasadas a historial).`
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
      <div className="flex min-h-screen items-center justify-center bg-[#0B0D11] text-base text-[#9CA3AF]">
        Cargando Che, Raúl...
      </div>
    );
  }

  // ==================== LOGIN LIMPIO POR NOMBRE + PIN ====================
  if (!auth) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0B0D11] p-5">
        <div className="w-full max-w-md rounded-3xl border border-[#242936] bg-[#14171F] p-7 shadow-2xl shadow-black/60 sm:p-8">
          <div className="mb-7 flex flex-col items-center text-center">
            <BrandLogo size="lg" />
            <p className="mt-5 text-lg font-bold leading-snug text-[#F5F3EA]">
              Un turno termina. La operación{" "}
              <span className="text-[#A3F700]">continúa.</span>
            </p>
            <p className="mt-1.5 text-sm font-medium text-[#9CA3AF]">
              Pase de turno por pozo · Vaca Muerta
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <label
                htmlFor="login-nombre"
                className="mb-2 block text-sm font-semibold text-[#9CA3AF]"
              >
                Nombre y Apellido
              </label>
              <input
                id="login-nombre"
                type="text"
                list="operadores-list"
                autoComplete="name"
                value={nombreInput}
                onChange={(e) => setNombreInput(e.target.value)}
                placeholder="Ingresá tu nombre y apellido"
                className="h-14 w-full rounded-2xl border border-[#242936] bg-[#0B0D11] px-4 text-base text-[#F5F3EA] placeholder-[#9CA3AF]/60 outline-none transition focus:border-[#A3F700]"
                required
              />
              {operatorSuggestions.length > 0 && (
                <datalist id="operadores-list">
                  {operatorSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              )}
            </div>

            <div>
              <label
                htmlFor="login-pin"
                className="mb-2 block text-sm font-semibold text-[#9CA3AF]"
              >
                PIN (4 dígitos)
              </label>
              <input
                id="login-pin"
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="••••"
                className="h-14 w-full rounded-2xl border border-[#242936] bg-[#0B0D11] px-4 font-mono text-xl tracking-[0.45em] text-[#F5F3EA] placeholder-[#9CA3AF]/50 outline-none transition focus:border-[#A3F700]"
                required
              />
            </div>

            {loginError && (
              <p className="rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-3 text-sm font-medium text-red-200">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="flex h-14 w-full items-center justify-center rounded-2xl bg-[#A3F700] text-base font-extrabold text-[#0B0D11] shadow-lg shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] active:scale-[0.99] disabled:opacity-50"
            >
              {loginLoading ? "Ingresando..." : "Ingresar al Turno"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  const canViewNpt = auth.usuario.rol === "GERENCIA";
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
  const compactRiskLabel = getCompactRiskLabel(riesgoGlobal, riesgoMotivo);

  const riskBadge =
    riesgoGlobal === "ROJO"
      ? {
          dot: "bg-red-500 animate-ping",
          solid: "bg-red-500",
          text: "text-red-300",
          border: "border-red-500/40 bg-red-500/10",
          pill: "border-red-500/40 bg-red-500/15 text-red-200",
        }
      : riesgoGlobal === "AMARILLO"
      ? {
          dot: "bg-amber-400",
          solid: "bg-amber-400",
          text: "text-amber-200",
          border: "border-amber-400/40 bg-amber-500/10",
          pill: "border-amber-400/40 bg-amber-500/15 text-amber-200",
        }
      : {
          dot: "bg-[#A3F700]",
          solid: "bg-[#A3F700]",
          text: "text-[#A3F700]",
          border: "border-[#A3F700]/35 bg-[#A3F700]/10",
          pill: "border-[#A3F700]/35 bg-[#A3F700]/15 text-[#A3F700]",
        };

  const activeWellsList = auth.pozosDisponibles.filter((p) => p.estado === "ACTIVO");
  const closedWellsList = auth.pozosDisponibles.filter((p) => p.estado === "CERRADO");

  const filteredAlerts = (dashboard?.alertas ?? []).filter(
    (al) => axisFilter === "TODOS" || al.eje === axisFilter
  );
  const totalAlerts = dashboard?.alertas.length ?? 0;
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
  const inDetailView = !isGerencia || gerenciaView === "detalle";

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
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#0B0D11] text-base text-[#F5F3EA] print:hidden lg:h-auto lg:min-h-screen lg:overflow-visible">
        {/* ==================== HEADER FIJO (sticky top-0 z-40) ==================== */}
        <header className="sticky top-0 z-40 shrink-0 border-b border-[#242936] bg-[#0B0D11]/95 backdrop-blur-md">
          <div className="mx-auto max-w-[1440px] px-3 py-2.5 md:px-5 md:py-3">
            <div className="flex items-center justify-between gap-2">
              {/* Izquierda: Logo + Selector Mis Pozos */}
              <div className="flex min-w-0 flex-1 items-center gap-2.5 md:gap-4">
                <div className="shrink-0 md:hidden">
                  <BrandIsotype className="h-9 w-9" cutoutColor="#0B0D11" />
                </div>
                <div className="hidden shrink-0 md:block">
                  <BrandLogo
                    size="sm"
                    subtitle="Pase de turno por pozo · Vaca Muerta Ops"
                  />
                </div>

                {/* Selector Mis Pozos */}
                <div className="relative min-w-0 flex-1 md:flex-initial">
                  <button
                    type="button"
                    onClick={() => {
                      setWellDropdownOpen((o) => !o);
                      setMobileMenuOpen(false);
                    }}
                    className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-[#242936] bg-[#14171F] px-3 text-left transition hover:border-[#323949] md:w-auto md:min-w-[240px]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                          activePozo?.estado === "ACTIVO" ? "bg-[#A3F700]" : "bg-red-500"
                        }`}
                      />
                      <span className="truncate text-sm font-bold text-[#F5F3EA] md:text-base">
                        {activePozo ? activePozo.codigo : "Mis Pozos"}
                      </span>
                    </div>
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                  </button>

                  {/* Backdrop para cerrar al tocar afuera en móvil */}
                  {wellDropdownOpen && (
                    <div
                      className="fixed inset-0 z-40 bg-black/50 md:hidden"
                      onClick={() => setWellDropdownOpen(false)}
                    />
                  )}

                  {/* Dropdown centrado y ancho completo en móvil (fixed inset-x-3 top-16) */}
                  {wellDropdownOpen && (
                    <div className="fixed inset-x-3 top-16 z-50 overflow-hidden rounded-2xl border border-[#242936] bg-[#14171F] shadow-2xl shadow-black/80 md:absolute md:inset-x-auto md:left-0 md:top-full md:mt-2 md:w-96">
                      {activeWellsList.length > 0 && (
                        <div className="p-2.5">
                          <p className="px-2 py-1 text-sm font-bold text-[#9CA3AF]">
                            Pozos Activos
                          </p>
                          {activeWellsList.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => void handleSelectWell(p, true)}
                              className={`mt-1 flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition ${
                                activePozo?.id === p.id
                                  ? "border border-[#A3F700]/40 bg-[#1A1E28]"
                                  : "hover:bg-[#1A1E28]"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-bold text-[#F5F3EA]">
                                  {p.codigo}
                                </p>
                                <p className="truncate text-sm text-[#9CA3AF]">
                                  {p.set_activo} · Etapa {p.etapa_actual}
                                </p>
                              </div>
                              <span className="shrink-0 rounded-full bg-[#A3F700] px-2.5 py-0.5 text-sm font-extrabold text-[#0B0D11]">
                                ● ACTIVO
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {closedWellsList.length > 0 && (
                        <div className="border-t border-[#242936] bg-[#0B0D11]/70 p-2.5">
                          <p className="px-2 py-1 text-sm font-bold text-[#9CA3AF]">
                            Historial · Cerrados
                          </p>
                          {closedWellsList.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => void handleSelectWell(p, true)}
                              className={`mt-1 flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition ${
                                activePozo?.id === p.id
                                  ? "border border-red-400/50 bg-red-500/15"
                                  : "hover:bg-[#14171F]"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-[#F5F3EA]">
                                  {p.codigo}
                                </p>
                                <p className="truncate text-sm text-[#9CA3AF]">
                                  Etapa {p.etapa_actual}
                                  {p.fecha_cierre ? ` · ${formatDate(p.fecha_cierre)}` : ""}
                                </p>
                              </div>
                              <span className="shrink-0 rounded-full bg-red-500/20 px-2.5 py-0.5 text-sm font-bold text-red-200">
                                ● CERRADO
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Derecha Móvil: Menú compacto (⋮) */}
              <div className="relative md:hidden">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen((o) => !o);
                    setWellDropdownOpen(false);
                  }}
                  aria-label="Abrir menú de acciones"
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#242936] bg-[#14171F] text-[#F5F3EA]"
                >
                  <MoreVertical className="h-5 w-5" />
                </button>

                {mobileMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40 bg-black/40"
                      onClick={() => setMobileMenuOpen(false)}
                    />
                    <div className="fixed right-3 top-16 z-50 w-64 overflow-hidden rounded-2xl border border-[#242936] bg-[#14171F] p-2 shadow-2xl shadow-black/80">
                      <div className="border-b border-[#242936] px-3 py-2.5">
                        <p className="truncate text-base font-bold text-[#F5F3EA]">
                          {auth.usuario.nombre}
                        </p>
                        <p className="truncate text-sm text-[#9CA3AF]">
                          {auth.usuario.cargo}
                        </p>
                      </div>

                      <div className="mt-1.5 space-y-1">
                        {isGerencia && (
                          <button
                            type="button"
                            onClick={() => {
                              setGerenciaView((v) => (v === "panel" ? "detalle" : "panel"));
                              setMobileMenuOpen(false);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                          >
                            <LayoutGrid className="h-5 w-5 text-[#9CA3AF]" />
                            {gerenciaView === "panel" ? "Ver Detalle Pozo" : "Panel Gerencia"}
                          </button>
                        )}

                        {activePozo && (
                          <button
                            type="button"
                            onClick={() => void handlePrintHandover()}
                            disabled={busyAction !== null}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                          >
                            <Printer className="h-5 w-5 text-[#9CA3AF]" />
                            Parte PDF
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleSeedDemo()}
                          disabled={busyAction !== null}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                        >
                          <Database className="h-5 w-5 text-[#9CA3AF]" />
                          Reiniciar Demo
                        </button>

                        <button
                          type="button"
                          onClick={handleLogout}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-red-300 hover:bg-red-500/15"
                        >
                          <LogOut className="h-5 w-5" />
                          Cerrar Sesión
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Derecha Desktop: Acciones limpias */}
              <div className="hidden items-center gap-2.5 md:flex">
                {isGerencia && (
                  <div className="inline-flex rounded-xl border border-[#242936] bg-[#14171F] p-1">
                    <button
                      type="button"
                      onClick={() => setGerenciaView("panel")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                        gerenciaView === "panel"
                          ? "bg-[#A3F700] text-[#0B0D11]"
                          : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                      }`}
                    >
                      <LayoutGrid className="h-4 w-4" />
                      Panel Gerencia
                    </button>
                    <button
                      type="button"
                      onClick={() => setGerenciaView("detalle")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                        gerenciaView === "detalle"
                          ? "bg-[#A3F700] text-[#0B0D11]"
                          : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                      }`}
                    >
                      <Building2 className="h-4 w-4" />
                      Ver Pozo
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleSeedDemo()}
                  disabled={busyAction !== null}
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-[#242936] bg-[#14171F] px-3.5 text-sm font-semibold text-[#F5F3EA] transition hover:border-[#323949] disabled:opacity-50"
                >
                  <Database className="h-4 w-4 text-[#9CA3AF]" />
                  {busyAction === "seed" ? "Reiniciando..." : "Reiniciar Demo"}
                </button>

                {activePozo && (
                  <button
                    type="button"
                    onClick={() => void handlePrintHandover()}
                    disabled={busyAction !== null}
                    className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-[#242936] bg-[#14171F] px-3.5 text-sm font-semibold text-[#F5F3EA] transition hover:border-[#323949] disabled:opacity-50"
                  >
                    <Printer className="h-4 w-4 text-[#9CA3AF]" />
                    {busyAction === "handover" ? "Preparando..." : "Parte PDF"}
                  </button>
                )}

                <div className="inline-flex h-11 items-center gap-2.5 rounded-xl border border-[#242936] bg-[#14171F] px-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#222733] text-sm font-bold text-[#F5F3EA]">
                    {getInitials(auth.usuario.nombre)}
                  </span>
                  <span className="max-w-[150px] truncate text-sm font-bold text-[#F5F3EA]">
                    {auth.usuario.nombre}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 text-sm font-semibold text-red-200 transition hover:bg-red-500/20"
                >
                  <LogOut className="h-4 w-4" />
                  Cerrar Sesión
                </button>
              </div>
            </div>

            {/* KPIs: NPT visible SOLO para GERENCIA; Supervisor/HSE ven únicamente Estado Operativo */}
            {inDetailView && activePozo && (
              <>
                {/* Móvil (< 768px): barra compacta desplegable */}
                <div className="mt-2 md:hidden">
                  <button
                    type="button"
                    onClick={() => setMobileKpiExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#242936] bg-[#14171F] px-3 py-2 text-left"
                  >
                    {canViewNpt ? (
                      <div className="flex min-w-0 items-center gap-2 text-sm font-bold">
                        <span className="text-[#F5F3EA]">{nptMinutos} min</span>
                        <span className="text-[#9CA3AF]">·</span>
                        <span className="font-mono text-[#F5F3EA]">
                          USD {nptUsd.toLocaleString("es-AR")}
                        </span>
                      </div>
                    ) : (
                      <span className="text-sm font-semibold text-[#9CA3AF]">
                        Estado Operativo
                      </span>
                    )}

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-bold ${riskBadge.pill}`}
                      >
                        <span className={`h-2 w-2 rounded-full ${riskBadge.solid}`} />
                        {compactRiskLabel}
                      </span>
                      {mobileKpiExpanded ? (
                        <ChevronUp className="h-4 w-4 text-[#9CA3AF]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#9CA3AF]" />
                      )}
                    </div>
                  </button>

                  {mobileKpiExpanded && (
                    <div className="mt-2 space-y-2 rounded-xl border border-[#242936] bg-[#14171F] p-3">
                      {canViewNpt && (
                        <div className="border-b border-[#242936] pb-2">
                          <p className="text-sm font-bold text-[#F5F3EA]">
                            NPT: {nptMinutos} min · USD {nptUsd.toLocaleString("es-AR")}
                          </p>
                          <p className="text-sm text-[#9CA3AF]">
                            Tiempo No Productivo (equipo detenido) · Impacto estimado en USD
                          </p>
                        </div>
                      )}
                      <div>
                        <p className="text-sm font-bold text-[#9CA3AF]">
                          Estado Operativo y Riesgo
                        </p>
                        <p className={`text-sm font-extrabold ${riskBadge.text}`}>
                          {riesgoMotivo}
                        </p>
                        <p className="mt-0.5 text-sm text-[#9CA3AF]">
                          {activePozo.codigo} · {activePozo.set_activo} · Etapa{" "}
                          {activePozo.etapa_actual}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Desktop (>= 768px) */}
                <div
                  className={`mt-3 hidden gap-3 md:grid ${
                    canViewNpt ? "md:grid-cols-2" : "md:grid-cols-1"
                  }`}
                >
                  {canViewNpt && (
                    <div
                      title="Tiempo No Productivo (equipo detenido) · Impacto estimado en USD"
                      className="flex items-center justify-between gap-3 rounded-2xl border border-[#242936] bg-[#14171F] px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-bold uppercase tracking-wide text-[#9CA3AF]">
                            NPT Detectado / En Riesgo
                          </p>
                          <Info className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                        </div>
                        <div className="mt-1 flex flex-wrap items-baseline gap-3">
                          <span className="text-2xl font-extrabold text-[#F5F3EA]">
                            {nptMinutos} min
                          </span>
                          <span className="rounded-lg border border-[#323949] bg-[#222733] px-2.5 py-0.5 font-mono text-base font-bold text-[#F5F3EA]">
                            USD {nptUsd.toLocaleString("es-AR")}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-[#9CA3AF]">
                          Tiempo No Productivo (equipo detenido) · Impacto estimado en USD
                        </p>
                      </div>
                      <Clock className="h-6 w-6 shrink-0 text-[#9CA3AF]" />
                    </div>
                  )}

                  <div
                    className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${riskBadge.border}`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold uppercase tracking-wide text-[#9CA3AF]">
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
                        <span className={`truncate text-base font-extrabold ${riskBadge.text}`}>
                          {riesgoMotivo}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-[#9CA3AF]">
                        {activePozo.codigo} · {activePozo.set_activo} · Etapa{" "}
                        {activePozo.etapa_actual}
                      </p>
                    </div>
                    {riesgoGlobal === "VERDE" ? (
                      <ShieldCheck className="h-6 w-6 shrink-0 text-[#A3F700]" />
                    ) : (
                      <ShieldAlert className={`h-6 w-6 shrink-0 ${riskBadge.text}`} />
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Banner Pozo Cerrado — Solo Lectura */}
        {inDetailView && isClosedWell && activePozo && (
          <div className="shrink-0 border-b border-red-500/35 bg-red-500/15 px-3 py-2 text-red-100 md:px-5">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex items-center gap-2 font-bold">
                <Lock className="h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  Pozo Cerrado — Modo Consulta Histórica (Solo Lectura)
                  {activePozo.fecha_cierre
                    ? ` · ${formatDate(activePozo.fecha_cierre)}`
                    : ""}
                </span>
              </div>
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

        {/* Notificación inline */}
        {statusBanner && (
          <div className="shrink-0 border-b border-[#242936] bg-[#14171F] px-3 py-2 text-sm text-[#F5F3EA] md:px-5">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#A3F700]" />
                {statusBanner}
              </span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="p-1 text-[#9CA3AF] hover:text-[#F5F3EA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ==================== PANEL GERENCIAL (GERENCIA) ==================== */}
        {isGerencia && gerenciaView === "panel" ? (
          <main className="mx-auto w-full max-w-[1440px] flex-1 overflow-y-auto p-4 pb-8 md:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-extrabold text-[#F5F3EA]">
                  Panel de Operaciones · Vaca Muerta
                </h1>
                <p className="mt-1 text-base text-[#9CA3AF]">
                  Comparativa de NPT, riesgo operativo, cierre de pozos y cuadrillas
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openAssignModal()}
                  className="inline-flex h-12 items-center gap-2 rounded-xl border border-[#242936] bg-[#14171F] px-4 text-base font-bold text-[#F5F3EA] transition hover:border-[#323949]"
                >
                  <UserPlus className="h-5 w-5 text-[#9CA3AF]" />
                  Asignar Cuadrilla y HSE
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewPozoModal(true)}
                  className="inline-flex h-12 items-center gap-2 rounded-xl bg-[#A3F700] px-4 text-base font-extrabold text-[#0B0D11] transition hover:bg-[#b5ff2e]"
                >
                  <Plus className="h-5 w-5" />
                  Nuevo Pozo Activo
                </button>
              </div>
            </div>

            {/* Pestañas Pozos Activos vs Cerrados */}
            <div className="mb-5 inline-flex rounded-xl border border-[#242936] bg-[#14171F] p-1">
              <button
                type="button"
                onClick={() => setGerenciaTab("ACTIVOS")}
                className={`rounded-lg px-4 py-2 text-sm font-bold transition ${
                  gerenciaTab === "ACTIVOS"
                    ? "bg-[#A3F700] text-[#0B0D11]"
                    : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                }`}
              >
                Pozos Activos ({adminActivosCount})
              </button>
              <button
                type="button"
                onClick={() => setGerenciaTab("CERRADOS")}
                className={`rounded-lg px-4 py-2 text-sm font-bold transition ${
                  gerenciaTab === "CERRADOS"
                    ? "bg-red-500/20 text-red-200 ring-1 ring-red-400/45"
                    : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                }`}
              >
                Pozos Cerrados ({adminCerradosCount})
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {adminPozosFiltered.map((p) => {
                const pRiskColor =
                  p.riesgo_global === "ROJO"
                    ? "border-red-500/40 bg-red-500/10 text-red-200"
                    : p.riesgo_global === "AMARILLO"
                    ? "border-amber-400/40 bg-amber-500/10 text-amber-200"
                    : "border-[#A3F700]/35 bg-[#A3F700]/10 text-[#A3F700]";

                return (
                  <article
                    key={p.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#242936] bg-[#14171F] p-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h2 className="text-lg font-extrabold text-[#F5F3EA]">
                            {p.codigo}
                          </h2>
                          <p className="text-sm text-[#9CA3AF]">{p.nombre}</p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-3 py-1 text-sm font-extrabold ${
                            p.estado === "ACTIVO"
                              ? "bg-[#A3F700] text-[#0B0D11]"
                              : "bg-red-500/20 text-red-200"
                          }`}
                        >
                          {p.estado === "ACTIVO" ? "● ACTIVO" : "● CERRADO"}
                        </span>
                      </div>

                      <p className="mt-2 font-mono text-sm text-[#9CA3AF]">
                        {p.set_activo} · Etapa {p.etapa_actual}
                        {p.fecha_cierre ? ` · Cerrado ${formatDate(p.fecha_cierre)}` : ""}
                      </p>

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-[#242936] bg-[#0B0D11] p-3">
                          <p className="text-sm font-semibold text-[#9CA3AF]">NPT</p>
                          <p className="mt-0.5 text-xl font-extrabold text-[#F5F3EA]">
                            {p.npt_minutos} min
                          </p>
                          <p className="font-mono text-sm font-bold text-[#F5F3EA]">
                            USD {p.npt_usd.toLocaleString("es-AR")}
                          </p>
                        </div>

                        <div className={`rounded-xl border p-3 ${pRiskColor}`}>
                          <p className="text-sm font-semibold opacity-85">Estado</p>
                          <p className="mt-0.5 text-sm font-extrabold leading-snug">
                            {p.riesgo_motivo}
                          </p>
                          <p className="mt-1 text-sm opacity-85">
                            {p.total_eventos} eventos · {p.total_alertas} alertas
                          </p>
                        </div>
                      </div>

                      <div className="mt-4">
                        <p className="mb-2 text-sm font-bold text-[#9CA3AF]">
                          Cuadrilla y HSE ({p.asignados.length})
                        </p>
                        {p.asignados.length === 0 ? (
                          <p className="text-sm italic text-[#9CA3AF]/70">
                            Sin personal activo asignado.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {p.asignados.map((u) => (
                              <span
                                key={u.id}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242936] bg-[#0B0D11] px-2.5 py-1 text-sm font-semibold text-[#F5F3EA]"
                              >
                                {u.nombre}
                                <span className="text-sm text-[#9CA3AF]">({u.rol})</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#242936] pt-4">
                      <button
                        type="button"
                        onClick={() => {
                          const option = auth.pozosDisponibles.find((x) => x.id === p.id);
                          if (option) void handleSelectWell(option, true);
                        }}
                        className="h-11 flex-1 rounded-xl border border-[#242936] bg-[#0B0D11] px-3 text-sm font-bold text-[#F5F3EA] transition hover:border-[#323949]"
                      >
                        Ver Bitácora
                      </button>

                      {p.estado === "ACTIVO" && (
                        <>
                          <button
                            type="button"
                            onClick={() => openAssignModal(p.id)}
                            className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#242936] bg-[#0B0D11] text-[#F5F3EA] hover:border-[#323949]"
                            title="Asignar personal"
                          >
                            <UserPlus className="h-5 w-5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleClosePozo(p)}
                            className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-sm font-bold text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                          >
                            <Archive className="h-4 w-4" />
                            Cerrar Pozo
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </main>
        ) : (
          /* ==================== VISTA DETALLE DE POZO ==================== */
          <main
            className={`mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col gap-4 overflow-hidden p-2.5 md:p-5 lg:grid lg:overflow-visible ${
              showIotPanel
                ? "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_240px]"
                : "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
            }`}
          >
            {/* ==================== TAB 1: CHAT CHE, RAÚL ==================== */}
            <section
              className={`min-h-0 flex-1 flex-col rounded-2xl border border-[#242936] bg-[#14171F] lg:h-[calc(100vh-16rem)] ${
                activeTab === "chat" ? "flex" : "hidden lg:flex"
              }`}
            >
              {/* Cabecera del Chat */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#242936] px-3.5 py-2.5 md:px-4 md:py-3">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-5 w-5 text-[#9CA3AF]" />
                  <h2 className="text-base font-bold text-[#F5F3EA]">
                    {isClosedWell ? "Consulta Histórica" : 'Chat "Che, Raúl"'}
                  </h2>
                </div>

                {!isReadOnlyWell ? (
                  <div className="inline-flex rounded-xl border border-[#242936] bg-[#0B0D11] p-0.5 text-sm font-bold">
                    <button
                      type="button"
                      onClick={() => setChatMode("reporte")}
                      className={`rounded-lg px-3 py-1 transition ${
                        chatMode === "reporte"
                          ? "bg-[#A3F700] text-[#0B0D11]"
                          : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                      }`}
                    >
                      Reportar
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatMode("consulta")}
                      className={`rounded-lg px-3 py-1 transition ${
                        chatMode === "consulta"
                          ? "bg-[#A3F700] text-[#0B0D11]"
                          : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                      }`}
                    >
                      Relevo
                    </button>
                  </div>
                ) : (
                  <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-0.5 text-sm font-bold text-amber-200">
                    Solo Consulta
                  </span>
                )}
              </div>

              {/* Banner de Relevo de Cuadrilla */}
              {activePozo?.estado === "ACTIVO" && cuadrilla.length > 0 && (
                <div className="shrink-0 border-b border-[#242936] bg-[#0B0D11]/60 px-3.5 py-2 md:px-4 md:py-2.5">
                  <button
                    type="button"
                    onClick={() => setMobileCrewExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left md:pointer-events-none"
                  >
                    <div className="flex min-w-0 items-center gap-2 text-sm">
                      <Users className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                      <span className="truncate font-semibold text-[#F5F3EA]">
                        Cuadrilla ({cuadrilla.length}):{" "}
                        <span className="font-normal text-[#9CA3AF]">
                          {cuadrilla.map((m) => m.nombre.split(" ")[0]).join(", ")}
                        </span>
                      </span>
                    </div>
                    <span className="shrink-0 text-[#9CA3AF] md:hidden">
                      {mobileCrewExpanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </span>
                  </button>

                  <div
                    className={`${
                      mobileCrewExpanded ? "mt-2 block" : "hidden"
                    } md:mt-2 md:block`}
                  >
                    <div className="flex flex-wrap gap-1.5">
                      {cuadrilla.map((member) => {
                        const isMe = member.id === auth.usuario.id;
                        return (
                          <span
                            key={member.id}
                            className={`rounded-lg px-2.5 py-0.5 text-sm font-semibold ${
                              isMe
                                ? "border border-[#323949] bg-[#222733] text-[#F5F3EA]"
                                : "border border-[#242936] bg-[#14171F] text-[#9CA3AF]"
                            }`}
                          >
                            {member.nombre} ({member.rol === "HSE" ? "HSE" : isMe ? "Vos" : "Turno"})
                          </span>
                        );
                      })}
                    </div>

                    {ultimoRelevo && (
                      <div className="mt-2 rounded-xl border border-[#242936] bg-[#1A1E28] px-3 py-2 text-sm text-[#F5F3EA]">
                        <span className="mr-2 font-bold text-amber-300">
                          Pendiente relevo:
                        </span>
                        <span className="text-[#F5F3EA]/95">
                          {ultimoRelevo.operador} — {ultimoRelevo.resumen_tecnico}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Historial de Mensajes */}
              <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5 md:p-4">
                {messages.map((msg) => {
                  if (msg.sender === "system") {
                    return (
                      <div key={msg.id} className="flex justify-center">
                        <div className="max-w-[94%] rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 py-2 text-center text-sm text-[#9CA3AF]">
                          <span className="font-bold text-[#F5F3EA]">{msg.author}</span>
                          <span className="mx-1.5">·</span>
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
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#323949] bg-[#222733] text-sm font-bold text-[#F5F3EA]">
                          {getInitials(msg.author)}
                        </div>
                      ) : (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#242936] bg-[#0B0D11] p-1">
                          <BrandIsotype className="h-6 w-6" cutoutColor="#0B0D11" />
                        </div>
                      )}

                      <div
                        className={`max-w-[84%] rounded-2xl px-4 py-3 text-base leading-relaxed ${
                          isUser
                            ? "rounded-br-md border border-[#323949] bg-[#222733] text-[#F5F3EA]"
                            : "rounded-bl-md border border-[#242936] bg-[#1A1E28] text-[#F5F3EA]"
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-4 text-sm text-[#9CA3AF]">
                          <span className="font-bold text-[#F5F3EA]/90">{msg.author}</span>
                          <span className="font-mono">{formatTime(msg.timestamp)}</span>
                        </div>

                        <p className="whitespace-pre-wrap">{msg.text}</p>

                        {msg.fotoUrl && (
                          <a
                            href={resolveMediaUrl(msg.fotoUrl) || "#"}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-2.5 block overflow-hidden rounded-xl border border-[#242936]"
                          >
                            <img
                              src={resolveMediaUrl(msg.fotoUrl) || ""}
                              alt="Evidencia adjunta"
                              className="max-h-48 w-full object-cover"
                            />
                          </a>
                        )}

                        {(msg.categoria || (canViewNpt && (msg.nptMinutos ?? 0) > 0)) && (
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            {msg.categoria && (
                              <span className="rounded-md border border-[#323949] bg-[#0B0D11] px-2.5 py-0.5 text-sm font-semibold text-[#9CA3AF]">
                                {msg.categoria}
                              </span>
                            )}
                            {canViewNpt && (msg.nptMinutos ?? 0) > 0 && (
                              <span className="rounded-md bg-amber-400/20 px-2.5 py-0.5 text-sm font-bold text-amber-200">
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
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#242936] bg-[#0B0D11] p-1">
                      <BrandIsotype className="h-6 w-6" cutoutColor="#0B0D11" />
                    </div>
                    <div className="rounded-2xl rounded-bl-md border border-[#242936] bg-[#1A1E28] px-4 py-3 text-base text-[#9CA3AF]">
                      Che, Raúl está analizando...
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Chips rápidos */}
              {quickChips.length > 0 && (
                <div className="shrink-0 border-t border-[#242936] bg-[#0B0D11]/55 px-3.5 py-2">
                  <div className="flex gap-2 overflow-x-auto pb-0.5">
                    {quickChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={sendingChat}
                        onClick={() => void sendChatPayload(chip, null, null, "consulta")}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#242936] bg-[#14171F] px-3.5 py-1.5 text-sm font-medium text-[#F5F3EA] transition hover:border-[#323949] hover:bg-[#1A1E28] disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#9CA3AF]" />
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Vista previa foto pendiente */}
              {pendingPhotoUrl && !isReadOnlyWell && chatMode === "reporte" && (
                <div className="flex shrink-0 items-center justify-between border-t border-[#242936] bg-[#0B0D11] px-3.5 py-2">
                  <div className="flex items-center gap-3">
                    <img
                      src={resolveMediaUrl(pendingPhotoUrl) || ""}
                      alt="Vista previa"
                      className="h-11 w-11 rounded-lg border border-[#242936] object-cover"
                    />
                    <span className="text-sm font-semibold text-[#F5F3EA]">
                      Foto lista para enviar
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingPhotoUrl(null)}
                    className="p-2 text-[#9CA3AF] hover:text-[#F5F3EA]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              )}

              {/* Barra de entrada sin recortes */}
              <form
                onSubmit={handleChatSubmit}
                className="flex shrink-0 items-center gap-2 border-t border-[#242936] p-3"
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
                      aria-label="Adjuntar foto"
                      className="flex h-12 min-h-[48px] w-12 min-w-[48px] shrink-0 items-center justify-center rounded-xl border border-[#242936] bg-[#0B0D11] text-[#F5F3EA] transition hover:border-[#323949] disabled:opacity-50"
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
                      ? "Consultá el historial..."
                      : isGerencia || chatMode === "consulta"
                      ? "Preguntá sobre el turno..."
                      : "Escribí una novedad..."
                  }
                  disabled={sendingChat}
                  className="h-12 min-h-[48px] min-w-0 flex-1 rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] placeholder-[#9CA3AF] outline-none transition focus:border-[#A3F700]"
                />

                {(inputText.trim() || isReadOnlyWell || chatMode === "consulta") && (
                  <button
                    type="submit"
                    disabled={sendingChat || !inputText.trim()}
                    aria-label="Enviar mensaje"
                    className="flex h-12 min-h-[48px] w-12 min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-[#A3F700] text-[#0B0D11] shadow-md shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] disabled:opacity-40"
                  >
                    <Send className="h-5 w-5" />
                  </button>
                )}

                {!isReadOnlyWell && chatMode === "reporte" && !inputText.trim() && (
                  <AudioRecorder
                    disabled={sendingChat}
                    onAudioReady={(b64, mimeType) =>
                      void sendChatPayload("", b64, mimeType, "reporte")
                    }
                  />
                )}
              </form>
            </section>

            {/* ==================== TAB 2 & 3 (ALERTAS + BITÁCORA) ==================== */}
            <div
              className={`min-h-0 flex-1 flex-col gap-4 overflow-y-auto lg:flex lg:h-[calc(100vh-16rem)] lg:pr-1 ${
                activeTab === "alertas" || activeTab === "bitacora"
                  ? "flex"
                  : "hidden lg:flex"
              }`}
            >
              {/* ALERTAS */}
              <section
                className={`rounded-2xl border border-[#242936] bg-[#14171F] p-4 ${
                  activeTab === "alertas" ? "block" : "hidden lg:block"
                }`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-300" />
                    <h2 className="text-base font-bold text-[#F5F3EA]">
                      Alertas ({filteredAlerts.length})
                    </h2>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(["TODOS", "ENERGIA", "LOGISTICA", "HSE"] as const).map((axis) => (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => setAxisFilter(axis)}
                        className={`rounded-lg px-2.5 py-1 text-sm font-bold transition ${
                          axisFilter === axis
                            ? "bg-[#A3F700] text-[#0B0D11]"
                            : "border border-[#242936] bg-[#0B0D11] text-[#9CA3AF] hover:text-[#F5F3EA]"
                        }`}
                      >
                        {axis}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredAlerts.length === 0 ? (
                  <p className="rounded-xl border border-[#242936] bg-[#0B0D11] px-4 py-5 text-center text-base text-[#9CA3AF]">
                    Sin alertas para el filtro seleccionado.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {filteredAlerts.map((al) => (
                      <article
                        key={al.id}
                        className={`rounded-xl border p-4 ${
                          al.severidad === "ROJA"
                            ? "border-red-500/40 bg-red-500/10"
                            : "border-amber-400/40 bg-amber-500/10"
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="rounded-md border border-[#242936] bg-[#0B0D11] px-2.5 py-0.5 text-sm font-bold text-[#F5F3EA]">
                            {al.eje}
                          </span>
                          <span
                            className={`text-sm font-bold uppercase ${
                              al.severidad === "ROJA" ? "text-red-300" : "text-amber-200"
                            }`}
                          >
                            {al.severidad} · {formatTime(al.created_at)}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-[#F5F3EA]">{al.titulo}</h3>
                        <p className="mt-1 text-base leading-relaxed text-[#F5F3EA]/90">
                          {al.descripcion}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              {/* BITÁCORA */}
              <section
                className={`flex-1 rounded-2xl border border-[#242936] bg-[#14171F] p-4 ${
                  activeTab === "bitacora" ? "block" : "hidden lg:block"
                }`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#F5F3EA]">
                    Bitácora ({eventos.length})
                  </h2>
                  <span className="text-sm text-[#9CA3AF]">SHA-256</span>
                </div>

                {eventos.length === 0 ? (
                  <p className="rounded-xl border border-[#242936] bg-[#0B0D11] px-4 py-6 text-center text-base text-[#9CA3AF]">
                    Sin eventos registrados en este pozo.
                  </p>
                ) : (
                  <ol className="relative space-y-3 border-l-2 border-[#242936] pl-4">
                    {eventos.map((ev) => (
                      <li
                        key={ev.id}
                        className="relative rounded-xl border border-[#242936] bg-[#1A1E28] p-4"
                      >
                        <span className="absolute -left-[23px] top-5 h-3 w-3 rounded-full bg-[#323949] ring-4 ring-[#14171F]" />
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded border border-[#323949] bg-[#0B0D11] px-2 py-0.5 text-sm font-bold text-[#F5F3EA]">
                              {ev.categoria}
                            </span>
                            <span className="text-base font-bold text-[#F5F3EA]">
                              {ev.operador}
                            </span>
                          </div>
                          <span className="font-mono text-sm text-[#9CA3AF]">
                            {formatTime(ev.created_at)}
                          </span>
                        </div>

                        <p className="text-base leading-relaxed text-[#F5F3EA]/90">
                          {ev.resumen_tecnico}
                        </p>

                        {ev.foto_url && (
                          <a
                            href={resolveMediaUrl(ev.foto_url) || "#"}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-3 block overflow-hidden rounded-xl border border-[#242936]"
                          >
                            <img
                              src={resolveMediaUrl(ev.foto_url) || ""}
                              alt={`Evidencia evento ${ev.id}`}
                              className="max-h-40 w-full object-cover"
                            />
                          </a>
                        )}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded-lg border border-[#242936] bg-[#14171F] px-2.5 py-0.5 font-mono text-sm text-[#9CA3AF]">
                            #{ev.hash_integridad}
                          </span>
                          {canViewNpt && ev.npt_minutos > 0 && (
                            <span className="rounded-lg bg-amber-400/20 px-2.5 py-0.5 text-sm font-bold text-amber-200">
                              NPT {ev.npt_minutos} min
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>

            {/* ==================== TAB 4: SIMULADOR IoT ==================== */}
            {showIotPanel && (
              <aside
                className={`flex-col gap-3 overflow-y-auto rounded-2xl border border-[#242936] bg-[#14171F] p-4 lg:h-fit ${
                  activeTab === "iot" ? "flex flex-1" : "hidden lg:flex"
                }`}
              >
                <div className="flex items-center gap-2 border-b border-[#242936] pb-3">
                  <Cpu className="h-5 w-5 shrink-0 text-[#9CA3AF]" />
                  <div>
                    <h2 className="text-base font-bold text-[#F5F3EA]">Simulador IoT</h2>
                    <p className="text-sm text-[#9CA3AF]">Telemetría en vivo</p>
                  </div>
                </div>

                <div className="space-y-3">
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
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-[#242936] bg-[#1A1E28] p-3.5 text-left transition hover:border-[#323949] disabled:opacity-50"
                  >
                    <div>
                      <p className="text-base font-bold text-[#F5F3EA]">Viento 68 km/h</p>
                      <p className="text-sm text-[#9CA3AF]">Alerta HSE Roja</p>
                    </div>
                    <Wind className="h-5 w-5 shrink-0 text-[#9CA3AF]" />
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
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-[#242936] bg-[#1A1E28] p-3.5 text-left transition hover:border-[#323949] disabled:opacity-50"
                  >
                    <div>
                      <p className="text-base font-bold text-[#F5F3EA]">Presión 9800 psi</p>
                      <p className="text-sm text-[#9CA3AF]">Alerta Energía Roja</p>
                    </div>
                    <Gauge className="h-5 w-5 shrink-0 text-[#9CA3AF]" />
                  </button>
                </div>
              </aside>
            )}
          </main>
        )}

        {/* ==================== NAVEGACIÓN INFERIOR MÓVIL (14px LEGIBLE) ==================== */}
        {inDetailView && (
          <nav className="shrink-0 border-t border-[#242936] bg-[#0B0D11] lg:hidden">
            <div className={`grid ${showIotPanel ? "grid-cols-4" : "grid-cols-3"}`}>
              <button
                type="button"
                onClick={() => setActiveTab("chat")}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-sm font-bold transition ${
                  activeTab === "chat"
                    ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                    : "text-[#9CA3AF]"
                }`}
              >
                <MessageSquare className="h-5 w-5" />
                <span>Chat</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("alertas")}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-sm font-bold transition ${
                  activeTab === "alertas"
                    ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                    : "text-[#9CA3AF]"
                }`}
              >
                <AlertTriangle className="h-5 w-5" />
                <span>Alertas ({totalAlerts})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("bitacora")}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-sm font-bold transition ${
                  activeTab === "bitacora"
                    ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                    : "text-[#9CA3AF]"
                }`}
              >
                <ClipboardList className="h-5 w-5" />
                <span>Bitácora</span>
              </button>

              {showIotPanel && (
                <button
                  type="button"
                  onClick={() => setActiveTab("iot")}
                  className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-sm font-bold transition ${
                    activeTab === "iot"
                      ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                      : "text-[#9CA3AF]"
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
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#242936] bg-[#14171F] p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between border-b border-[#242936] pb-3">
                <div>
                  <h2 className="text-lg font-bold text-[#F5F3EA]">
                    Asignar Cuadrilla y HSE
                  </h2>
                  <p className="text-sm text-[#9CA3AF]">
                    Supervisores pasan a historial en su pozo anterior; HSE admite múltiples pozos
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAssignModal(false)}
                  className="rounded-lg p-2 text-[#9CA3AF] hover:bg-[#1A1E28]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleAssignSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-sm font-bold text-[#9CA3AF]">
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
                    className="h-12 w-full rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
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
                  <label className="mb-2 block text-sm font-bold text-[#9CA3AF]">
                    Personal Disponible
                  </label>
                  <div className="space-y-2">
                    {(adminOverview?.usuarios ?? []).map((u) => {
                      const checked = assignUserIds.includes(u.id);
                      return (
                        <label
                          key={u.id}
                          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5 transition ${
                            checked
                              ? "border-[#A3F700] bg-[#1A1E28]"
                              : "border-[#242936] bg-[#0B0D11]"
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
                              className="h-5 w-5 accent-[#A3F700]"
                            />
                            <div>
                              <p className="text-base font-bold text-[#F5F3EA]">{u.nombre}</p>
                              <p className="text-sm text-[#9CA3AF]">
                                {u.cargo} ·{" "}
                                {u.pozos_activos.length > 0
                                  ? `Actual: ${u.pozos_activos.join(", ")}`
                                  : "Sin pozo activo"}
                              </p>
                            </div>
                          </div>
                          <span className="rounded-md border border-[#323949] bg-[#222733] px-2.5 py-1 text-sm font-bold text-[#F5F3EA]">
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
                    className="h-12 rounded-xl border border-[#242936] bg-[#0B0D11] px-4 text-base font-semibold text-[#9CA3AF]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction !== null || assignUserIds.length === 0}
                    className="h-12 rounded-xl bg-[#A3F700] px-5 text-base font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                  >
                    {busyAction === "assign" ? "Guardando..." : "Confirmar"}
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
              className="w-full max-w-md rounded-2xl border border-[#242936] bg-[#14171F] p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between border-b border-[#242936] pb-3">
                <h2 className="text-lg font-bold text-[#F5F3EA]">Dar de Alta Pozo Activo</h2>
                <button
                  type="button"
                  onClick={() => setShowNewPozoModal(false)}
                  className="rounded-lg p-2 text-[#9CA3AF] hover:bg-[#1A1E28]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleCreatePozoSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                    Código del Pad / Pozo
                  </label>
                  <input
                    type="text"
                    value={newPozoCodigo}
                    onChange={(e) => setNewPozoCodigo(e.target.value.toUpperCase())}
                    placeholder="Ej. PAD-LA-AMARGACHICA-09"
                    className="h-12 w-full rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 font-mono text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                    Nombre / Yacimiento
                  </label>
                  <input
                    type="text"
                    value={newPozoNombre}
                    onChange={(e) => setNewPozoNombre(e.target.value)}
                    placeholder="Ej. La Amarga Chica — Pad 09"
                    className="h-12 w-full rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                      Set de Fractura
                    </label>
                    <input
                      type="text"
                      value={newPozoSet}
                      onChange={(e) => setNewPozoSet(e.target.value.toUpperCase())}
                      placeholder="SET-05"
                      className="h-12 w-full rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 font-mono text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                      Etapa Inicial
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={newPozoEtapa}
                      onChange={(e) => setNewPozoEtapa(e.target.value)}
                      className="h-12 w-full rounded-xl border border-[#242936] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                      required
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowNewPozoModal(false)}
                    className="h-12 rounded-xl border border-[#242936] bg-[#0B0D11] px-4 text-base font-semibold text-[#9CA3AF]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="h-12 rounded-xl bg-[#A3F700] px-5 text-base font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                  >
                    {busyAction === "create-pozo" ? "Creando..." : "Crear Pozo"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* ==================== VISTA IMPRIMIBLE PDF DEL PARTE ==================== */}
      <article className="hidden bg-white text-gray-900 print:block">
        <header className="border-b-2 border-[#0B0D11] pb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <BrandLogo
                size="md"
                variant="light"
                subtitle="Pase de turno por pozo · Vaca Muerta Ops"
              />
              <h1 className="mt-3 text-xl font-bold text-[#0B0D11]">
                {canViewNpt ? "Parte de Relevo Gerencial" : "Parte Operativo de Turno"}
              </h1>
              <p className="mt-0.5 text-sm text-gray-600">
                {activePozo
                  ? `Pozo: ${activePozo.codigo} (${activePozo.estado}) · Set: ${activePozo.set_activo} · Etapa: ${activePozo.etapa_actual}`
                  : "Sin pozo seleccionado"}
              </p>
            </div>
            <div className="text-right text-sm text-gray-600">
              <p>
                <span className="font-semibold text-gray-800">Emitido por:</span>{" "}
                {auth.usuario.nombre} ({auth.usuario.cargo})
              </p>
              <p className="mt-0.5">
                <span className="font-semibold text-gray-800">Fecha/Hora:</span>{" "}
                {printedAt || new Date().toLocaleString("es-AR")}
              </p>
            </div>
          </div>
        </header>

        <section className="mt-5">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-gray-500">
            Resumen del Pozo
          </h2>
          <table className="w-full border-collapse border border-gray-300 text-sm">
            <thead>
              <tr className="bg-[#F5F3EA] text-left text-sm uppercase text-[#0B0D11]">
                {canViewNpt && (
                  <>
                    <th className="border border-gray-300 px-3 py-2">NPT Acumulado</th>
                    <th className="border border-gray-300 px-3 py-2">Impacto Estimado</th>
                  </>
                )}
                <th className="border border-gray-300 px-3 py-2">
                  Estado Operativo y Riesgo
                </th>
                <th className="border border-gray-300 px-3 py-2">Eventos</th>
                <th className="border border-gray-300 px-3 py-2">Alertas</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                {canViewNpt && (
                  <>
                    <td className="border border-gray-300 px-3 py-2 font-bold text-gray-900">
                      {nptMinutos} min
                    </td>
                    <td className="border border-gray-300 px-3 py-2 font-mono font-bold text-[#0B0D11]">
                      USD {nptUsd.toLocaleString("es-AR")}
                    </td>
                  </>
                )}
                <td className="border border-gray-300 px-3 py-2 font-bold">
                  <span
                    className={`inline-block rounded px-2 py-0.5 text-sm ${
                      riesgoGlobal === "ROJO"
                        ? "bg-red-100 text-red-800"
                        : riesgoGlobal === "AMARILLO"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-[#A3F700]/35 text-[#0B0D11]"
                    }`}
                  >
                    {riesgoMotivo}
                  </span>
                </td>
                <td className="border border-gray-300 px-3 py-2">
                  {chronologicalEventos.length}
                </td>
                <td className="border border-gray-300 px-3 py-2">{totalAlerts}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="mt-6">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-gray-500">
            Alertas ({totalAlerts})
          </h2>
          {totalAlerts === 0 ? (
            <p className="rounded border border-gray-200 p-3 text-sm text-gray-600">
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
                  <div className="flex items-center justify-between text-sm font-bold">
                    <span className="text-gray-900">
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
                  <p className="mt-1 text-sm leading-relaxed text-gray-700">
                    {al.descripcion}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="mt-6">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-gray-500">
            Bitácora Cronológica y Evidencia Trazable
          </h2>
          {chronologicalEventos.length === 0 ? (
            <p className="rounded border border-gray-200 p-3 text-sm text-gray-600">
              Sin eventos registrados en este pozo.
            </p>
          ) : (
            <div className="space-y-3">
              {chronologicalEventos.map((ev, index) => (
                <div
                  key={ev.id}
                  className="break-inside-avoid rounded border border-gray-300 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-1.5 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-gray-900">#{index + 1}</span>
                      <span className="rounded bg-[#0B0D11] px-2 py-0.5 text-sm font-bold text-[#A3F700]">
                        {ev.categoria}
                      </span>
                      <span className="font-semibold text-gray-800">{ev.operador}</span>
                      <span className="text-gray-500">{formatTime(ev.created_at)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {canViewNpt && ev.npt_minutos > 0 && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-sm font-bold text-amber-800">
                          NPT: {ev.npt_minutos} min
                        </span>
                      )}
                      <span className="font-mono text-sm text-gray-600">
                        SHA-256: {ev.hash_integridad}
                      </span>
                    </div>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-gray-800">
                    {ev.resumen_tecnico}
                  </p>
                  {ev.foto_url && (
                    <div className="mt-2.5">
                      <img
                        src={resolveMediaUrl(ev.foto_url) || ""}
                        alt={`Evidencia fotográfica evento ${ev.id}`}
                        className="max-h-52 rounded border border-gray-300 object-contain"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <footer className="mt-8 border-t border-gray-300 pt-3 text-sm text-gray-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Che, Raúl · Pase de turno por pozo · Un turno termina. La operación continúa.
            </span>
            {reportSealHash && (
              <span className="font-mono font-semibold text-[#0B0D11]">
                Sello de Integridad (SHA-256): {reportSealHash}
              </span>
            )}
          </div>
        </footer>
      </article>
    </>
  );
}
