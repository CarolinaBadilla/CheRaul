"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Search,
  Wrench,
  X,
} from "lucide-react";

export type EquipoCategoria =
  | "Izaje"
  | "Bombeo"
  | "Generación"
  | "Valvulería"
  | "Instrumentación";

export type EquipoEstado = "OPERATIVO" | "EN_MANTENIMIENTO" | "BLOQUEADO_LOTO";

export interface EquipoItem {
  id: number;
  qr_token: string;
  codigo_interno: string;
  nombre: string;
  categoria: EquipoCategoria;
  marca_modelo: string | null;
  numero_serie: string | null;
  fecha_compra: string | null;
  proximo_mantenimiento: string | null;
  mantenimiento_alerta: "VENCIDO" | "PROXIMO" | "OK" | "SIN_FECHA";
  dias_para_mantenimiento: number | null;
  estado: EquipoEstado;
  pozo_id: number | null;
  pozo_codigo: string | null;
  pozo_nombre: string | null;
  notas_tecnicas: string;
  created_at: string | null;
}

interface PozoBasic {
  id: number;
  codigo: string;
  nombre: string;
  estado: "ACTIVO" | "CERRADO";
}

interface EquiposSectionProps {
  apiUrl: string;
  authToken: string;
  userRole: "SUPERVISOR" | "HSE" | "MANTENIMIENTO" | "GERENCIA" | "ADMIN";
  pozos: PozoBasic[];
  defaultPozoId?: number | null;
  onStatusMessage?: (msg: string) => void;
}

const CATEGORIAS: EquipoCategoria[] = [
  "Izaje",
  "Bombeo",
  "Generación",
  "Valvulería",
  "Instrumentación",
];

const ESTADOS: { value: EquipoEstado; label: string }[] = [
  { value: "OPERATIVO", label: "Operativo" },
  { value: "EN_MANTENIMIENTO", label: "En Mantenimiento" },
  { value: "BLOQUEADO_LOTO", label: "Bloqueado LOTO" },
];

function formatDateAr(iso: string | null): string {
  if (!iso) return "Sin fecha";
  const parts = iso.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return iso;
}

function getEstadoBadge(estado: EquipoEstado): string {
  if (estado === "BLOQUEADO_LOTO") {
    return "border-red-500/40 bg-red-500/15 text-red-200";
  }
  if (estado === "EN_MANTENIMIENTO") {
    return "border-amber-400/40 bg-amber-500/15 text-amber-200";
  }
  return "border-[#A3F700]/40 bg-[#A3F700]/15 text-[#A3F700]";
}

function extractTokenFromScan(rawValue: string): string {
  const trimmed = rawValue.trim();
  const match = trimmed.match(/\/equipo\/([A-Za-z0-9_-]{4,64})/i);
  if (match && match[1]) return match[1];
  return trimmed;
}

export default function EquiposSection({
  apiUrl,
  authToken,
  userRole,
  pozos,
  defaultPozoId = null,
  onStatusMessage,
}: EquiposSectionProps) {
  const router = useRouter();
  const canEdit =
    userRole === "MANTENIMIENTO" ||
    userRole === "ADMIN" ||
    userRole === "SUPERVISOR";

  const [equipos, setEquipos] = useState<EquipoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [pozoFilter, setPozoFilter] = useState<string>("TODOS");

  // Modal Alta / Edición
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingEquipo, setEditingEquipo] = useState<EquipoItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [codigoInterno, setCodigoInterno] = useState("");
  const [nombre, setNombre] = useState("");
  const [categoria, setCategoria] = useState<EquipoCategoria>("Izaje");
  const [marcaModelo, setMarcaModelo] = useState("");
  const [numeroSerie, setNumeroSerie] = useState("");
  const [pozoIdInput, setPozoIdInput] = useState<string>("");
  const [fechaCompra, setFechaCompra] = useState("");
  const [proximoMantenimiento, setProximoMantenimiento] = useState("");
  const [estadoInput, setEstadoInput] = useState<EquipoEstado>("OPERATIVO");
  const [notasTecnicas, setNotasTecnicas] = useState("");

  // Modal QR
  const [qrEquipo, setQrEquipo] = useState<EquipoItem | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrTargetUrl, setQrTargetUrl] = useState<string>("");

  // Modal Escáner QR
  const [showScanner, setShowScanner] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const fetchEquipos = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (pozoFilter !== "TODOS") params.set("pozo_id", pozoFilter);
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      const qs = params.toString() ? `?${params.toString()}` : "";
      const resp = await fetch(`${apiUrl}/api/equipos${qs}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudieron cargar los equipos." }));
        throw new Error(err.detail || "No se pudieron cargar los equipos.");
      }
      const data: { equipos: EquipoItem[] } = await resp.json();
      setEquipos(data.equipos || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar equipos.");
    } finally {
      setLoading(false);
    }
  }, [apiUrl, authToken, pozoFilter, searchQuery]);

  useEffect(() => {
    void fetchEquipos();
  }, [fetchEquipos]);

  // Generar código QR localmente (sin enviar URLs a servicios externos)
  useEffect(() => {
    if (!qrEquipo) {
      setQrDataUrl("");
      setQrTargetUrl("");
      return;
    }
    const url = `${window.location.origin}/equipo/${qrEquipo.qr_token}`;
    setQrTargetUrl(url);
    void QRCode.toDataURL(url, {
      width: 320,
      margin: 2,
      color: {
        dark: "#0B0D11",
        light: "#FFFFFF",
      },
    })
      .then((dataUrl) => setQrDataUrl(dataUrl))
      .catch(() => setQrDataUrl(""));
  }, [qrEquipo]);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!showScanner) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setScannerError(null);

    const startCamera = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setScannerError("Cámara no disponible en este dispositivo. Usá el ingreso manual abajo.");
        return;
      }

      const BarcodeDetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts?: { formats?: string[] }) => {
            detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
          };
        }
      ).BarcodeDetector;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraActive(true);

        if (!BarcodeDetectorCtor) {
          setScannerError(
            "Tu navegador no soporta escaneo automático QR. Ingresá el código interno o token manualmente abajo."
          );
          return;
        }

        const detector = new BarcodeDetectorCtor({ formats: ["qr_code"] });
        scanTimerRef.current = window.setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const results = await detector.detect(videoRef.current);
            const raw = results[0]?.rawValue;
            if (raw) {
              const token = extractTokenFromScan(raw);
              if (token) {
                stopCamera();
                setShowScanner(false);
                router.push(`/equipo/${encodeURIComponent(token)}`);
              }
            }
          } catch {
            // Ignorar frames no decodificables
          }
        }, 350);
      } catch {
        setScannerError("Permiso de cámara denegado. Podés ingresar el código interno manualmente.");
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [router, showScanner, stopCamera]);

  const openCreateModal = () => {
    setEditingEquipo(null);
    setCodigoInterno("");
    setNombre("");
    setCategoria("Izaje");
    setMarcaModelo("");
    setNumeroSerie("");
    setPozoIdInput(defaultPozoId ? String(defaultPozoId) : "");
    setFechaCompra("");
    setProximoMantenimiento("");
    setEstadoInput("OPERATIVO");
    setNotasTecnicas("");
    setFormError(null);
    setShowFormModal(true);
  };

  const openEditModal = (eq: EquipoItem) => {
    setEditingEquipo(eq);
    setCodigoInterno(eq.codigo_interno);
    setNombre(eq.nombre);
    setCategoria(eq.categoria);
    setMarcaModelo(eq.marca_modelo || "");
    setNumeroSerie(eq.numero_serie || "");
    setPozoIdInput(eq.pozo_id ? String(eq.pozo_id) : "");
    setFechaCompra(eq.fecha_compra || "");
    setProximoMantenimiento(eq.proximo_mantenimiento || "");
    setEstadoInput(eq.estado);
    setNotasTecnicas(eq.notas_tecnicas || "");
    setFormError(null);
    setShowFormModal(true);
  };

  const handleSaveEquipo = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        codigo_interno: codigoInterno.trim().toUpperCase(),
        nombre: nombre.trim(),
        categoria,
        marca_modelo: marcaModelo.trim() || null,
        numero_serie: numeroSerie.trim() || null,
        pozo_id: pozoIdInput ? Number(pozoIdInput) : null,
        fecha_compra: fechaCompra || null,
        proximo_mantenimiento: proximoMantenimiento || null,
        estado: estadoInput,
        notas_tecnicas: notasTecnicas.trim() || null,
      };

      const url = editingEquipo
        ? `${apiUrl}/api/equipos/${editingEquipo.id}`
        : `${apiUrl}/api/equipos`;
      const method = editingEquipo ? "PATCH" : "POST";

      const resp = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo guardar el equipo." }));
        throw new Error(err.detail || "No se pudo guardar el equipo.");
      }
      const data: { equipo: EquipoItem } = await resp.json();
      setShowFormModal(false);
      await fetchEquipos();
      if (!editingEquipo && data.equipo) {
        setQrEquipo(data.equipo);
        onStatusMessage?.(`Equipo ${data.equipo.codigo_interno} creado y QR generado.`);
      } else {
        onStatusMessage?.(`Equipo ${data.equipo.codigo_interno} actualizado.`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Error al guardar el equipo.");
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadQrPng = () => {
    if (!qrEquipo || !qrDataUrl) return;
    const link = document.createElement("a");
    link.href = qrDataUrl;
    link.download = `QR_${qrEquipo.codigo_interno}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handlePrintQrLabel = () => {
    if (!qrEquipo || !qrDataUrl) return;
    const printWin = window.open("", "_blank", "width=460,height=580");
    if (!printWin) return;
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    printWin.document.write(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Etiqueta QR - ${esc(qrEquipo.codigo_interno)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; text-align: center; color: #0B0D11; }
  .card { border: 2px solid #0B0D11; border-radius: 16px; padding: 20px; max-width: 340px; margin: 0 auto; }
  .brand { font-size: 13px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 8px; }
  .code { font-family: monospace; font-size: 22px; font-weight: 800; margin: 6px 0 4px; }
  .name { font-size: 16px; font-weight: 700; margin: 0 0 12px; }
  .meta { font-size: 12px; color: #374151; margin-top: 10px; }
  img { width: 240px; height: 240px; display: block; margin: 0 auto; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand">Che, Raúl · Vaca Muerta Ops</div>
    <img src="${qrDataUrl}" alt="QR ${esc(qrEquipo.codigo_interno)}" />
    <div class="code">${esc(qrEquipo.codigo_interno)}</div>
    <div class="name">${esc(qrEquipo.nombre)}</div>
    <div class="meta">${esc(qrEquipo.categoria)}${qrEquipo.pozo_codigo ? ` · ${esc(qrEquipo.pozo_codigo)}` : ""}</div>
  </div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    printWin.document.close();
  };

  const handleManualScanSubmit = (e: FormEvent) => {
    e.preventDefault();
    const token = extractTokenFromScan(manualCode);
    if (!token) return;
    stopCamera();
    setShowScanner(false);
    setManualCode("");
    router.push(`/equipo/${encodeURIComponent(token)}`);
  };

  const activePozos = pozos.filter((p) => p.estado === "ACTIVO");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 md:p-5">
      {/* Cabecera y acciones */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold text-[#F5F3EA] md:text-2xl">
            <Wrench className="h-6 w-6 text-[#A3F700]" />
            Equipos y Etiquetas QR
          </h1>
          <p className="mt-0.5 text-sm text-[#9CA3AF]">
            Inventario técnico, alertas de mantenimiento preventivo e historial en bitácora por QR
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowScanner(true)}
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#232834] bg-[#13161D] px-4 text-sm font-bold text-[#F5F3EA] transition hover:border-[#323949]"
          >
            <QrCode className="h-4 w-4 text-[#A3F700]" />
            Escanear QR
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#A3F700] px-4 text-sm font-extrabold text-[#0B0D11] transition hover:bg-[#b5ff2e]"
            >
              <Plus className="h-4 w-4" />
              Nuevo Equipo
            </button>
          )}
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#232834] bg-[#13161D] p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por código, nombre, marca o serie..."
            className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] pl-9 pr-3 text-sm text-[#F5F3EA] placeholder-[#9CA3AF] outline-none focus:border-[#A3F700]"
          />
        </div>

        <select
          value={pozoFilter}
          onChange={(e) => setPozoFilter(e.target.value)}
          className="h-11 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm font-semibold text-[#F5F3EA] outline-none focus:border-[#A3F700]"
        >
          <option value="TODOS">Todos los pozos</option>
          {pozos.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.codigo}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-4 py-3 text-sm font-semibold text-red-200">
          {error}
        </div>
      )}

      {/* Grilla de equipos */}
      {loading ? (
        <div className="rounded-2xl border border-[#232834] bg-[#13161D] p-8 text-center text-sm text-[#9CA3AF]">
          Cargando inventario de equipos...
        </div>
      ) : equipos.length === 0 ? (
        <div className="rounded-2xl border border-[#232834] bg-[#13161D] p-8 text-center text-sm text-[#9CA3AF]">
          No hay equipos registrados con los filtros actuales.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {equipos.map((eq) => (
            <article
              key={eq.id}
              className="flex flex-col justify-between rounded-2xl border border-[#232834] bg-[#13161D] p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-bold tracking-wider text-[#A3F700]">
                      {eq.codigo_interno}
                    </span>
                    <h2 className="truncate text-lg font-extrabold text-[#F5F3EA]">
                      {eq.nombre}
                    </h2>
                    <p className="text-sm text-[#9CA3AF]">
                      {eq.categoria}
                      {eq.marca_modelo ? ` · ${eq.marca_modelo}` : ""}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${getEstadoBadge(
                      eq.estado
                    )}`}
                  >
                    {eq.estado.replace("_", " ")}
                  </span>
                </div>

                {/* Alerta visual de mantenimiento */}
                {eq.mantenimiento_alerta === "VENCIDO" && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs font-bold text-red-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Mantenimiento vencido ({Math.abs(eq.dias_para_mantenimiento ?? 0)} días)
                    </span>
                  </div>
                )}
                {eq.mantenimiento_alerta === "PROXIMO" && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-200">
                    <Calendar className="h-4 w-4 shrink-0" />
                    <span>
                      Próximo mantenimiento en {eq.dias_para_mantenimiento ?? 0} día
                      {eq.dias_para_mantenimiento === 1 ? "" : "s"}
                    </span>
                  </div>
                )}

                <dl className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-[#232834] bg-[#0B0D11] p-3 text-xs">
                  <div>
                    <dt className="text-[#9CA3AF]">Pozo</dt>
                    <dd className="mt-0.5 truncate font-bold text-[#F5F3EA]">
                      {eq.pozo_codigo || "Base / Sin asignar"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#9CA3AF]">N° Serie</dt>
                    <dd className="mt-0.5 truncate font-mono font-semibold text-[#F5F3EA]">
                      {eq.numero_serie || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#9CA3AF]">Compra</dt>
                    <dd className="mt-0.5 font-semibold text-[#F5F3EA]">
                      {formatDateAr(eq.fecha_compra)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#9CA3AF]">Próx. Mantenimiento</dt>
                    <dd className="mt-0.5 font-semibold text-[#F5F3EA]">
                      {formatDateAr(eq.proximo_mantenimiento)}
                    </dd>
                  </div>
                </dl>

                {eq.notas_tecnicas && (
                  <p className="mt-2.5 line-clamp-2 text-xs text-[#9CA3AF]">
                    {eq.notas_tecnicas}
                  </p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#232834] pt-3">
                <button
                  type="button"
                  onClick={() => setQrEquipo(eq)}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#A3F700] px-3 text-sm font-extrabold text-[#0B0D11] transition hover:bg-[#b5ff2e]"
                >
                  <QrCode className="h-4 w-4" />
                  QR
                </button>
                <Link
                  href={`/equipo/${eq.qr_token}`}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm font-bold text-[#F5F3EA] transition hover:border-[#323949]"
                >
                  <ExternalLink className="h-4 w-4 text-[#9CA3AF]" />
                  Ficha
                </Link>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openEditModal(eq)}
                    title="Editar equipo"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#232834] bg-[#0B0D11] text-[#F5F3EA] hover:border-[#323949]"
                  >
                    <Pencil className="h-4 w-4 text-[#9CA3AF]" />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Modal Alta / Edición de Equipo */}
      {showFormModal && canEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#232834] bg-[#13161D] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#232834] pb-3">
              <h2 className="text-lg font-extrabold text-[#F5F3EA]">
                {editingEquipo
                  ? `Editar ${editingEquipo.codigo_interno}`
                  : "Alta de Nuevo Equipo"}
              </h2>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1.5 text-[#9CA3AF] hover:text-[#F5F3EA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEquipo} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Código interno *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingEquipo)}
                    value={codigoInterno}
                    onChange={(e) => setCodigoInterno(e.target.value.toUpperCase())}
                    placeholder="EQ-GRU-002"
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700] disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Categoría *
                  </label>
                  <select
                    value={categoria}
                    onChange={(e) => setCategoria(e.target.value as EquipoCategoria)}
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  >
                    {CATEGORIAS.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                  Nombre del equipo *
                </label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Grúa Auxiliar 2"
                  className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Marca / Modelo
                  </label>
                  <input
                    type="text"
                    value={marcaModelo}
                    onChange={(e) => setMarcaModelo(e.target.value)}
                    placeholder="Grove RT765E-2"
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    N° de Serie
                  </label>
                  <input
                    type="text"
                    value={numeroSerie}
                    onChange={(e) => setNumeroSerie(e.target.value)}
                    placeholder="GRV-2023-8841"
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Pozo asignado
                  </label>
                  <select
                    value={pozoIdInput}
                    onChange={(e) => setPozoIdInput(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  >
                    <option value="">Base / Sin asignar</option>
                    {activePozos.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.codigo}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Estado operativo
                  </label>
                  <select
                    value={estadoInput}
                    onChange={(e) => setEstadoInput(e.target.value as EquipoEstado)}
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  >
                    {ESTADOS.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Fecha de compra
                  </label>
                  <input
                    type="date"
                    value={fechaCompra}
                    onChange={(e) => setFechaCompra(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    Próximo mantenimiento
                  </label>
                  <input
                    type="date"
                    value={proximoMantenimiento}
                    onChange={(e) => setProximoMantenimiento(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                  Notas técnicas
                </label>
                <textarea
                  rows={3}
                  value={notasTecnicas}
                  onChange={(e) => setNotasTecnicas(e.target.value)}
                  placeholder="Observaciones de inspección, service o repuestos..."
                  className="w-full rounded-xl border border-[#232834] bg-[#0B0D11] p-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                />
              </div>

              {formError && (
                <p className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-sm text-red-200">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="h-11 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-sm font-bold text-[#9CA3AF]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#A3F700] px-5 text-sm font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saving ? "Guardando..." : editingEquipo ? "Guardar Cambios" : "Crear y Generar QR"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal QR de Equipo */}
      {qrEquipo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#232834] bg-[#13161D] p-5 text-center shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#232834] pb-3 text-left">
              <div>
                <p className="font-mono text-xs font-bold text-[#A3F700]">
                  {qrEquipo.codigo_interno}
                </p>
                <h2 className="text-lg font-extrabold text-[#F5F3EA]">{qrEquipo.nombre}</h2>
              </div>
              <button
                type="button"
                onClick={() => setQrEquipo(null)}
                className="p-1.5 text-[#9CA3AF] hover:text-[#F5F3EA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mx-auto my-4 flex h-64 w-64 items-center justify-center rounded-2xl bg-white p-3">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR ${qrEquipo.codigo_interno}`}
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="text-sm text-zinc-700">Generando QR...</span>
              )}
            </div>

            <p className="break-all rounded-xl border border-[#232834] bg-[#0B0D11] px-3 py-2 font-mono text-xs text-[#9CA3AF]">
              {qrTargetUrl}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleDownloadQrPng}
                disabled={!qrDataUrl}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#A3F700] px-3 text-sm font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                Descargar PNG
              </button>
              <button
                type="button"
                onClick={handlePrintQrLabel}
                disabled={!qrDataUrl}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm font-bold text-[#F5F3EA] hover:border-[#323949] disabled:opacity-50"
              >
                <Printer className="h-4 w-4 text-[#A3F700]" />
                Imprimir Etiqueta
              </button>
            </div>

            <Link
              href={`/equipo/${qrEquipo.qr_token}`}
              className="mt-3 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#232834] bg-[#1A1E28] text-sm font-bold text-[#F5F3EA] hover:border-[#323949]"
            >
              <ExternalLink className="h-4 w-4 text-[#9CA3AF]" />
              Abrir Ficha del Equipo
            </Link>
          </div>
        </div>
      )}

      {/* Modal Escáner QR con cámara + fallback manual */}
      {showScanner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#232834] bg-[#13161D] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#232834] pb-3">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#F5F3EA]">
                <Camera className="h-5 w-5 text-[#A3F700]" />
                Escanear QR de Equipo
              </h2>
              <button
                type="button"
                onClick={() => setShowScanner(false)}
                className="p-1.5 text-[#9CA3AF] hover:text-[#F5F3EA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-[#232834] bg-[#0B0D11]">
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-60 w-full object-cover"
              />
              {cameraActive && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-40 w-40 rounded-2xl border-2 border-[#A3F700] shadow-[0_0_0_999px_rgba(11,13,17,0.45)]" />
                </div>
              )}
            </div>

            {scannerError && (
              <p className="mt-3 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {scannerError}
              </p>
            )}

            <form onSubmit={handleManualScanSubmit} className="mt-4 space-y-2">
              <label className="block text-xs font-bold text-[#9CA3AF]">
                Ingreso manual (código interno ej. EQ-GRU-002 o token QR)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="EQ-GRU-002 o token..."
                  className="h-11 min-w-0 flex-1 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                />
                <button
                  type="submit"
                  disabled={!manualCode.trim()}
                  className="h-11 rounded-xl bg-[#A3F700] px-4 text-sm font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-40"
                >
                  Abrir
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
