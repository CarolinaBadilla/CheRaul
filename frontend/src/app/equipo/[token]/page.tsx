"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  Pencil,
  QrCode,
  Wrench,
  X,
} from "lucide-react";

import { BrandIsotype } from "@/components/BrandLogo";
import type { EquipoEstado, EquipoItem } from "@/components/EquiposSection";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const AUTH_STORAGE_KEY = "cheraul_auth_v2";
const POST_LOGIN_REDIRECT_KEY = "cheraul_post_login_redirect";

interface EventoEquipo {
  id: number;
  operador: string;
  equipo?: string | null;
  estado?: "ABIERTO" | "CERRADO";
  resumen_tecnico: string;
  categoria: "ENERGIA" | "LOGISTICA" | "HSE";
  npt_minutos: number;
  hash_integridad: string;
  created_at: string | null;
}

function formatDateAr(iso: string | null): string {
  if (!iso) return "Sin fecha";
  const parts = iso.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return iso;
}

function formatDateTimeAr(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function EquipoQrDetailPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const tokenParam = typeof params?.token === "string" ? params.token : "";

  const [authToken, setAuthToken] = useState<string | null>(null);
  const [equipo, setEquipo] = useState<EquipoItem | null>(null);
  const [eventos, setEventos] = useState<EventoEquipo[]>([]);
  const [puedeEditar, setPuedeEditar] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [showQrModal, setShowQrModal] = useState(false);

  // Edición rápida desde campo
  const [editing, setEditing] = useState(false);
  const [editEstado, setEditEstado] = useState<EquipoEstado>("OPERATIVO");
  const [editProxMant, setEditProxMant] = useState("");
  const [editNotas, setEditNotas] = useState("");
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const loadFicha = useCallback(
    async (bearer: string) => {
      if (!tokenParam) return;
      setLoading(true);
      setError(null);
      try {
        const resp = await fetch(
          `${API_URL}/api/equipos/qr/${encodeURIComponent(tokenParam)}`,
          {
            headers: { Authorization: `Bearer ${bearer}` },
          }
        );
        if (resp.status === 401) {
          window.sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, `/equipo/${tokenParam}`);
          router.replace("/");
          return;
        }
        if (!resp.ok) {
          const err = await resp
            .json()
            .catch(() => ({ detail: "No se pudo cargar la ficha del equipo." }));
          throw new Error(err.detail || "No se pudo cargar la ficha del equipo.");
        }
        const data: {
          equipo: EquipoItem;
          eventos: EventoEquipo[];
          puede_editar: boolean;
        } = await resp.json();
        setEquipo(data.equipo);
        setEventos(data.eventos || []);
        setPuedeEditar(Boolean(data.puede_editar));
        setEditEstado(data.equipo.estado);
        setEditProxMant(data.equipo.proximo_mantenimiento || "");
        setEditNotas(data.equipo.notas_tecnicas || "");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error de conexión.");
      } finally {
        setLoading(false);
      }
    },
    [router, tokenParam]
  );

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) {
        if (tokenParam) {
          window.sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, `/equipo/${tokenParam}`);
        }
        router.replace("/");
        return;
      }
      const parsed = JSON.parse(raw) as { token?: string };
      if (!parsed.token) {
        if (tokenParam) {
          window.sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, `/equipo/${tokenParam}`);
        }
        router.replace("/");
        return;
      }
      setAuthToken(parsed.token);
      void loadFicha(parsed.token);
    } catch {
      router.replace("/");
    }
  }, [loadFicha, router, tokenParam]);

  useEffect(() => {
    if (!equipo) return;
    const url = `${window.location.origin}/equipo/${equipo.qr_token}`;
    void QRCode.toDataURL(url, {
      width: 280,
      margin: 2,
      color: { dark: "#0B0D11", light: "#FFFFFF" },
    })
      .then((d) => setQrDataUrl(d))
      .catch(() => setQrDataUrl(""));
  }, [equipo]);

  const handleQuickSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!authToken || !equipo) return;
    setSaving(true);
    setBanner(null);
    try {
      const resp = await fetch(`${API_URL}/api/equipos/${equipo.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          estado: editEstado,
          proximo_mantenimiento: editProxMant || null,
          notas_tecnicas: editNotas.trim() || null,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo actualizar el equipo." }));
        throw new Error(err.detail || "No se pudo actualizar el equipo.");
      }
      const data: { equipo: EquipoItem } = await resp.json();
      setEquipo(data.equipo);
      setEditing(false);
      setBanner("Ficha técnica actualizada correctamente.");
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Error al actualizar.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-[#0B0D11] text-[#F5F3EA]">
      <header className="shrink-0 border-b border-[#232834] bg-[#0B0D11]/95 px-4 py-3">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#232834] bg-[#13161D] px-3 text-sm font-bold text-[#F5F3EA] hover:border-[#323949]"
            >
              <ArrowLeft className="h-4 w-4 text-[#A3F700]" />
              Volver
            </Link>
            <div className="flex items-center gap-2">
              <BrandIsotype className="h-7 w-7" cutoutColor="#0B0D11" />
              <span className="text-sm font-extrabold text-[#F5F3EA]">Ficha de Equipo QR</span>
            </div>
          </div>

          {equipo && (
            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#232834] bg-[#13161D] px-3 text-sm font-bold text-[#F5F3EA] hover:border-[#323949]"
            >
              <QrCode className="h-4 w-4 text-[#A3F700]" />
              Ver QR
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 overflow-y-auto p-4 pb-10">
        {banner && (
          <div className="flex items-center justify-between rounded-xl border border-[#A3F700]/40 bg-[#A3F700]/10 px-4 py-2.5 text-sm font-semibold text-[#F5F3EA]">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#A3F700]" />
              {banner}
            </span>
            <button type="button" onClick={() => setBanner(null)}>
              <X className="h-4 w-4 text-[#9CA3AF]" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#232834] bg-[#13161D] p-8 text-center text-sm text-[#9CA3AF]">
            Cargando ficha técnica del equipo...
          </div>
        ) : error || !equipo ? (
          <div className="rounded-2xl border border-red-500/40 bg-red-500/15 p-6 text-center">
            <p className="text-base font-bold text-red-200">
              {error || "No se encontró el equipo."}
            </p>
            <Link
              href="/"
              className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-[#A3F700] px-5 text-sm font-extrabold text-[#0B0D11]"
            >
              Volver al Panel Principal
            </Link>
          </div>
        ) : (
          <>
            {/* Tarjeta Principal de Inventario */}
            <section className="rounded-2xl border border-[#232834] bg-[#13161D] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-sm font-extrabold tracking-wider text-[#A3F700]">
                    {equipo.codigo_interno}
                  </span>
                  <h1 className="mt-0.5 text-2xl font-extrabold text-[#F5F3EA]">
                    {equipo.nombre}
                  </h1>
                  <p className="text-sm text-[#9CA3AF]">
                    {equipo.categoria}
                    {equipo.marca_modelo ? ` · ${equipo.marca_modelo}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-extrabold ${
                      equipo.estado === "BLOQUEADO_LOTO"
                        ? "border-red-500/40 bg-red-500/15 text-red-200"
                        : equipo.estado === "EN_MANTENIMIENTO"
                        ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                        : "border-[#A3F700]/40 bg-[#A3F700]/15 text-[#A3F700]"
                    }`}
                  >
                    {equipo.estado.replace("_", " ")}
                  </span>
                  {puedeEditar && (
                    <button
                      type="button"
                      onClick={() => setEditing((v) => !v)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-xs font-bold text-[#F5F3EA] hover:border-[#323949]"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[#A3F700]" />
                      Actualizar
                    </button>
                  )}
                </div>
              </div>

              {/* Alerta de Mantenimiento Preventivo */}
              {equipo.mantenimiento_alerta === "VENCIDO" && (
                <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-red-500/45 bg-red-500/15 px-4 py-3 text-sm font-bold text-red-200">
                  <AlertTriangle className="h-5 w-5 shrink-0" />
                  <span>
                    Mantenimiento preventivo VENCIDO hace{" "}
                    {Math.abs(equipo.dias_para_mantenimiento ?? 0)} días (programado para{" "}
                    {formatDateAr(equipo.proximo_mantenimiento)}).
                  </span>
                </div>
              )}
              {equipo.mantenimiento_alerta === "PROXIMO" && (
                <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-4 py-3 text-sm font-bold text-amber-200">
                  <Calendar className="h-5 w-5 shrink-0" />
                  <span>
                    Próximo mantenimiento en {equipo.dias_para_mantenimiento ?? 0} día
                    {equipo.dias_para_mantenimiento === 1 ? "" : "s"} (
                    {formatDateAr(equipo.proximo_mantenimiento)}).
                  </span>
                </div>
              )}

              <dl className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[#232834] bg-[#0B0D11] p-4 sm:grid-cols-2 md:grid-cols-4">
                <div>
                  <dt className="text-xs font-semibold text-[#9CA3AF]">Fecha de compra</dt>
                  <dd className="mt-1 text-base font-bold text-[#F5F3EA]">
                    {formatDateAr(equipo.fecha_compra)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[#9CA3AF]">Próximo mantenimiento</dt>
                  <dd
                    className={`mt-1 text-base font-bold ${
                      equipo.mantenimiento_alerta === "VENCIDO"
                        ? "text-red-300"
                        : equipo.mantenimiento_alerta === "PROXIMO"
                        ? "text-amber-300"
                        : "text-[#A3F700]"
                    }`}
                  >
                    {formatDateAr(equipo.proximo_mantenimiento)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[#9CA3AF]">N° de Serie</dt>
                  <dd className="mt-1 font-mono text-base font-bold text-[#F5F3EA]">
                    {equipo.numero_serie || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-[#9CA3AF]">Pozo asignado</dt>
                  <dd className="mt-1 text-base font-bold text-[#F5F3EA]">
                    {equipo.pozo_codigo || "Base / Sin asignar"}
                  </dd>
                </div>
              </dl>

              {equipo.notas_tecnicas && (
                <div className="mt-4 rounded-xl border border-[#232834] bg-[#1A1E28] p-3.5 text-sm text-[#F5F3EA]">
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#9CA3AF]">
                    <Wrench className="h-3.5 w-3.5 text-[#A3F700]" />
                    Notas técnicas
                  </p>
                  <p>{equipo.notas_tecnicas}</p>
                </div>
              )}

              {editing && puedeEditar && (
                <form
                  onSubmit={handleQuickSave}
                  className="mt-4 space-y-3 rounded-xl border border-[#A3F700]/40 bg-[#0B0D11] p-4"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                        Estado operativo
                      </label>
                      <select
                        value={editEstado}
                        onChange={(e) => setEditEstado(e.target.value as EquipoEstado)}
                        className="h-11 w-full rounded-xl border border-[#232834] bg-[#13161D] px-3 text-sm text-[#F5F3EA]"
                      >
                        <option value="OPERATIVO">Operativo</option>
                        <option value="EN_MANTENIMIENTO">En Mantenimiento</option>
                        <option value="BLOQUEADO_LOTO">Bloqueado LOTO</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                        Próximo mantenimiento
                      </label>
                      <input
                        type="date"
                        value={editProxMant}
                        onChange={(e) => setEditProxMant(e.target.value)}
                        className="h-11 w-full rounded-xl border border-[#232834] bg-[#13161D] px-3 text-sm text-[#F5F3EA]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                      Notas técnicas
                    </label>
                    <textarea
                      rows={2}
                      value={editNotas}
                      onChange={(e) => setEditNotas(e.target.value)}
                      className="w-full rounded-xl border border-[#232834] bg-[#13161D] p-2.5 text-sm text-[#F5F3EA]"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="h-10 rounded-xl border border-[#232834] px-4 text-sm font-bold text-[#9CA3AF]"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="h-10 rounded-xl bg-[#A3F700] px-4 text-sm font-extrabold text-[#0B0D11]"
                    >
                      {saving ? "Guardando..." : "Guardar Ficha"}
                    </button>
                  </div>
                </form>
              )}
            </section>

            {/* Historial de Movimientos y Reportes en Bitácora */}
            <section className="rounded-2xl border border-[#232834] bg-[#13161D] p-5">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#F5F3EA]">
                  <ClipboardList className="h-5 w-5 text-[#A3F700]" />
                  Últimos Movimientos y Reportes en Bitácora ({eventos.length})
                </h2>
              </div>

              {eventos.length === 0 ? (
                <p className="rounded-xl border border-[#232834] bg-[#0B0D11] p-4 text-sm text-[#9CA3AF]">
                  Sin reportes vinculados a este equipo en la bitácora del pozo.
                </p>
              ) : (
                <div className="space-y-3">
                  {eventos.map((ev) => (
                    <article
                      key={ev.id}
                      className="rounded-xl border border-[#232834] bg-[#0B0D11] p-3.5"
                    >
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md border border-[#323949] bg-[#13161D] px-2 py-0.5 font-bold text-[#F5F3EA]">
                            {ev.categoria}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 font-bold ${
                              ev.estado === "ABIERTO"
                                ? "bg-amber-400/20 text-amber-200"
                                : "bg-[#222733] text-[#9CA3AF]"
                            }`}
                          >
                            {ev.estado || "CERRADO"}
                          </span>
                          <span className="font-semibold text-[#F5F3EA]">{ev.operador}</span>
                        </div>
                        <span className="font-mono text-[#9CA3AF]">
                          {formatDateTimeAr(ev.created_at)}
                        </span>
                      </div>

                      <p className="text-sm leading-relaxed text-[#F5F3EA]">
                        {ev.resumen_tecnico}
                      </p>

                      <div className="mt-2 flex items-center justify-between text-xs text-[#9CA3AF]">
                        <span>{ev.equipo || equipo.nombre}</span>
                        <span className="font-mono">SHA-256: {ev.hash_integridad}</span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Modal QR */}
      {showQrModal && equipo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-[#232834] bg-[#13161D] p-5 text-center shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-mono text-sm font-extrabold text-[#A3F700]">
                {equipo.codigo_interno}
              </h3>
              <button type="button" onClick={() => setShowQrModal(false)}>
                <X className="h-5 w-5 text-[#9CA3AF]" />
              </button>
            </div>
            <div className="mx-auto my-3 flex h-56 w-56 items-center justify-center rounded-xl bg-white p-2">
              {qrDataUrl && <img src={qrDataUrl} alt="QR equipo" className="h-full w-full" />}
            </div>
            <button
              type="button"
              onClick={() => {
                if (!qrDataUrl) return;
                const a = document.createElement("a");
                a.href = qrDataUrl;
                a.download = `QR_${equipo.codigo_interno}.png`;
                a.click();
              }}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#A3F700] text-sm font-extrabold text-[#0B0D11]"
            >
              <Download className="h-4 w-4" />
              Descargar QR (PNG)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
