"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Cpu,
  Database,
  Download,
  Gauge,
  LayoutGrid,
  Lock,
  LogOut,
  MessageSquare,
  MoreVertical,
  Pencil,
  Plus,
  QrCode,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UserCog,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wind,
  X,
} from "lucide-react";

import AdminUsersPanel from "@/components/AdminUsersPanel";
import AudioRecorder from "@/components/AudioRecorder";
import BrandLogo, { BrandIsotype } from "@/components/BrandLogo";
import EquiposSection from "@/components/EquiposSection";
import OfflineQueueBanner, {
  OFFLINE_QUEUE_KEY,
  enqueueOfflineMessage,
} from "@/components/OfflineQueueBanner";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const AUTH_STORAGE_KEY = "cheraul_auth_v2";
const POST_LOGIN_REDIRECT_KEY = "cheraul_post_login_redirect";

type UserRole = "SUPERVISOR" | "HSE" | "MANTENIMIENTO" | "GERENCIA" | "ADMIN";
type AxisCategory = "ENERGIA" | "LOGISTICA" | "HSE";
type MobileTab = "chat" | "alertas" | "bitacora" | "iot" | "hse";
type ChatMode = "reporte" | "consulta";

interface AuthUser {
  id: number;
  legajo: string;
  dni?: string | null;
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
  equipo?: string | null;
  estado?: "ABIERTO" | "CERRADO";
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

interface PendingConfirmationEvent {
  pozo_id: number;
  turno_id: number;
  categoria: AxisCategory;
  equipo: string;
  estado: "ABIERTO" | "CERRADO";
  npt_minutos: number;
  resumen_tecnico: string;
  mensaje_original: string;
  foto_url: string | null;
  alerta: {
    eje: AxisCategory;
    severidad: "AMARILLA" | "ROJA";
    titulo: string;
    descripcion: string;
  } | null;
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
  pendientes_relevo?: EventoData[];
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

const HSE_LOTO_CHECKLIST = [
  { id: "viento", label: "Anemómetro calibrado (< 55 km/h para izaje/tolva)" },
  { id: "loto", label: "Energía Cero y candados LOTO en manifold de alta" },
  { id: "zona_roja", label: "Zona roja despejada y permisos de trabajo activos" },
  { id: "ripio", label: "Transitabilidad y huellas verificadas en acceso de ripio" },
  { id: "epp", label: "EPP completo y prueba radial cabina-pozo conforme" },
];

const RELEVO_CHIPS = [
  "¿Qué pasó en la última guardia?",
  "¿Quedaron alertas o temas abiertos?",
  "¿Estado de bombas, grúa y arena?",
];

const GERENCIA_CHIPS = [
  "Resumen ejecutivo del pozo",
  "Impacto acumulado de NPT (Tiempo No Productivo)",
  "Cumplimiento de reglas operativas y riesgos",
];

const HISTORICO_CHIPS = [
  "¿Cómo cerró la última etapa?",
  "Resumen de desvíos del pozo",
  "Alertas HSE registradas",
];

function limpiarTextoPlano(texto: string): string {
  return (texto || "")
    .replace(/[*#_`~]+/g, "")
    .replace(/\bNo Productividad Total\b/gi, "NPT (Tiempo No Productivo)")
    .replace(/\bSOPs\b/g, "reglas operativas de la empresa")
    .replace(/\bSOP\b/g, "regla operativa de la empresa")
    .trim();
}

function cleanDisplayText(raw: string): string {
  return limpiarTextoPlano(raw);
}

function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  // Normalizar rutas legacy /uploads/... a /api/uploads/... para el proxy inverso
  const normalized = trimmed.startsWith("/uploads/") ? `/api${trimmed}` : trimmed;
  return `${API_URL}${normalized}`;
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

function buildWellWelcome(
  user: AuthUser,
  pozo: PozoOption | null,
  mode: ChatMode = "reporte"
): ChatMessage {
  const suffix = mode === "consulta" ? "relevo" : "reporte";
  if (!pozo) {
    return {
      id: `welcome-${suffix}-${Date.now()}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Hola ${user.nombre}. Todavía no tenés un pozo asignado.`,
      timestamp: new Date().toISOString(),
    };
  }
  if (pozo.estado === "CERRADO") {
    return {
      id: `welcome-${suffix}-${pozo.id}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Estás consultando el historial del pozo cerrado ${pozo.codigo}. Podés revisar la bitácora, consultar eventos o descargar el Parte PDF.`,
      timestamp: new Date().toISOString(),
    };
  }
  if (user.rol === "GERENCIA") {
    return {
      id: `welcome-${suffix}-${pozo.id}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Vista ejecutiva en ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Consultame sobre NPT (Tiempo No Productivo), alertas o eventos del turno.`,
      timestamp: new Date().toISOString(),
    };
  }
  if (mode === "consulta") {
    return {
      id: `welcome-${suffix}-${pozo.id}`,
      sender: "assistant",
      author: "Che, Raúl",
      text: `Modo Relevo en ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Preguntame por texto o voz qué pasó en la guardia, alertas abiertas o pendientes.`,
      timestamp: new Date().toISOString(),
    };
  }
  return {
    id: `welcome-${suffix}-${pozo.id}`,
    sender: "assistant",
    author: "Che, Raúl",
    text: `Conectado a ${pozo.codigo} (${pozo.set_activo} · Etapa ${pozo.etapa_actual}). Cargá novedades por texto, voz o foto, o cambiá a Relevo para consultar la guardia.`,
    timestamp: new Date().toISOString(),
  };
}

export default function HomePage() {
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  const [auth, setAuth] = useState<StoredAuth | null>(null);

  // Login form state (DNI o Legajo + PIN)
  const [identificadorInput, setIdentificadorInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  // Navigation & UI states
  const [selectedPozoId, setSelectedPozoId] = useState<number | null>(null);
  const [wellDropdownOpen, setWellDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileKpiExpanded, setMobileKpiExpanded] = useState(false);
  const [mobileCrewExpanded, setMobileCrewExpanded] = useState(false);
  const [gerenciaView, setGerenciaView] = useState<"panel" | "detalle">("panel");
  const [gerenciaTab, setGerenciaTab] = useState<"ACTIVOS" | "CERRADOS">("ACTIVOS");
  const [adminSection, setAdminSection] = useState<"usuarios" | "equipos">("usuarios");
  const [showEquiposView, setShowEquiposView] = useState(false);
  const [activeTab, setActiveTab] = useState<MobileTab>("chat");
  const [chatMode, setChatMode] = useState<ChatMode>("reporte");

  // Flujo en 2 pasos (hilo activo + confirmación humana)
  const [draftEvent, setDraftEvent] = useState<Record<string, unknown> | null>(null);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmationEvent | null>(null);
  const [confirmingEvent, setConfirmingEvent] = useState(false);

  // HSE Audit checklist state per well
  const [hseChecksByWell, setHseChecksByWell] = useState<Record<number, string[]>>({});

  // Data state
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminOverviewData | null>(null);
  const [axisFilter, setAxisFilter] = useState<"TODOS" | AxisCategory>("TODOS");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Chat state: historiales independientes por pozo para "Reportar" y "Relevo"
  const [mensajesReportar, setMensajesReportar] = useState<Record<number, ChatMessage[]>>({});
  const [mensajesRelevo, setMensajesRelevo] = useState<Record<number, ChatMessage[]>>({});
  const [inputText, setInputText] = useState("");
  const [pendingPhotoUrl, setPendingPhotoUrl] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [queueVersion, setQueueVersion] = useState(0);

  // Text-to-Speech ("Voz de Raúl") encendida por defecto & avisos de audio
  const [vozActiva, setVozActiva] = useState(true);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingTtsMessageId, setLoadingTtsMessageId] = useState<string | null>(null);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);

  // Modal Mi Perfil (todos los usuarios)
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileNombre, setProfileNombre] = useState("");
  const [profileCargo, setProfileCargo] = useState("");
  const [profilePinActual, setProfilePinActual] = useState("");
  const [profilePinNuevo, setProfilePinNuevo] = useState("");
  const [profileError, setProfileError] = useState<string | null>(null);

  // Modals Gerencia: Asignar, Nuevo Pozo y Editar Pozo y Cuadrilla
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignPozoId, setAssignPozoId] = useState<number | null>(null);
  const [assignUserIds, setAssignUserIds] = useState<number[]>([]);

  const [showNewPozoModal, setShowNewPozoModal] = useState(false);
  const [newPozoCodigo, setNewPozoCodigo] = useState("");
  const [newPozoNombre, setNewPozoNombre] = useState("");
  const [newPozoSet, setNewPozoSet] = useState("SET-05");
  const [newPozoEtapa, setNewPozoEtapa] = useState("1");

  const [editingPozo, setEditingPozo] = useState<AdminPozoSummary | null>(null);
  const [editPozoCodigo, setEditPozoCodigo] = useState("");
  const [editPozoNombre, setEditPozoNombre] = useState("");
  const [editPozoSet, setEditPozoSet] = useState("");
  const [editPozoEtapa, setEditPozoEtapa] = useState("1");
  const [editPozoIntegrantes, setEditPozoIntegrantes] = useState<number[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsRequestIdRef = useRef(0);
  const audioNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showAudioNotice = useCallback((msg: string) => {
    setAudioNotice(msg);
    if (audioNoticeTimerRef.current) {
      clearTimeout(audioNoticeTimerRef.current);
    }
    audioNoticeTimerRef.current = setTimeout(() => {
      setAudioNotice(null);
      audioNoticeTimerRef.current = null;
    }, 5000);
  }, []);

  const authHeaders = useCallback(
    (token: string) => ({
      Authorization: `Bearer ${token}`,
    }),
    []
  );

  const stopPlayback = useCallback(() => {
    ttsRequestIdRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
    setLoadingTtsMessageId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (audioNoticeTimerRef.current) {
        clearTimeout(audioNoticeTimerRef.current);
      }
    };
  }, [stopPlayback]);

  const waitForSpeechVoices = useCallback((): Promise<SpeechSynthesisVoice[]> => {
    return new Promise((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        resolve([]);
        return;
      }
      const existing = window.speechSynthesis.getVoices();
      if (existing.length > 0) {
        resolve(existing);
        return;
      }

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.speechSynthesis.onvoiceschanged = null;
        resolve(window.speechSynthesis.getVoices());
      };

      const timeoutId = window.setTimeout(finish, 1200);
      window.speechSynthesis.onvoiceschanged = () => {
        window.clearTimeout(timeoutId);
        finish();
      };
    });
  }, []);

  const speakWithBrowserFallback = useCallback(
    async (msgId: string, text: string, reqId: number) => {
      if (ttsRequestIdRef.current !== reqId) return;
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setLoadingTtsMessageId(null);
        setSpeakingMessageId(null);
        return;
      }

      const textoLimpio = limpiarTextoPlano(text);
      if (!textoLimpio) {
        setLoadingTtsMessageId(null);
        setSpeakingMessageId(null);
        return;
      }

      try {
        const voices = await waitForSpeechVoices();
        if (ttsRequestIdRef.current !== reqId) return;

        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(textoLimpio);
        utterance.lang = "es-AR";
        utterance.rate = 1.0;
        utterance.pitch = 0.88;

        const normalizeName = (value: string) =>
          value
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase();

        const maleKeywords = [
          "tomas",
          "alvaro",
          "jorge",
          "pablo",
          "diego",
          "male",
        ];
        const preferredLangs = ["es-ar", "es-es", "es-mx", "es-419"];

        const spanishVoices = voices.filter((v) => {
          const lang = v.lang.toLowerCase();
          return preferredLangs.includes(lang) || lang.startsWith("es");
        });

        // Filtro único de voces masculinas (identidad fija de "Che, Raúl", sin depender del usuario ni rol)
        const maleSpanishVoices = spanishVoices.filter((v) => {
          const norm = normalizeName(v.name);
          return maleKeywords.some((kw) => norm.includes(kw));
        });

        const maleAnyVoices = voices.filter((v) => {
          const norm = normalizeName(v.name);
          return maleKeywords.some((kw) => norm.includes(kw));
        });

        const pickByLocalePriority = (list: SpeechSynthesisVoice[]) => {
          for (const locale of preferredLangs) {
            const match = list.find((v) => v.lang.toLowerCase() === locale);
            if (match) return match;
          }
          return list[0];
        };

        const preferred =
          pickByLocalePriority(maleSpanishVoices) ||
          pickByLocalePriority(spanishVoices) ||
          maleAnyVoices[0];
        if (preferred) {
          utterance.voice = preferred;
          utterance.lang = preferred.lang || "es-AR";
        }

        utterance.onend = () => {
          if (ttsRequestIdRef.current === reqId) {
            setSpeakingMessageId(null);
          }
        };
        utterance.onerror = () => {
          if (ttsRequestIdRef.current === reqId) {
            setSpeakingMessageId(null);
          }
        };

        setLoadingTtsMessageId(null);
        setSpeakingMessageId(msgId);
        window.speechSynthesis.speak(utterance);
      } catch {
        setLoadingTtsMessageId(null);
        setSpeakingMessageId(null);
      }
    },
    [waitForSpeechVoices]
  );

  const reproducirVoz = useCallback(
    async (msgId: string, rawText: string) => {
      if (speakingMessageId === msgId || loadingTtsMessageId === msgId) {
        stopPlayback();
        return;
      }

      const textoLimpio = limpiarTextoPlano(rawText);
      if (!textoLimpio) return;

      // Detener inmediatamente (pause + currentTime = 0) cualquier reproducción previa para evitar superposición
      stopPlayback();
      const reqId = ++ttsRequestIdRef.current;

      if (!auth?.token) {
        void speakWithBrowserFallback(msgId, textoLimpio, reqId);
        return;
      }

      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setLoadingTtsMessageId(msgId);
      try {
        const resp = await fetch(`${API_URL}/api/tts`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders(auth.token),
          },
          body: JSON.stringify({ text: textoLimpio }),
          signal: controller.signal,
        });

        if (ttsRequestIdRef.current !== reqId) return;

        const contentType = (resp.headers.get("content-type") || "").toLowerCase();
        if (!resp.ok || !contentType.startsWith("audio/")) {
          void speakWithBrowserFallback(msgId, textoLimpio, reqId);
          return;
        }

        const blob = await resp.blob();
        if (ttsRequestIdRef.current !== reqId || blob.size === 0) {
          if (ttsRequestIdRef.current === reqId) {
            void speakWithBrowserFallback(msgId, textoLimpio, reqId);
          }
          return;
        }

        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
          audioRef.current = null;
        }
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = null;
        }

        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audioRef.current = audio;
        audioUrlRef.current = url;

        audio.onended = () => {
          if (ttsRequestIdRef.current === reqId) {
            stopPlayback();
          }
        };
        audio.onerror = () => {
          if (ttsRequestIdRef.current === reqId) {
            if (audioRef.current) {
              audioRef.current.pause();
              audioRef.current.currentTime = 0;
              audioRef.current = null;
            }
            if (audioUrlRef.current) {
              URL.revokeObjectURL(audioUrlRef.current);
              audioUrlRef.current = null;
            }
            void speakWithBrowserFallback(msgId, textoLimpio, reqId);
          }
        };

        setLoadingTtsMessageId(null);
        setSpeakingMessageId(msgId);
        await audio.play();
      } catch {
        if (ttsRequestIdRef.current === reqId) {
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.currentTime = 0;
            audioRef.current = null;
          }
          if (audioUrlRef.current) {
            URL.revokeObjectURL(audioUrlRef.current);
            audioUrlRef.current = null;
          }
          void speakWithBrowserFallback(msgId, textoLimpio, reqId);
        }
      } finally {
        if (ttsAbortRef.current === controller) {
          ttsAbortRef.current = null;
        }
      }
    },
    [
      auth?.token,
      authHeaders,
      loadingTtsMessageId,
      speakWithBrowserFallback,
      speakingMessageId,
      stopPlayback,
    ]
  );

  const toggleVoiceMode = () => {
    setVozActiva((prev) => {
      const next = !prev;
      if (!next) {
        stopPlayback();
      }
      return next;
    });
  };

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

  const ensureWellThreads = useCallback(
    (user: AuthUser, pozo: PozoOption | null) => {
      if (!pozo) return;
      setMensajesReportar((prev) =>
        prev[pozo.id] && prev[pozo.id].length > 0
          ? prev
          : { ...prev, [pozo.id]: [buildWellWelcome(user, pozo, "reporte")] }
      );
      setMensajesRelevo((prev) =>
        prev[pozo.id] && prev[pozo.id].length > 0
          ? prev
          : { ...prev, [pozo.id]: [buildWellWelcome(user, pozo, "consulta")] }
      );
    },
    []
  );

  const updateWellMessages = useCallback(
    (
      pozo: PozoOption,
      user: AuthUser,
      mode: ChatMode,
      updater: (prev: ChatMessage[]) => ChatMessage[]
    ) => {
      const setter = mode === "consulta" ? setMensajesRelevo : setMensajesReportar;
      setter((prevMap) => {
        const current =
          prevMap[pozo.id] && prevMap[pozo.id].length > 0
            ? prevMap[pozo.id]
            : [buildWellWelcome(user, pozo, mode)];
        return {
          ...prevMap,
          [pozo.id]: updater(current),
        };
      });
    },
    []
  );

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
          setVozActiva(true);
          ensureWellThreads(parsed.usuario, currentWell);
          void refreshAuthAndPozos(parsed.token, parsed.pozoActivoId);
        }
      }
    } catch {
      // Ignorar sesión corrupta
    } finally {
      setHydrated(true);
    }
  }, [ensureWellThreads, refreshAuthAndPozos]);

  const activePozo: PozoOption | null =
    dashboard?.pozo ??
    auth?.pozosDisponibles.find((p) => p.id === selectedPozoId) ??
    auth?.pozosDisponibles[0] ??
    null;

  const isClosedWell = activePozo?.estado === "CERRADO";
  const isGerencia = auth?.usuario.rol === "GERENCIA";
  const isAdmin = auth?.usuario.rol === "ADMIN";
  const isHse = auth?.usuario.rol === "HSE";
  const isSupervisor = auth?.usuario.rol === "SUPERVISOR";
  const isReadOnlyWell = Boolean(activePozo?.solo_lectura || isGerencia || isAdmin);
  const activeChatMode: ChatMode = isReadOnlyWell ? "consulta" : chatMode;

  const visibleMessages: ChatMessage[] = (() => {
    if (!auth) return [];
    if (!activePozo) {
      return [buildWellWelcome(auth.usuario, null, activeChatMode)];
    }
    const map = activeChatMode === "consulta" ? mensajesRelevo : mensajesReportar;
    const stored = map[activePozo.id];
    if (stored && stored.length > 0) return stored;
    return [buildWellWelcome(auth.usuario, activePozo, activeChatMode)];
  })();

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [visibleMessages, activeChatMode, pendingConfirmation]);

  const handleSelectWell = async (pozo: PozoOption, switchToDetail = true) => {
    if (!auth) return;
    setWellDropdownOpen(false);
    setMobileMenuOpen(false);
    setShowEquiposView(false);
    setSelectedPozoId(pozo.id);
    setPendingPhotoUrl(null);
    setDraftEvent(null);
    setPendingConfirmation(null);
    setInputText("");
    setAxisFilter("TODOS");
    setChatMode(pozo.solo_lectura ? "consulta" : "reporte");
    if (switchToDetail) {
      setGerenciaView("detalle");
    }
    if (pozo.solo_lectura && (activeTab === "iot" || activeTab === "hse")) {
      setActiveTab("chat");
    }

    const updated: StoredAuth = {
      ...auth,
      pozoActivoId: pozo.id,
    };
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
    setAuth(updated);
    ensureWellThreads(auth.usuario, pozo);
    await fetchDashboard(auth.token, pozo.id);
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const cleanId = identificadorInput.trim();
    const cleanPin = pinInput.trim();
    if (cleanId.length < 2 || cleanPin.length < 4) {
      setLoginError("Ingresá tu DNI o Legajo y tu PIN de 4 dígitos.");
      return;
    }

    setLoginLoading(true);
    try {
      const resp = await fetch(`${API_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identificador: cleanId, pin: cleanPin }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "DNI, Legajo o PIN incorrecto." }));
        setLoginError(err.detail || "DNI, Legajo o PIN incorrecto.");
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
      setAdminSection("usuarios");
      setShowEquiposView(false);
      setChatMode(defaultWell?.solo_lectura ? "consulta" : "reporte");
      setActiveTab("chat");
      setDraftEvent(null);
      setPendingConfirmation(null);
      setVozActiva(true);
      setMensajesReportar(
        defaultWell
          ? { [defaultWell.id]: [buildWellWelcome(data.usuario, defaultWell, "reporte")] }
          : {}
      );
      setMensajesRelevo(
        defaultWell
          ? { [defaultWell.id]: [buildWellWelcome(data.usuario, defaultWell, "consulta")] }
          : {}
      );
      setStatusBanner(null);

      // Si venía de escanear un QR (/equipo/[token]) sin sesión, redirigir de vuelta de forma segura
      const pendingRedirect = window.sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
      if (pendingRedirect && /^\/equipo\/[A-Za-z0-9_-]{4,64}$/.test(pendingRedirect)) {
        window.sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
        router.push(pendingRedirect);
        return;
      }
      window.sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);

      if (defaultWell && data.usuario.rol !== "ADMIN") {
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
    stopPlayback();
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
    setAuth(null);
    setDashboard(null);
    setAdminOverview(null);
    setSelectedPozoId(null);
    setShowEquiposView(false);
    setAdminSection("usuarios");
    setMensajesReportar({});
    setMensajesRelevo({});
    setDraftEvent(null);
    setPendingConfirmation(null);
    setPendingPhotoUrl(null);
    setVozActiva(true);
    setStatusBanner(null);
    setWellDropdownOpen(false);
    setMobileMenuOpen(false);
    setPinInput("");
  };

  const openProfileModal = () => {
    if (!auth) return;
    setMobileMenuOpen(false);
    setProfileNombre(auth.usuario.nombre);
    setProfileCargo(auth.usuario.cargo);
    setProfilePinActual("");
    setProfilePinNuevo("");
    setProfileError(null);
    setShowProfileModal(true);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth) return;
    setProfileError(null);

    const payload: Record<string, string> = {
      nombre: profileNombre.trim(),
      cargo: profileCargo.trim(),
    };
    if (profilePinNuevo.trim()) {
      if (!profilePinActual.trim()) {
        setProfileError("Ingresá tu PIN actual para confirmar el cambio.");
        return;
      }
      payload.pin_actual = profilePinActual.trim();
      payload.pin_nuevo = profilePinNuevo.trim();
    }

    setBusyAction("profile");
    try {
      const resp = await fetch(`${API_URL}/api/usuarios/me`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo actualizar el perfil." }));
        setProfileError(err.detail || "No se pudo actualizar el perfil.");
        return;
      }
      const data: { usuario: AuthUser } = await resp.json();
      const updated: StoredAuth = {
        ...auth,
        usuario: data.usuario,
      };
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
      setAuth(updated);
      setShowProfileModal(false);
      setStatusBanner("Perfil actualizado correctamente.");
      if (selectedPozoId) {
        await fetchDashboard(auth.token, selectedPozoId);
      }
      if (isGerencia) {
        await fetchAdminOverview(auth.token);
      }
    } catch {
      setProfileError("Error de conexión al guardar el perfil.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedDemo = async () => {
    if (!auth) return;
    stopPlayback();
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

      // Limpiar cualquier reporte pendiente en cola offline local
      window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
      setQueueVersion((v) => v + 1);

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
      setDraftEvent(null);
      setPendingConfirmation(null);
      setAudioNotice(null);
      setHseChecksByWell({});
      setAxisFilter("TODOS");
      setInputText("");
      setChatMode(defaultWell?.solo_lectura ? "consulta" : "reporte");

      if (defaultWell) {
        await fetchDashboard(nextToken, defaultWell.id);
      }
      if (updated.usuario.rol === "GERENCIA") {
        await fetchAdminOverview(nextToken);
      }

      setStatusBanner("Pozos reiniciados en cero (VERDE · Normal).");
      const seedNotice: ChatMessage = {
        id: `seed-${Date.now()}`,
        sender: "system",
        author: "Inicio de Turno",
        text: "Pozo reiniciado en cero: 0 eventos, 0 alertas y operación en estado VERDE · Normal.",
        timestamp: new Date().toISOString(),
      };
      setMensajesReportar(defaultWell ? { [defaultWell.id]: [seedNotice] } : {});
      setMensajesRelevo(
        defaultWell
          ? { [defaultWell.id]: [buildWellWelcome(updated.usuario, defaultWell, "consulta")] }
          : {}
      );
    } catch {
      setStatusBanner("Error al reiniciar la demo.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async (targetPozo?: { id: number; codigo: string }) => {
    if (!auth) return;
    const well = targetPozo ?? activePozo;
    if (!well) return;
    setMobileMenuOpen(false);
    setBusyAction("pdf");
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/pozos/${well.id}/reporte.pdf`, {
        headers: authHeaders(auth.token),
      });
      if (!resp.ok) {
        throw new Error("No se pudo generar el informe PDF.");
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Informe_CheRaul_${well.codigo}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatusBanner(`Informe_CheRaul_${well.codigo}.pdf descargado.`);
    } catch {
      setStatusBanner("Error al descargar el archivo PDF.");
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

  const handleConfirmPendingEvent = async () => {
    if (!auth || !pendingConfirmation) return;
    setConfirmingEvent(true);
    setStatusBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/eventos/confirmar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify(pendingConfirmation),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo guardar el evento." }));
        throw new Error(err.detail || "No se pudo guardar el evento.");
      }
      const data = await resp.json();
      setPendingConfirmation(null);
      setDraftEvent(null);

      if (activePozo) {
        updateWellMessages(activePozo, auth.usuario, "reporte", (prev) => [
          ...prev,
          {
            id: `saved-${Date.now()}`,
            sender: "system",
            author: "Bitácora",
            text: `Evento confirmado y guardado en ${data.evento.categoria} (${data.evento.estado}).`,
            timestamp: new Date().toISOString(),
          },
        ]);
      }

      await fetchDashboard(auth.token, pendingConfirmation.pozo_id);
      if (isGerencia) {
        await fetchAdminOverview(auth.token);
      }
      setStatusBanner("Registro confirmado y guardado en la Bitácora.");
    } catch (err) {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        enqueueOfflineMessage({
          pozo_id: pendingConfirmation.pozo_id,
          turno_id: pendingConfirmation.turno_id,
          texto: pendingConfirmation.resumen_tecnico,
          foto_url: pendingConfirmation.foto_url,
        });
        setQueueVersion((v) => v + 1);
        setPendingConfirmation(null);
        setDraftEvent(null);
        if (activePozo) {
          updateWellMessages(activePozo, auth.usuario, "reporte", (prev) => [
            ...prev,
            {
              id: `queued-confirm-${Date.now()}`,
              sender: "system",
              author: "Cola Local",
              text: "Sin señal. El evento confirmado quedó en cola local para guardarse automáticamente.",
              timestamp: new Date().toISOString(),
            },
          ]);
        }
      } else {
        setStatusBanner(
          err instanceof Error ? err.message : "Error al confirmar y guardar el evento."
        );
      }
    } finally {
      setConfirmingEvent(false);
    }
  };

  const handleDiscardPendingEvent = () => {
    setPendingConfirmation(null);
    setDraftEvent(null);
    if (auth && activePozo) {
      updateWellMessages(activePozo, auth.usuario, "reporte", (prev) => [
        ...prev,
        {
          id: `discard-${Date.now()}`,
          sender: "system",
          author: "Registro descartado",
          text: "El borrador fue descartado y no se guardó en la Bitácora.",
          timestamp: new Date().toISOString(),
        },
      ]);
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

    const targetPozo = activePozo;
    const targetUser = auth.usuario;
    const effectiveMode: ChatMode = isReadOnlyWell
      ? "consulta"
      : overrideMode ?? chatMode;

    if (effectiveMode === "consulta" && !trimmed && !audioB64) {
      return;
    }

    setAudioNotice(null);
    const sentViaMic = Boolean(audioB64);

    const attachedPhoto = effectiveMode === "reporte" ? pendingPhotoUrl : null;
    const userMsgId = `user-${Date.now()}`;
    const userMsg: ChatMessage = {
      id: userMsgId,
      sender: "user",
      author: targetUser.nombre,
      text:
        limpiarTextoPlano(trimmed) ||
        (effectiveMode === "consulta"
          ? "🎙️ Consulta de voz enviada"
          : "🎙️ Reporte de voz enviado"),
      fotoUrl: attachedPhoto,
      timestamp: new Date().toISOString(),
    };

    updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [...prev, userMsg]);
    setInputText("");
    setPendingPhotoUrl(null);
    if (effectiveMode === "reporte") {
      setPendingConfirmation(null);
    }

    // Separación estricta: consultas de Relevo NUNCA van a la cola offline
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (effectiveMode === "consulta") {
        updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [
          ...prev,
          {
            id: `offline-query-${Date.now()}`,
            sender: "assistant",
            author: "Che, Raúl",
            text: "No pude responder por falta de conexión, probá de nuevo",
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      enqueueOfflineMessage({
        pozo_id: targetPozo.id,
        turno_id: targetPozo.turno_id,
        texto: trimmed || "Reporte de voz sin señal",
        foto_url: attachedPhoto,
      });
      setQueueVersion((v) => v + 1);
      updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [
        ...prev,
        {
          id: `queued-${Date.now()}`,
          sender: "system",
          author: "Cola Local",
          text: "Sin señal. El reporte operativo quedó en cola local y se enviará al recuperar conexión.",
          timestamp: new Date().toISOString(),
        },
      ]);
      return;
    }

    setSendingChat(true);
    try {
      const endpoint = sentViaMic ? `${API_URL}/api/chat/audio` : `${API_URL}/api/chat`;
      const apiModo =
        effectiveMode === "consulta"
          ? sentViaMic
            ? "RELEVO"
            : "consulta"
          : "reporte";

      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify({
          pozo_id: targetPozo.id,
          turno_id: targetPozo.turno_id,
          modo: apiModo,
          texto: trimmed,
          audio_b64: audioB64,
          mime_type: mimeType,
          foto_url: attachedPhoto,
          draft_event: effectiveMode === "reporte" ? draftEvent : null,
        }),
      });

      if (!resp.ok) {
        if (resp.status >= 500) {
          throw new Error("server_error");
        }
        const err = await resp.json().catch(() => ({ detail: "Acción no permitida." }));
        if (sentViaMic && resp.status === 400) {
          // Audio vacío o sin voz clara: quitar burbuja optimista y mostrar aviso discreto sin crear tarjetas
          updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) =>
            prev.filter((m) => m.id !== userMsgId)
          );
          showAudioNotice(limpiarTextoPlano(err.detail || "No se detectó voz clara en el audio"));
          return;
        }
        updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sender: "system",
            author: "Sistema",
            text: limpiarTextoPlano(err.detail || "No se pudo procesar el mensaje."),
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      const data = await resp.json();

      if (sentViaMic && typeof data.transcripcion === "string" && data.transcripcion.trim()) {
        const transcribedText = limpiarTextoPlano(data.transcripcion);
        updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) =>
          prev.map((m) =>
            m.id === userMsgId ? { ...m, text: `🎙️ ${transcribedText}` } : m
          )
        );
      }

      const aiMsgId = `ai-${Date.now()}`;
      const respuestaLimpia = limpiarTextoPlano(data.respuesta_chat || "");

      updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [
        ...prev,
        {
          id: aiMsgId,
          sender: "assistant",
          author: "Che, Raúl",
          text: respuestaLimpia,
          timestamp: new Date().toISOString(),
        },
      ]);

      if (vozActiva && respuestaLimpia) {
        void reproducirVoz(aiMsgId, respuestaLimpia);
      }

      if (effectiveMode === "reporte") {
        if (data.estado_flujo === "repregunta" && data.draft_event) {
          setDraftEvent(data.draft_event);
          setPendingConfirmation(null);
        } else if (data.estado_flujo === "pendiente_confirmacion" && data.pendiente_confirmacion) {
          setDraftEvent(null);
          setPendingConfirmation(data.pendiente_confirmacion);
        }
      }
    } catch {
      if (effectiveMode === "consulta") {
        updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [
          ...prev,
          {
            id: `err-query-${Date.now()}`,
            sender: "assistant",
            author: "Che, Raúl",
            text: "No pude responder por falta de conexión, probá de nuevo",
            timestamp: new Date().toISOString(),
          },
        ]);
      } else {
        enqueueOfflineMessage({
          pozo_id: targetPozo.id,
          turno_id: targetPozo.turno_id,
          texto: trimmed || "Reporte de voz sin señal",
          foto_url: attachedPhoto,
        });
        setQueueVersion((v) => v + 1);
        updateWellMessages(targetPozo, targetUser, effectiveMode, (prev) => [
          ...prev,
          {
            id: `queued-${Date.now()}`,
            sender: "system",
            author: "Cola Local",
            text: "Sin conexión. Guardamos el reporte operativo en cola local para sincronizarlo automáticamente.",
            timestamp: new Date().toISOString(),
          },
        ]);
      }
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
    if (!auth || !activePozo || isReadOnlyWell || !isSupervisor) return;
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
          ? `Alerta IoT: ${cleanDisplayText(result.alerta.titulo)}`
          : `Telemetría enviada (${valor} ${unidad}).`
      );
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Error de telemetría IoT.");
    } finally {
      setBusyAction(null);
    }
  };

  // ==================== ACCIONES HSE (AUDITORÍA REGLAS Y LOTO) ====================

  const currentHseChecked = activePozo ? hseChecksByWell[activePozo.id] ?? [] : [];

  const toggleHseCheck = (itemId: string) => {
    if (!activePozo) return;
    setHseChecksByWell((prev) => {
      const list = prev[activePozo.id] ?? [];
      const next = list.includes(itemId)
        ? list.filter((x) => x !== itemId)
        : [...list, itemId];
      return { ...prev, [activePozo.id]: next };
    });
  };

  const handleSubmitHseAudit = async () => {
    if (!activePozo || currentHseChecked.length === 0) return;
    const checkedLabels = HSE_LOTO_CHECKLIST.filter((i) =>
      currentHseChecked.includes(i.id)
    ).map((i) => i.label);
    const pendingCount = HSE_LOTO_CHECKLIST.length - checkedLabels.length;
    const summaryText = `Verificación HSE y bloqueos LOTO en ${activePozo.codigo}: ${checkedLabels.length}/${HSE_LOTO_CHECKLIST.length} puntos verificados (${checkedLabels.join("; ")}).${
      pendingCount > 0 ? ` Quedan ${pendingCount} puntos abiertos.` : " Verificación cerrada conforme."
    }`;
    setActiveTab("chat");
    setChatMode("reporte");
    await sendChatPayload(summaryText, null, null, "reporte");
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

  const openEditPozoModal = (pozo: AdminPozoSummary) => {
    setEditingPozo(pozo);
    setEditPozoCodigo(pozo.codigo);
    setEditPozoNombre(pozo.nombre);
    setEditPozoSet(pozo.set_activo);
    setEditPozoEtapa(String(pozo.etapa_actual));
    setEditPozoIntegrantes(pozo.asignados.map((u) => u.id));
  };

  const handleEditPozoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth || !editingPozo) return;

    setBusyAction("edit-pozo");
    setStatusBanner(null);
    try {
      const body: Record<string, unknown> = {
        codigo: editPozoCodigo.trim(),
        nombre: editPozoNombre.trim(),
        set_activo: editPozoSet.trim(),
        etapa_actual: Number(editPozoEtapa) || editingPozo.etapa_actual,
      };
      if (editingPozo.estado === "ACTIVO") {
        body.integrantes_ids = editPozoIntegrantes;
      }

      const resp = await fetch(`${API_URL}/api/admin/pozos/${editingPozo.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(auth.token),
        },
        body: JSON.stringify(body),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo actualizar el pozo." }));
        throw new Error(err.detail || "Error al actualizar pozo.");
      }
      const data = await resp.json();
      await refreshAuthAndPozos(auth.token, selectedPozoId);
      setEditingPozo(null);
      const notes =
        data.reasignaciones && data.reasignaciones.length > 0
          ? ` (${data.reasignaciones.join(" ")})`
          : "";
      setStatusBanner(`Pozo ${data.pozo.codigo} actualizado correctamente.${notes}`);
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : "Error al editar pozo.");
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
      <div className="flex h-[100dvh] max-h-[100dvh] flex-col items-center justify-center overflow-hidden bg-[#0B0D11] text-base text-[#9CA3AF]">
        Cargando Che, Raúl...
      </div>
    );
  }

  // ==================== LOGIN LIMPIO POR DNI O LEGAJO + PIN ====================
  if (!auth) {
    return (
      <main className="flex h-[100dvh] max-h-[100dvh] flex-col items-center justify-center overflow-y-auto bg-[#0B0D11] p-5">
        <div className="w-full max-w-md rounded-3xl border border-[#232834] bg-[#13161D] p-7 shadow-2xl shadow-black/60 sm:p-8">
          <div className="mb-7 flex flex-col items-center text-center">
            <BrandLogo size="lg" surfaceColor="#13161D" />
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
                htmlFor="login-identificador"
                className="mb-2 block text-sm font-semibold text-[#9CA3AF]"
              >
                DNI o Legajo
              </label>
              <input
                id="login-identificador"
                type="text"
                autoComplete="username"
                value={identificadorInput}
                onChange={(e) => setIdentificadorInput(e.target.value)}
                placeholder="Ingresá tu DNI o Legajo"
                className="h-14 w-full rounded-2xl border border-[#232834] bg-[#0B0D11] px-4 text-base text-[#F5F3EA] placeholder-[#9CA3AF]/60 outline-none transition focus:border-[#A3F700]"
                required
              />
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
                className="h-14 w-full rounded-2xl border border-[#232834] bg-[#0B0D11] px-4 font-mono text-xl tracking-[0.45em] text-[#F5F3EA] placeholder-[#9CA3AF]/50 outline-none transition focus:border-[#A3F700]"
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
          pill: "border-red-500/40 bg-red-500/15 text-red-200",
        }
      : riesgoGlobal === "AMARILLO"
      ? {
          dot: "bg-amber-400",
          solid: "bg-amber-400",
          text: "text-amber-200",
          pill: "border-amber-400/40 bg-amber-500/15 text-amber-200",
        }
      : {
          dot: "bg-[#A3F700]",
          solid: "bg-[#A3F700]",
          text: "text-[#A3F700]",
          pill: "border-[#A3F700]/35 bg-[#A3F700]/15 text-[#A3F700]",
        };

  const activeWellsList = auth.pozosDisponibles.filter((p) => p.estado === "ACTIVO");
  const closedWellsList = auth.pozosDisponibles.filter((p) => p.estado === "CERRADO");

  const filteredAlerts = (dashboard?.alertas ?? []).filter(
    (al) => axisFilter === "TODOS" || al.eje === axisFilter
  );
  const totalAlerts = dashboard?.alertas.length ?? 0;
  const eventos = dashboard?.eventos ?? [];
  const cuadrilla = dashboard?.cuadrilla ?? [];
  const pendientesRelevo =
    dashboard?.pendientes_relevo ??
    eventos.filter((ev) => (ev.estado || "CERRADO") === "ABIERTO");
  const ultimoRelevoAbierto = pendientesRelevo[0] ?? null;

  const quickChips = isClosedWell
    ? HISTORICO_CHIPS
    : isGerencia
    ? GERENCIA_CHIPS
    : chatMode === "consulta"
    ? RELEVO_CHIPS
    : [];

  const inDetailView = !isAdmin && !showEquiposView && (!isGerencia || gerenciaView === "detalle");
  const showIotPanel = inDetailView;
  const showHseAuditPanel = isHse && !isReadOnlyWell;
  const hasRightPanel = showIotPanel || showHseAuditPanel;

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
    <div className="flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-[#0B0D11] text-base text-[#F5F3EA]">
      {/* ==================== HEADER FIJO (sticky top-0 z-40) ==================== */}
      <header className="sticky top-0 z-40 shrink-0 border-b border-[#232834] bg-[#0B0D11]/95 backdrop-blur-md">
        <div className="mx-auto max-w-[1440px] px-3 py-2.5 md:px-5 md:py-3">
          <div className="flex items-center justify-between gap-2">
            {/* Izquierda: Logo transparente + Selector Mis Pozos */}
            <div className="flex min-w-0 flex-1 items-center gap-2.5 md:gap-4">
              <div className="shrink-0 md:hidden">
                <BrandIsotype className="h-9 w-9" cutoutColor="#0B0D11" />
              </div>
              <div className="hidden shrink-0 md:block">
                <BrandLogo
                  size="sm"
                  surfaceColor="#0B0D11"
                  subtitle="Pase de turno por pozo · Vaca Muerta Ops"
                />
              </div>

              {/* Selector Mis Pozos (oculto para rol ADMIN que no edita ni opera pozos) */}
              {!isAdmin ? (
                <div className="relative min-w-0 flex-1 md:flex-initial">
                <button
                  type="button"
                  onClick={() => {
                    setWellDropdownOpen((o) => !o);
                    setMobileMenuOpen(false);
                  }}
                  className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-[#232834] bg-[#13161D] px-3 text-left transition hover:border-[#323949] md:w-auto md:min-w-[240px]"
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

                {wellDropdownOpen && (
                  <div
                    className="fixed inset-0 z-40 bg-black/50 md:hidden"
                    onClick={() => setWellDropdownOpen(false)}
                  />
                )}

                {wellDropdownOpen && (
                  <div className="fixed inset-x-3 top-16 z-50 overflow-hidden rounded-2xl border border-[#232834] bg-[#13161D] shadow-2xl shadow-black/80 md:absolute md:inset-x-auto md:left-0 md:top-full md:mt-2 md:w-96">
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
                      <div className="border-t border-[#232834] bg-[#0B0D11]/70 p-2.5">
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
                                : "hover:bg-[#13161D]"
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
              ) : (
                <div className="inline-flex items-center gap-2 rounded-xl border border-[#A3F700]/35 bg-[#A3F700]/10 px-3 py-2 text-sm font-extrabold text-[#A3F700]">
                  <Shield className="h-4 w-4 shrink-0" />
                  <span>Panel Administrador</span>
                </div>
              )}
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
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232834] bg-[#13161D] text-[#F5F3EA]"
              >
                <MoreVertical className="h-5 w-5" />
              </button>

              {mobileMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40 bg-black/45"
                    onClick={() => setMobileMenuOpen(false)}
                  />
                  <div className="fixed right-3 top-16 z-50 w-64 overflow-hidden rounded-2xl border border-[#232834] bg-[#13161D] p-2 shadow-2xl shadow-black/80">
                    <div className="border-b border-[#232834] px-3 py-2.5">
                      <p className="truncate text-base font-bold text-[#F5F3EA]">
                        {auth.usuario.nombre}
                      </p>
                      <p className="truncate text-sm text-[#9CA3AF]">
                        {auth.usuario.cargo}
                      </p>
                    </div>

                    <div className="mt-1.5 space-y-1">
                      <button
                        type="button"
                        onClick={openProfileModal}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                      >
                        <UserCog className="h-5 w-5 text-[#9CA3AF]" />
                        Perfil
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (isAdmin) {
                            setAdminSection("equipos");
                          } else {
                            setShowEquiposView((v) => !v);
                          }
                          setMobileMenuOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                      >
                        <QrCode className="h-5 w-5 text-[#A3F700]" />
                        {!isAdmin && showEquiposView ? "Volver al Pozo" : "Equipos y QR"}
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setAdminSection("usuarios");
                            setMobileMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                        >
                          <Shield className="h-5 w-5 text-[#A3F700]" />
                          Panel Usuarios (Admin)
                        </button>
                      )}

                      {isGerencia && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowEquiposView(false);
                            setGerenciaView((v) => (v === "panel" ? "detalle" : "panel"));
                            setMobileMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                        >
                          <LayoutGrid className="h-5 w-5 text-[#9CA3AF]" />
                          {gerenciaView === "panel" ? "Ver Detalle Pozo" : "Panel Gerencia"}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf()}
                        disabled={busyAction !== null || !activePozo}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28] disabled:opacity-45"
                      >
                        <Download className="h-5 w-5 text-[#9CA3AF]" />
                        {busyAction === "pdf"
                          ? "Generando PDF..."
                          : "Descargar informe en PDF"}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleSeedDemo()}
                        disabled={busyAction !== null}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-[#F5F3EA] hover:bg-[#1A1E28]"
                      >
                        <Database className="h-5 w-5 text-[#9CA3AF]" />
                        Reiniciar demo
                      </button>

                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold text-red-300 hover:bg-red-500/15"
                      >
                        <LogOut className="h-5 w-5" />
                        Cerrar sesión
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Derecha Desktop: Acciones limpias */}
            <div className="hidden items-center gap-2.5 md:flex">
              {isAdmin && (
                <div className="inline-flex rounded-xl border border-[#232834] bg-[#13161D] p-1">
                  <button
                    type="button"
                    onClick={() => setAdminSection("usuarios")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                      adminSection === "usuarios"
                        ? "bg-[#A3F700] text-[#0B0D11]"
                        : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                    }`}
                  >
                    <Shield className="h-4 w-4" />
                    Usuarios
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminSection("equipos")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                      adminSection === "equipos"
                        ? "bg-[#A3F700] text-[#0B0D11]"
                        : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                    }`}
                  >
                    <QrCode className="h-4 w-4" />
                    Equipos y QR
                  </button>
                </div>
              )}

              {isGerencia && (
                <div className="inline-flex rounded-xl border border-[#232834] bg-[#13161D] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowEquiposView(false);
                      setGerenciaView("panel");
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                      !showEquiposView && gerenciaView === "panel"
                        ? "bg-[#A3F700] text-[#0B0D11]"
                        : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" />
                    Panel Gerencia
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowEquiposView(false);
                      setGerenciaView("detalle");
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition ${
                      !showEquiposView && gerenciaView === "detalle"
                        ? "bg-[#A3F700] text-[#0B0D11]"
                        : "text-[#9CA3AF] hover:text-[#F5F3EA]"
                    }`}
                  >
                    <Building2 className="h-4 w-4" />
                    Ver Pozo
                  </button>
                </div>
              )}

              {!isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowEquiposView((v) => !v)}
                  className={`inline-flex h-11 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition ${
                    showEquiposView
                      ? "border-[#A3F700]/60 bg-[#A3F700] text-[#0B0D11]"
                      : "border-[#232834] bg-[#13161D] text-[#F5F3EA] hover:border-[#323949]"
                  }`}
                >
                  <QrCode className={`h-4 w-4 ${showEquiposView ? "text-[#0B0D11]" : "text-[#A3F700]"}`} />
                  Equipos y QR
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleSeedDemo()}
                disabled={busyAction !== null}
                className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-[#232834] bg-[#13161D] px-3.5 text-sm font-semibold text-[#F5F3EA] transition hover:border-[#323949] disabled:opacity-50"
              >
                <Database className="h-4 w-4 text-[#9CA3AF]" />
                {busyAction === "seed" ? "Reiniciando..." : "Reiniciar Demo"}
              </button>

              {!isAdmin && activePozo && (
                <button
                  type="button"
                  onClick={() => void handleDownloadPdf()}
                  disabled={busyAction !== null}
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-[#232834] bg-[#13161D] px-3.5 text-sm font-semibold text-[#F5F3EA] transition hover:border-[#323949] disabled:opacity-50"
                >
                  <Download className="h-4 w-4 text-[#9CA3AF]" />
                  {busyAction === "pdf" ? "Descargando..." : "Parte PDF"}
                </button>
              )}

              <button
                type="button"
                onClick={openProfileModal}
                title="Editar Mi Perfil"
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#232834] bg-[#13161D] px-3 transition hover:border-[#323949]"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#222733] text-sm font-bold text-[#F5F3EA]">
                  {getInitials(auth.usuario.nombre)}
                </span>
                <span className="max-w-[140px] truncate text-sm font-bold text-[#F5F3EA]">
                  {auth.usuario.nombre}
                </span>
                <UserCog className="h-4 w-4 text-[#9CA3AF]" />
              </button>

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

          {/* Barra de Estado Operativo (Compacta en móvil + 1 sola línea ~56px en desktop) */}
          {inDetailView && activePozo && (
            <>
              {/* Móvil (< 768px) */}
              <div className="mt-2 md:hidden">
                <button
                  type="button"
                  onClick={() => setMobileKpiExpanded((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#232834] bg-[#13161D] px-3 py-2 text-left"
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
                  <div className="mt-2 space-y-2 rounded-xl border border-[#232834] bg-[#13161D] p-3">
                    {canViewNpt && (
                      <div className="border-b border-[#232834] pb-2">
                        <p className="text-sm font-bold text-[#F5F3EA]">
                          NPT (Tiempo No Productivo): {nptMinutos} min · USD{" "}
                          {nptUsd.toLocaleString("es-AR")}
                        </p>
                        <p className="text-sm text-[#9CA3AF]">
                          Equipo detenido · Impacto estimado en USD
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

              {/* Desktop (>= 768px): Barra ejecutiva horizontal compacta de 1 sola línea (~56px) */}
              <div className="mt-2.5 hidden h-14 items-center justify-between gap-4 rounded-xl border border-[#232834] bg-[#13161D] px-4 md:flex">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="shrink-0 text-sm font-bold uppercase tracking-wider text-[#9CA3AF]">
                    ESTADO OPERATIVO:
                  </span>
                  <span
                    className={`inline-flex items-center gap-2 truncate rounded-full border px-3 py-1 text-sm font-extrabold ${riskBadge.pill}`}
                  >
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span
                        className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${riskBadge.dot}`}
                      />
                      <span
                        className={`relative inline-flex h-2.5 w-2.5 rounded-full ${riskBadge.solid}`}
                      />
                    </span>
                    <span className="truncate">{riesgoMotivo}</span>
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  {canViewNpt && (
                    <span
                      title="NPT (Tiempo No Productivo) · Impacto estimado en USD"
                      className="inline-flex items-center gap-2 rounded-lg border border-[#232834] bg-[#0B0D11] px-3 py-1 text-sm font-bold text-[#F5F3EA]"
                    >
                      <Clock className="h-4 w-4 text-[#9CA3AF]" />
                      <span>NPT (Tiempo No Productivo): {nptMinutos} min</span>
                      <span className="text-[#9CA3AF]">·</span>
                      <span className="font-mono">USD {nptUsd.toLocaleString("es-AR")}</span>
                    </span>
                  )}

                  <span className="text-sm font-semibold text-[#9CA3AF]">
                    {activePozo.codigo} · {activePozo.set_activo} · Etapa{" "}
                    {activePozo.etapa_actual}
                  </span>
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
                {activePozo.fecha_cierre ? ` · ${formatDate(activePozo.fecha_cierre)}` : ""}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Banner Cola Offline (solo reportes operativos) */}
      <OfflineQueueBanner
        apiUrl={API_URL}
        authToken={auth.token}
        queueVersion={queueVersion}
        onSynced={handleOfflineSynced}
      />

      {/* Notificación inline */}
      {statusBanner && (
        <div className="shrink-0 border-b border-[#232834] bg-[#13161D] px-3 py-2 text-sm text-[#F5F3EA] md:px-5">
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

      {/* ==================== PANEL ADMIN (USUARIOS / EQUIPOS SIN EDICIÓN DE POZOS) ==================== */}
      {isAdmin ? (
        <main className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col overflow-hidden">
          {adminSection === "usuarios" ? (
            <AdminUsersPanel
              apiUrl={API_URL}
              authToken={auth.token}
              currentUserId={auth.usuario.id}
              onStatusMessage={(msg) => setStatusBanner(msg)}
            />
          ) : (
            <EquiposSection
              apiUrl={API_URL}
              authToken={auth.token}
              userRole={auth.usuario.rol}
              pozos={auth.pozosDisponibles}
              defaultPozoId={activePozo?.id ?? null}
              onStatusMessage={(msg) => setStatusBanner(msg)}
            />
          )}
        </main>
      ) : showEquiposView ? (
        /* ==================== MÓDULO EQUIPOS Y QR (SUPERVISOR / MANTENIMIENTO / HSE / GERENCIA) ==================== */
        <main className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col overflow-hidden">
          <EquiposSection
            apiUrl={API_URL}
            authToken={auth.token}
            userRole={auth.usuario.rol}
            pozos={auth.pozosDisponibles}
            defaultPozoId={activePozo?.id ?? null}
            onStatusMessage={(msg) => setStatusBanner(msg)}
          />
        </main>
      ) : isGerencia && gerenciaView === "panel" ? (
        <main className="mx-auto w-full max-w-[1440px] flex-1 overflow-y-auto p-4 pb-8 md:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold text-[#F5F3EA]">
                Panel de Operaciones · Vaca Muerta
              </h1>
              <p className="mt-1 text-base text-[#9CA3AF]">
                Comparativa de NPT (Tiempo No Productivo), riesgo operativo, edición de pozos y cuadrillas
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => openAssignModal()}
                className="inline-flex h-12 items-center gap-2 rounded-xl border border-[#232834] bg-[#13161D] px-4 text-base font-bold text-[#F5F3EA] transition hover:border-[#323949]"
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

          <div className="mb-5 inline-flex rounded-xl border border-[#232834] bg-[#13161D] p-1">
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
                  className="flex flex-col justify-between rounded-2xl border border-[#232834] bg-[#13161D] p-5"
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
                      <div className="rounded-xl border border-[#232834] bg-[#0B0D11] p-3">
                        <p className="text-sm font-semibold text-[#9CA3AF]">
                          NPT (Tiempo No Productivo)
                        </p>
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
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#232834] bg-[#0B0D11] px-2.5 py-1 text-sm font-semibold text-[#F5F3EA]"
                            >
                              {u.nombre}
                              <span className="text-sm text-[#9CA3AF]">({u.rol})</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 space-y-2 border-t border-[#232834] pt-4">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const option = auth.pozosDisponibles.find((x) => x.id === p.id);
                          if (option) void handleSelectWell(option, true);
                        }}
                        className="h-11 flex-1 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm font-bold text-[#F5F3EA] transition hover:border-[#323949]"
                      >
                        Ver Bitácora
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf({ id: p.id, codigo: p.codigo })}
                        disabled={busyAction !== null}
                        title="Descargar Informe PDF"
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232834] bg-[#0B0D11] text-[#F5F3EA] hover:border-[#323949]"
                      >
                        <Download className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditPozoModal(p)}
                        className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#232834] bg-[#1A1E28] px-3 text-sm font-bold text-[#F5F3EA] transition hover:border-[#323949]"
                      >
                        <Pencil className="h-4 w-4 text-[#9CA3AF]" />
                        Editar Pozo y Cuadrilla
                      </button>

                      {p.estado === "ACTIVO" && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleClosePozo(p)}
                          className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-sm font-bold text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                        >
                          <Archive className="h-4 w-4" />
                          Cerrar
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </main>
      ) : (
        /* ==================== VISTA DETALLE DE POZO ==================== */
        <main
          className={`mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col gap-3 overflow-hidden px-2.5 py-2 md:gap-4 md:p-5 lg:grid lg:overflow-hidden ${
            hasRightPanel
              ? "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_270px]"
              : "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
          }`}
        >
          {/* ==================== TAB 1: CHAT CHE, RAÚL ==================== */}
          <section
            className={`min-h-0 flex-1 flex-col rounded-2xl border border-[#232834] bg-[#13161D] lg:h-full ${
              activeTab === "chat" ? "flex" : "hidden lg:flex"
            }`}
          >
            {/* Cabecera del Chat */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#232834] px-3.5 py-2.5 md:px-4 md:py-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5 text-[#9CA3AF]" />
                <h2 className="text-base font-bold text-[#F5F3EA]">
                  {isClosedWell ? "Consulta Histórica" : 'Chat "Che, Raúl"'}
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleVoiceMode}
                  aria-pressed={vozActiva}
                  title={
                    vozActiva
                      ? "Voz de Raúl activada (clic para silenciar)"
                      : "Activar respuesta por voz de Raúl"
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-sm font-bold transition ${
                    vozActiva
                      ? "border-[#A3F700]/60 bg-[#A3F700]/15 text-[#A3F700]"
                      : "border-[#232834] bg-[#0B0D11] text-[#9CA3AF] hover:text-[#F5F3EA]"
                  }`}
                >
                  {vozActiva ? (
                    <Volume2 className="h-4 w-4" />
                  ) : (
                    <VolumeX className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">Voz</span>
                </button>

                {!isReadOnlyWell ? (
                  <div className="inline-flex rounded-xl border border-[#232834] bg-[#0B0D11] p-0.5 text-sm font-bold">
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
            </div>

            {/* Banner de Relevo de Cuadrilla (filtra ÚNICAMENTE eventos ABIERTO) */}
            {activePozo?.estado === "ACTIVO" && cuadrilla.length > 0 && (
              <div className="shrink-0 border-b border-[#232834] bg-[#0B0D11]/60 px-3.5 py-2 md:px-4 md:py-2.5">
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
                    {pendientesRelevo.length > 0 && (
                      <span className="shrink-0 rounded-md bg-amber-400/20 px-2 py-0.5 text-sm font-bold text-amber-200">
                        {pendientesRelevo.length} abierto{pendientesRelevo.length > 1 ? "s" : ""}
                      </span>
                    )}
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
                              : "border border-[#232834] bg-[#13161D] text-[#9CA3AF]"
                          }`}
                        >
                          {member.nombre} ({member.rol === "HSE" ? "HSE" : isMe ? "Vos" : "Turno"})
                        </span>
                      );
                    })}
                  </div>

                  {ultimoRelevoAbierto ? (
                    <div className="mt-2 rounded-xl border border-amber-400/35 bg-[#1A1E28] px-3 py-2 text-sm text-[#F5F3EA]">
                      <span className="mr-2 font-bold text-amber-300">
                        Pendiente relevo ({pendientesRelevo.length} abierto
                        {pendientesRelevo.length > 1 ? "s" : ""}):
                      </span>
                      <span className="text-[#F5F3EA]/95">
                        {ultimoRelevoAbierto.equipo
                          ? `[${ultimoRelevoAbierto.equipo}] `
                          : ""}
                        {cleanDisplayText(ultimoRelevoAbierto.resumen_tecnico)}
                      </span>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-sm text-[#9CA3AF]">
                      Sin eventos abiertos pendientes de relevo.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Historial de Mensajes + Tarjeta de Confirmación Humana */}
            <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5 md:p-4">
              {visibleMessages.map((msg) => {
                if (msg.sender === "system") {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <div className="max-w-[94%] rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 py-2 text-center text-sm text-[#9CA3AF]">
                        <span className="font-bold text-[#F5F3EA]">{msg.author}</span>
                        <span className="mx-1.5">·</span>
                        <span>{limpiarTextoPlano(msg.text)}</span>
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
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#232834] bg-[#0B0D11] p-1">
                        <BrandIsotype className="h-6 w-6" cutoutColor="#0B0D11" />
                      </div>
                    )}

                    <div
                      className={`max-w-[84%] rounded-2xl px-4 py-3 text-base leading-relaxed ${
                        isUser
                          ? "rounded-br-md border border-[#323949] bg-[#222733] text-[#F5F3EA]"
                          : "rounded-bl-md border border-[#232834] bg-[#1A1E28] text-[#F5F3EA]"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-4 text-sm text-[#9CA3AF]">
                        <span className="font-bold text-[#F5F3EA]/90">{msg.author}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono">{formatTime(msg.timestamp)}</span>
                          {!isUser && (
                            <button
                              type="button"
                              onClick={() => void reproducirVoz(msg.id, msg.text)}
                              aria-label={
                                speakingMessageId === msg.id || loadingTtsMessageId === msg.id
                                  ? "Detener audio de Che, Raúl"
                                  : "Escuchar respuesta de Che, Raúl"
                              }
                              title={
                                speakingMessageId === msg.id
                                  ? "Detener reproducción"
                                  : loadingTtsMessageId === msg.id
                                    ? "Generando audio..."
                                    : "Escuchar mensaje"
                              }
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition ${
                                speakingMessageId === msg.id
                                  ? "border-[#A3F700]/70 bg-[#A3F700]/15 text-[#A3F700]"
                                  : loadingTtsMessageId === msg.id
                                    ? "animate-pulse border-[#A3F700]/50 bg-[#A3F700]/10 text-[#A3F700]"
                                    : "border-[#232834] bg-[#13161D] text-[#9CA3AF] hover:border-[#323949] hover:text-[#F5F3EA]"
                              }`}
                            >
                              {speakingMessageId === msg.id ? (
                                <Square className="h-3.5 w-3.5 fill-current" />
                              ) : (
                                <Volume2 className="h-4 w-4" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="whitespace-pre-wrap">{limpiarTextoPlano(msg.text)}</p>

                      {msg.fotoUrl && resolveMediaUrl(msg.fotoUrl) && (
                        <button
                          type="button"
                          onClick={() => setLightboxImageUrl(resolveMediaUrl(msg.fotoUrl))}
                          className="group mt-2.5 block w-full overflow-hidden rounded-xl border border-[#232834] bg-[#0B0D11] text-left transition hover:border-[#A3F700]/60"
                        >
                          <img
                            src={resolveMediaUrl(msg.fotoUrl) || ""}
                            alt="Evidencia adjunta"
                            loading="lazy"
                            className="max-h-52 w-full object-cover transition group-hover:opacity-95"
                          />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Tarjeta de Confirmación Humana antes de guardar en PostgreSQL / Bitácora (solo en Reportar) */}
              {activeChatMode === "reporte" && pendingConfirmation && (
                <div className="rounded-2xl border border-[#A3F700]/50 bg-[#1A1E28] p-4 shadow-lg">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#232834] pb-2.5">
                    <span className="text-sm font-extrabold uppercase tracking-wide text-[#A3F700]">
                      Confirmar Registro en Bitácora
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md border border-[#323949] bg-[#0B0D11] px-2.5 py-0.5 text-sm font-bold text-[#F5F3EA]">
                        {pendingConfirmation.categoria}
                      </span>
                      <span
                        className={`rounded-md px-2.5 py-0.5 text-sm font-bold ${
                          pendingConfirmation.estado === "ABIERTO"
                            ? "bg-amber-400/20 text-amber-200"
                            : "bg-[#222733] text-[#9CA3AF]"
                        }`}
                      >
                        {pendingConfirmation.estado}
                      </span>
                    </div>
                  </div>

                  <dl className="space-y-2 text-base">
                    <div className="flex flex-wrap gap-2">
                      <dt className="font-semibold text-[#9CA3AF]">Equipo:</dt>
                      <dd className="font-bold text-[#F5F3EA]">
                        {pendingConfirmation.equipo || "Por confirmar"}
                      </dd>
                    </div>

                    {pendingConfirmation.npt_minutos > 0 && (
                      <div className="flex flex-wrap gap-2">
                        <dt className="font-semibold text-[#9CA3AF]">Tiempo detenido:</dt>
                        <dd className="font-bold text-amber-200">
                          {pendingConfirmation.npt_minutos} min
                        </dd>
                      </div>
                    )}

                    <div>
                      <dt className="font-semibold text-[#9CA3AF]">Detalle:</dt>
                      <dd className="mt-0.5 text-[#F5F3EA]">
                        {cleanDisplayText(pendingConfirmation.resumen_tecnico)}
                      </dd>
                    </div>
                  </dl>

                  {pendingConfirmation.foto_url && resolveMediaUrl(pendingConfirmation.foto_url) && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxImageUrl(resolveMediaUrl(pendingConfirmation.foto_url))
                      }
                      className="mt-3 block w-full overflow-hidden rounded-xl border border-[#232834] bg-[#0B0D11] transition hover:border-[#A3F700]/60"
                    >
                      <img
                        src={resolveMediaUrl(pendingConfirmation.foto_url) || ""}
                        alt="Evidencia del evento"
                        className="max-h-44 w-full object-cover"
                      />
                    </button>
                  )}

                  {pendingConfirmation.alerta && (
                    <div className="mt-3 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-sm text-red-100">
                      <span className="font-extrabold">
                        Alerta {pendingConfirmation.alerta.severidad} ({pendingConfirmation.alerta.eje}):
                      </span>{" "}
                      {cleanDisplayText(pendingConfirmation.alerta.titulo)}
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={confirmingEvent}
                      onClick={() => void handleConfirmPendingEvent()}
                      className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[#A3F700] px-4 text-base font-extrabold text-[#0B0D11] transition hover:bg-[#b5ff2e] disabled:opacity-50"
                    >
                      <Check className="h-5 w-5" />
                      {confirmingEvent ? "Guardando..." : "Confirmar y Guardar"}
                    </button>
                    <button
                      type="button"
                      disabled={confirmingEvent}
                      onClick={handleDiscardPendingEvent}
                      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-base font-semibold text-red-300 transition hover:bg-red-500/15 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                      Descartar
                    </button>
                  </div>
                </div>
              )}

              {sendingChat && (
                <div className="flex items-end gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#232834] bg-[#0B0D11] p-1">
                    <BrandIsotype className="h-6 w-6" cutoutColor="#0B0D11" />
                  </div>
                  <div className="rounded-2xl rounded-bl-md border border-[#232834] bg-[#1A1E28] px-4 py-3 text-base text-[#9CA3AF]">
                    Che, Raúl está procesando...
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Indicador de hilo/repregunta activa */}
            {draftEvent && !pendingConfirmation && chatMode === "reporte" && (
              <div className="flex shrink-0 items-center justify-between border-t border-[#232834] bg-[#1A1E28] px-3.5 py-2 text-sm text-[#F5F3EA]">
                <span>Completando datos del mismo evento (respondé o indicá si falta confirmar)</span>
                <button
                  type="button"
                  onClick={() => setDraftEvent(null)}
                  className="ml-2 shrink-0 text-sm font-bold text-[#9CA3AF] hover:text-[#F5F3EA]"
                >
                  Nuevo tema
                </button>
              </div>
            )}

            {/* Chips rápidos */}
            {quickChips.length > 0 && (
              <div className="shrink-0 border-t border-[#232834] bg-[#0B0D11]/55 px-3.5 py-2">
                <div className="flex gap-2 overflow-x-auto pb-0.5">
                  {quickChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={sendingChat}
                      onClick={() => void sendChatPayload(chip, null, null, "consulta")}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#232834] bg-[#13161D] px-3.5 py-1.5 text-sm font-medium text-[#F5F3EA] transition hover:border-[#323949] hover:bg-[#1A1E28] disabled:opacity-50"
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
              <div className="flex shrink-0 items-center justify-between border-t border-[#232834] bg-[#0B0D11] px-3.5 py-2">
                <button
                  type="button"
                  onClick={() => setLightboxImageUrl(resolveMediaUrl(pendingPhotoUrl))}
                  className="flex items-center gap-3 text-left"
                >
                  <img
                    src={resolveMediaUrl(pendingPhotoUrl) || ""}
                    alt="Vista previa"
                    className="h-11 w-11 rounded-lg border border-[#232834] object-cover"
                  />
                  <span className="text-sm font-semibold text-[#F5F3EA]">
                    Foto lista para enviar (tocar para ampliar)
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingPhotoUrl(null)}
                  className="p-2 text-[#9CA3AF] hover:text-[#F5F3EA]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            )}

            {/* Aviso discreto de audio corto o sin voz */}
            {audioNotice && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-amber-400/25 bg-amber-500/10 px-3.5 py-2 text-sm text-amber-200">
                <span>{audioNotice}</span>
                <button
                  type="button"
                  onClick={() => setAudioNotice(null)}
                  aria-label="Cerrar aviso de audio"
                  className="shrink-0 p-1 text-amber-200/80 hover:text-amber-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Barra de entrada sin recortes */}
            <form
              onSubmit={handleChatSubmit}
              className="flex shrink-0 items-center gap-2 border-t border-[#232834] p-3"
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
                    className="flex h-12 min-h-[48px] w-12 min-w-[48px] shrink-0 items-center justify-center rounded-xl border border-[#232834] bg-[#0B0D11] text-[#F5F3EA] transition hover:border-[#323949] disabled:opacity-50"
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
                    ? "Preguntá o dictá sobre el turno..."
                    : "Escribí o dictá una novedad..."
                }
                disabled={sendingChat}
                className="h-12 min-h-[48px] min-w-0 flex-1 rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] placeholder-[#9CA3AF] outline-none transition focus:border-[#A3F700]"
              />

              {(inputText.trim() || isClosedWell) && (
                <button
                  type="submit"
                  disabled={sendingChat || !inputText.trim()}
                  aria-label="Enviar mensaje"
                  className="flex h-12 min-h-[48px] w-12 min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-[#A3F700] text-[#0B0D11] shadow-md shadow-[#A3F700]/20 transition hover:bg-[#b5ff2e] disabled:opacity-40"
                >
                  <Send className="h-5 w-5" />
                </button>
              )}

              {!isClosedWell && !inputText.trim() && (
                <AudioRecorder
                  disabled={sendingChat}
                  onAudioRejected={showAudioNotice}
                  onAudioReady={(b64, mimeType) =>
                    void sendChatPayload(
                      "",
                      b64,
                      mimeType,
                      isReadOnlyWell ? "consulta" : chatMode
                    )
                  }
                />
              )}
            </form>
          </section>

          {/* ==================== TAB 2 & 3 (ALERTAS + BITÁCORA) ==================== */}
          <div
            className={`min-h-0 flex-1 flex-col gap-4 overflow-y-auto lg:flex lg:h-full lg:pr-1 ${
              activeTab === "alertas" || activeTab === "bitacora"
                ? "flex"
                : "hidden lg:flex"
            }`}
          >
            {/* ALERTAS */}
            <section
              className={`rounded-2xl border border-[#232834] bg-[#13161D] p-4 ${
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
                          : "border border-[#232834] bg-[#0B0D11] text-[#9CA3AF] hover:text-[#F5F3EA]"
                      }`}
                    >
                      {axis}
                    </button>
                  ))}
                </div>
              </div>

              {filteredAlerts.length === 0 ? (
                <p className="rounded-xl border border-[#232834] bg-[#0B0D11] px-4 py-5 text-center text-base text-[#9CA3AF]">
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
                        <span className="rounded-md border border-[#232834] bg-[#0B0D11] px-2.5 py-0.5 text-sm font-bold text-[#F5F3EA]">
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
                      <h3 className="text-base font-bold text-[#F5F3EA]">
                        {cleanDisplayText(al.titulo)}
                      </h3>
                      <p className="mt-1 text-base leading-relaxed text-[#F5F3EA]/90">
                        {cleanDisplayText(al.descripcion)}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* BITÁCORA */}
            <section
              className={`flex-1 rounded-2xl border border-[#232834] bg-[#13161D] p-4 ${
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
                <p className="rounded-xl border border-[#232834] bg-[#0B0D11] px-4 py-6 text-center text-base text-[#9CA3AF]">
                  Sin eventos registrados en este pozo.
                </p>
              ) : (
                <ol className="relative space-y-3 border-l-2 border-[#232834] pl-4">
                  {eventos.map((ev) => (
                    <li
                      key={ev.id}
                      className="relative rounded-xl border border-[#232834] bg-[#1A1E28] p-4"
                    >
                      <span className="absolute -left-[23px] top-5 h-3 w-3 rounded-full bg-[#323949] ring-4 ring-[#13161D]" />
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-[#323949] bg-[#0B0D11] px-2 py-0.5 text-sm font-bold text-[#F5F3EA]">
                            {ev.categoria}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 text-sm font-bold ${
                              ev.estado === "ABIERTO"
                                ? "bg-amber-400/20 text-amber-200"
                                : "bg-[#222733] text-[#9CA3AF]"
                            }`}
                          >
                            {ev.estado || "CERRADO"}
                          </span>
                          <span className="text-base font-bold text-[#F5F3EA]">
                            {ev.operador}
                          </span>
                        </div>
                        <span className="font-mono text-sm text-[#9CA3AF]">
                          {formatTime(ev.created_at)}
                        </span>
                      </div>

                      {ev.equipo && (
                        <p className="mb-1 text-sm font-semibold text-[#9CA3AF]">
                          Equipo: <span className="text-[#F5F3EA]">{ev.equipo}</span>
                        </p>
                      )}

                      <p className="text-base leading-relaxed text-[#F5F3EA]/90">
                        {cleanDisplayText(ev.resumen_tecnico)}
                      </p>

                      {ev.foto_url && resolveMediaUrl(ev.foto_url) && (
                        <button
                          type="button"
                          onClick={() => setLightboxImageUrl(resolveMediaUrl(ev.foto_url))}
                          className="group mt-3 block w-full overflow-hidden rounded-xl border border-[#232834] bg-[#0B0D11] text-left transition hover:border-[#A3F700]/60"
                        >
                          <img
                            src={resolveMediaUrl(ev.foto_url) || ""}
                            alt={`Evidencia evento ${ev.id}`}
                            loading="lazy"
                            className="max-h-44 w-full object-cover transition group-hover:opacity-95"
                          />
                        </button>
                      )}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-lg border border-[#232834] bg-[#13161D] px-2.5 py-0.5 font-mono text-sm text-[#9CA3AF]">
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

          {/* ==================== COLUMNA DERECHA: SENSORES IoT (+ LOTO PARA HSE) ==================== */}
          {showIotPanel && (
            <aside
              className={`flex-col gap-3 overflow-y-auto rounded-2xl border border-[#232834] bg-[#13161D] p-4 lg:h-fit ${
                activeTab === "iot" ? "flex flex-1" : "hidden lg:flex"
              }`}
            >
              <div className="flex items-center gap-2 border-b border-[#232834] pb-3">
                <Cpu className="h-5 w-5 shrink-0 text-[#9CA3AF]" />
                <div>
                  <h2 className="text-base font-bold text-[#F5F3EA]">Sensores IoT</h2>
                  <p className="text-sm text-[#9CA3AF]">Telemetría en vivo</p>
                </div>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  disabled={busyAction !== null || isClosedWell}
                  onClick={() =>
                    void handleSimulateTelemetry(
                      `Anemómetro ${activePozo?.codigo || "Pad"}`,
                      68,
                      "km/h",
                      "iot-wind"
                    )
                  }
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-[#232834] bg-[#1A1E28] p-3.5 text-left transition hover:border-[#323949] disabled:opacity-50"
                >
                  <div>
                    <p className="text-base font-bold text-[#F5F3EA]">Viento 68 km/h</p>
                    <p className="text-sm text-[#9CA3AF]">Umbral &gt; 55 km/h · HSE</p>
                  </div>
                  <Wind className="h-5 w-5 shrink-0 text-[#9CA3AF]" />
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null || isClosedWell}
                  onClick={() =>
                    void handleSimulateTelemetry(
                      `Manifold ${activePozo?.set_activo || "SET"}`,
                      9800,
                      "psi",
                      "iot-pressure"
                    )
                  }
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-[#232834] bg-[#1A1E28] p-3.5 text-left transition hover:border-[#323949] disabled:opacity-50"
                >
                  <div>
                    <p className="text-base font-bold text-[#F5F3EA]">Presión 9800 psi</p>
                    <p className="text-sm text-[#9CA3AF]">Umbral &gt; 9500 psi · Energía</p>
                  </div>
                  <Gauge className="h-5 w-5 shrink-0 text-[#9CA3AF]" />
                </button>
              </div>

              {isClosedWell && (
                <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  Pozo cerrado: la simulación de telemetría está deshabilitada en modo histórico.
                </p>
              )}

              {showHseAuditPanel && (
                <div className="mt-2 space-y-2.5 border-t border-[#232834] pt-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5 shrink-0 text-[#A3F700]" />
                    <div>
                      <h3 className="text-sm font-bold text-[#F5F3EA]">
                        Auditoría y Bloqueos LOTO
                      </h3>
                      <p className="text-xs text-[#9CA3AF]">
                        {currentHseChecked.length}/{HSE_LOTO_CHECKLIST.length} verificados
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {HSE_LOTO_CHECKLIST.map((item) => {
                      const checked = currentHseChecked.includes(item.id);
                      return (
                        <label
                          key={item.id}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                            checked
                              ? "border-[#A3F700]/45 bg-[#1A1E28]"
                              : "border-[#232834] bg-[#0B0D11]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleHseCheck(item.id)}
                            className="mt-1 h-4 w-4 shrink-0 accent-[#A3F700]"
                          />
                          <span
                            className={`text-xs leading-snug ${
                              checked ? "font-semibold text-[#F5F3EA]" : "text-[#9CA3AF]"
                            }`}
                          >
                            {item.label}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={sendingChat || currentHseChecked.length === 0}
                    onClick={() => void handleSubmitHseAudit()}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#A3F700] px-4 text-sm font-extrabold text-[#0B0D11] transition hover:bg-[#b5ff2e] disabled:opacity-40"
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    Preparar Registro HSE
                  </button>
                </div>
              )}
            </aside>
          )}
        </main>
      )}

      {/* ==================== NAVEGACIÓN INFERIOR MÓVIL FIJA (4 PESTAÑAS UNIFICADAS) ==================== */}
      {inDetailView && (
        <nav className="sticky bottom-0 z-30 shrink-0 border-t border-[#232834] bg-[#0B0D11] pb-[env(safe-area-inset-bottom)] lg:hidden">
          <div className="grid grid-cols-4">
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-xs font-bold transition sm:text-sm ${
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
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-xs font-bold transition sm:text-sm ${
                activeTab === "alertas"
                  ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                  : "text-[#9CA3AF]"
              }`}
            >
              <AlertTriangle className="h-5 w-5" />
              <span>{totalAlerts > 0 ? `Alertas (${totalAlerts})` : "Alertas"}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("bitacora")}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-xs font-bold transition sm:text-sm ${
                activeTab === "bitacora"
                  ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                  : "text-[#9CA3AF]"
              }`}
            >
              <ClipboardList className="h-5 w-5" />
              <span>Bitácora</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("iot")}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 py-2 text-xs font-bold transition sm:text-sm ${
                activeTab === "iot"
                  ? "border-t-2 border-[#A3F700] text-[#A3F700]"
                  : "text-[#9CA3AF]"
              }`}
            >
              <Cpu className="h-5 w-5" />
              <span>Sensores IoT</span>
            </button>
          </div>
        </nav>
      )}

      {/* ==================== LIGHTBOX DE IMAGEN ADJUNTA ==================== */}
      {lightboxImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Vista ampliada de evidencia"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          onClick={() => setLightboxImageUrl(null)}
        >
          <div
            className="relative flex max-h-[92dvh] max-w-[96vw] flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              aria-label="Cerrar imagen"
              className="absolute -top-2 right-0 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#323949] bg-[#13161D]/95 text-[#F5F3EA] shadow-lg transition hover:border-[#A3F700] hover:text-[#A3F700]"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={lightboxImageUrl}
              alt="Evidencia operativa ampliada"
              className="max-h-[84dvh] max-w-[94vw] rounded-2xl border border-[#232834] bg-[#0B0D11] object-contain shadow-2xl"
            />
          </div>
        </div>
      )}

      {/* ==================== MODAL MI PERFIL ==================== */}
      {showProfileModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setShowProfileModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#232834] bg-[#13161D] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[#232834] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#F5F3EA]">Mi Perfil</h2>
                <p className="text-sm text-[#9CA3AF]">Actualizá tus datos y tu PIN personal</p>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="rounded-lg p-2 text-[#9CA3AF] hover:bg-[#1A1E28]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2.5 rounded-xl border border-[#232834] bg-[#0B0D11] p-3 text-xs">
              <div>
                <span className="text-[#9CA3AF]">DNI / Legajo</span>
                <p className="mt-0.5 font-mono font-bold text-[#F5F3EA]">
                  {auth.usuario.dni || "—"} · {auth.usuario.legajo}
                </p>
              </div>
              <div>
                <span className="text-[#9CA3AF]">Rol</span>
                <p className="mt-0.5 font-extrabold text-[#A3F700]">{auth.usuario.rol}</p>
              </div>
              <div className="col-span-2">
                <span className="text-[#9CA3AF]">Pozo asignado</span>
                <p className="mt-0.5 font-bold text-[#F5F3EA]">
                  {activePozo ? `${activePozo.codigo} (${activePozo.estado})` : "Sin pozo asignado"}
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                  Nombre y Apellido
                </label>
                <input
                  type="text"
                  value={profileNombre}
                  onChange={(e) => setProfileNombre(e.target.value)}
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  required
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                  Cargo / Función
                </label>
                <input
                  type="text"
                  value={profileCargo}
                  onChange={(e) => setProfileCargo(e.target.value)}
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  required
                />
              </div>

              <div className="border-t border-[#232834] pt-3">
                <p className="mb-2 text-sm font-semibold text-[#9CA3AF]">
                  Cambiar PIN (opcional)
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-sm text-[#9CA3AF]">PIN Actual</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={profilePinActual}
                      onChange={(e) =>
                        setProfilePinActual(e.target.value.replace(/\D/g, "").slice(0, 4))
                      }
                      placeholder="••••"
                      className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 font-mono text-base tracking-[0.35em] text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-[#9CA3AF]">Nuevo PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={profilePinNuevo}
                      onChange={(e) =>
                        setProfilePinNuevo(e.target.value.replace(/\D/g, "").slice(0, 4))
                      }
                      placeholder="••••"
                      className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 font-mono text-base tracking-[0.35em] text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    />
                  </div>
                </div>
              </div>

              {profileError && (
                <p className="rounded-xl border border-red-400/40 bg-red-500/15 px-3.5 py-2.5 text-sm text-red-200">
                  {profileError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  className="h-12 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-base font-semibold text-[#9CA3AF]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="h-12 rounded-xl bg-[#A3F700] px-5 text-base font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                >
                  {busyAction === "profile" ? "Guardando..." : "Guardar Perfil"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL GERENCIA: EDITAR POZO Y CUADRILLA ==================== */}
      {editingPozo && isGerencia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setEditingPozo(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#232834] bg-[#13161D] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[#232834] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#F5F3EA]">
                  Editar Pozo y Cuadrilla
                </h2>
                <p className="text-sm text-[#9CA3AF]">
                  Modificá código, set, etapa e integrantes en vivo
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPozo(null)}
                className="rounded-lg p-2 text-[#9CA3AF] hover:bg-[#1A1E28]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleEditPozoSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                  Código del Pozo / Pad
                </label>
                <input
                  type="text"
                  value={editPozoCodigo}
                  onChange={(e) => setEditPozoCodigo(e.target.value.toUpperCase())}
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 font-mono text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  required
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                  Nombre / Yacimiento
                </label>
                <input
                  type="text"
                  value={editPozoNombre}
                  onChange={(e) => setEditPozoNombre(e.target.value)}
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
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
                    value={editPozoSet}
                    onChange={(e) => setEditPozoSet(e.target.value.toUpperCase())}
                    className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 font-mono text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-[#9CA3AF]">
                    Etapa Actual
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={editPozoEtapa}
                    onChange={(e) => setEditPozoEtapa(e.target.value)}
                    className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
              </div>

              {editingPozo.estado === "ACTIVO" && (
                <div className="border-t border-[#232834] pt-3">
                  <label className="mb-2 block text-sm font-bold text-[#9CA3AF]">
                    Integrantes Asignados (Cuadrilla y HSE)
                  </label>
                  <div className="space-y-2">
                    {(adminOverview?.usuarios ?? []).map((u) => {
                      const checked = editPozoIntegrantes.includes(u.id);
                      return (
                        <label
                          key={u.id}
                          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition ${
                            checked
                              ? "border-[#A3F700] bg-[#1A1E28]"
                              : "border-[#232834] bg-[#0B0D11]"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setEditPozoIntegrantes((prev) =>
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
                                {u.cargo}
                                {u.pozos_activos.length > 0
                                  ? ` · Actual: ${u.pozos_activos.join(", ")}`
                                  : ""}
                              </p>
                            </div>
                          </div>
                          <span className="rounded-md border border-[#323949] bg-[#222733] px-2.5 py-0.5 text-sm font-bold text-[#F5F3EA]">
                            {u.rol}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingPozo(null)}
                  className="h-12 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-base font-semibold text-[#9CA3AF]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="h-12 rounded-xl bg-[#A3F700] px-5 text-base font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                >
                  {busyAction === "edit-pozo" ? "Guardando..." : "Guardar Cambios"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL GERENCIA: ASIGNAR CUADRILLA Y HSE ==================== */}
      {showAssignModal && isGerencia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setShowAssignModal(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#232834] bg-[#13161D] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[#232834] pb-3">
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
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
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
                            : "border-[#232834] bg-[#0B0D11]"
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
                  className="h-12 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-base font-semibold text-[#9CA3AF]"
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
            className="w-full max-w-md rounded-2xl border border-[#232834] bg-[#13161D] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[#232834] pb-3">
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
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 font-mono text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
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
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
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
                    className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 font-mono text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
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
                    className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3.5 text-base text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                    required
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewPozoModal(false)}
                  className="h-12 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-base font-semibold text-[#9CA3AF]"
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
  );
}
