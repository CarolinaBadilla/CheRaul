"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Plus,
  Shield,
  UserCheck,
  UserX,
  Users,
  X,
} from "lucide-react";

type CreatableRole = "SUPERVISOR" | "HSE" | "MANTENIMIENTO" | "GERENCIA";
type AnyRole = CreatableRole | "ADMIN";

interface ManagedUser {
  id: number;
  legajo: string;
  dni: string | null;
  nombre: string;
  cargo: string;
  rol: AnyRole;
  activo: boolean;
  created_at: string | null;
}

interface AdminUsersPanelProps {
  apiUrl: string;
  authToken: string;
  currentUserId: number;
  onStatusMessage?: (msg: string) => void;
}

const ROLE_OPTIONS: { value: CreatableRole; label: string }[] = [
  { value: "SUPERVISOR", label: "Supervisor de Campo" },
  { value: "MANTENIMIENTO", label: "Mantenimiento" },
  { value: "HSE", label: "Especialista HSE" },
  { value: "GERENCIA", label: "Gerencia / Company Man" },
];

export default function AdminUsersPanel({
  apiUrl,
  authToken,
  currentUserId,
  onStatusMessage,
}: AdminUsersPanelProps) {
  const [usuarios, setUsuarios] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // Modal Nuevo Usuario
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [nombre, setNombre] = useState("");
  const [dni, setDni] = useState("");
  const [legajo, setLegajo] = useState("");
  const [cargo, setCargo] = useState("");
  const [rol, setRol] = useState<CreatableRole>("SUPERVISOR");
  const [pin, setPin] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Modal Reset PIN
  const [pinTarget, setPinTarget] = useState<ManagedUser | null>(null);
  const [newPinValue, setNewPinValue] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);

  const fetchUsuarios = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`${apiUrl}/api/admin/usuarios`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudieron cargar los usuarios." }));
        throw new Error(err.detail || "No se pudieron cargar los usuarios.");
      }
      const data: { usuarios: ManagedUser[] } = await resp.json();
      setUsuarios(data.usuarios || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de conexión.");
    } finally {
      setLoading(false);
    }
  }, [apiUrl, authToken]);

  useEffect(() => {
    void fetchUsuarios();
  }, [fetchUsuarios]);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const resp = await fetch(`${apiUrl}/api/admin/usuarios`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          nombre: nombre.trim(),
          dni: dni.replace(/\D/g, ""),
          legajo: legajo.trim().toUpperCase(),
          cargo: cargo.trim(),
          rol,
          pin: pin.trim(),
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo crear el usuario." }));
        throw new Error(err.detail || "No se pudo crear el usuario.");
      }
      const data: { usuario: ManagedUser } = await resp.json();
      setShowCreateModal(false);
      setNombre("");
      setDni("");
      setLegajo("");
      setCargo("");
      setRol("SUPERVISOR");
      setPin("");
      await fetchUsuarios();
      onStatusMessage?.(`Usuario ${data.usuario.nombre} (${data.usuario.rol}) creado.`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Error al crear usuario.");
    } finally {
      setCreating(false);
    }
  };

  const handleChangeRole = async (user: ManagedUser, nextRole: CreatableRole) => {
    if (user.id === currentUserId || user.rol === nextRole) return;
    setBusyId(user.id);
    try {
      const resp = await fetch(`${apiUrl}/api/admin/usuarios/${user.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ rol: nextRole }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo cambiar el rol." }));
        throw new Error(err.detail || "No se pudo cambiar el rol.");
      }
      await fetchUsuarios();
      onStatusMessage?.(`Rol de ${user.nombre} actualizado a ${nextRole}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cambiar rol.");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (user: ManagedUser) => {
    if (user.id === currentUserId) return;
    setBusyId(user.id);
    try {
      const resp = user.activo
        ? await fetch(`${apiUrl}/api/admin/usuarios/${user.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${authToken}` },
          })
        : await fetch(`${apiUrl}/api/admin/usuarios/${user.id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({ activo: true }),
          });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo actualizar el estado." }));
        throw new Error(err.detail || "No se pudo actualizar el estado.");
      }
      await fetchUsuarios();
      onStatusMessage?.(
        user.activo ? `Cuenta de ${user.nombre} desactivada.` : `Cuenta de ${user.nombre} reactivada.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al actualizar cuenta.");
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    setPinError(null);
    const cleanPin = newPinValue.replace(/\D/g, "");
    if (cleanPin.length < 4 || cleanPin.length > 8) {
      setPinError("El PIN debe tener entre 4 y 8 dígitos.");
      return;
    }
    setBusyId(pinTarget.id);
    try {
      const resp = await fetch(`${apiUrl}/api/admin/usuarios/${pinTarget.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ pin_nuevo: cleanPin }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: "No se pudo resetear el PIN." }));
        throw new Error(err.detail || "No se pudo resetear el PIN.");
      }
      const targetName = pinTarget.nombre;
      setPinTarget(null);
      setNewPinValue("");
      onStatusMessage?.(`PIN de ${targetName} actualizado correctamente (bcrypt).`);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Error al resetear PIN.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold text-[#F5F3EA] md:text-2xl">
            <Shield className="h-6 w-6 text-[#A3F700]" />
            Administración de Usuarios
          </h1>
          <p className="mt-0.5 text-sm text-[#9CA3AF]">
            Alta de cuentas, asignación de roles y reseteo de PINs (edición de pozos restringida a Gerencia)
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCreateError(null);
            setShowCreateModal(true);
          }}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#A3F700] px-4 text-sm font-extrabold text-[#0B0D11] transition hover:bg-[#b5ff2e]"
        >
          <Plus className="h-4 w-4" />
          Nuevo Usuario
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-4 py-3 text-sm font-semibold text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-[#232834] bg-[#13161D] p-8 text-center text-sm text-[#9CA3AF]">
          Cargando usuarios...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {usuarios.map((u) => {
            const isSelf = u.id === currentUserId;
            return (
              <article
                key={u.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 ${
                  u.activo
                    ? "border-[#232834] bg-[#13161D]"
                    : "border-red-500/25 bg-[#13161D]/60 opacity-80"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-extrabold text-[#F5F3EA]">
                        {u.nombre}
                      </h2>
                      <p className="truncate text-sm text-[#9CA3AF]">{u.cargo}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                        u.activo
                          ? "bg-[#A3F700]/15 text-[#A3F700]"
                          : "bg-red-500/20 text-red-200"
                      }`}
                    >
                      {u.activo ? "ACTIVO" : "INACTIVO"}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-[#232834] bg-[#0B0D11] p-2.5 text-xs">
                    <div>
                      <span className="text-[#9CA3AF]">Legajo</span>
                      <p className="font-mono font-bold text-[#F5F3EA]">{u.legajo}</p>
                    </div>
                    <div>
                      <span className="text-[#9CA3AF]">DNI</span>
                      <p className="font-mono font-bold text-[#F5F3EA]">{u.dni || "—"}</p>
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-2 border-t border-[#232834] pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-[#9CA3AF]">
                      <Users className="h-3.5 w-3.5" />
                      Rol
                    </span>
                    {isSelf || u.rol === "ADMIN" ? (
                      <span className="rounded-lg border border-[#A3F700]/40 bg-[#A3F700]/10 px-2.5 py-1 text-xs font-extrabold text-[#A3F700]">
                        {u.rol}
                      </span>
                    ) : (
                      <select
                        disabled={busyId === u.id}
                        value={u.rol}
                        onChange={(e) =>
                          void handleChangeRole(u, e.target.value as CreatableRole)
                        }
                        className="h-9 rounded-lg border border-[#232834] bg-[#0B0D11] px-2.5 text-xs font-bold text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                      >
                        {ROLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.value}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === u.id}
                      onClick={() => {
                        setPinTarget(u);
                        setNewPinValue("");
                        setPinError(null);
                      }}
                      className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-xs font-bold text-[#F5F3EA] hover:border-[#323949] disabled:opacity-40"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-[#A3F700]" />
                      Resetear PIN
                    </button>
                    {!isSelf && (
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => void handleToggleActive(u)}
                        className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold disabled:opacity-40 ${
                          u.activo
                            ? "border-red-500/35 bg-red-500/10 text-red-200 hover:bg-red-500/20"
                            : "border-[#A3F700]/40 bg-[#A3F700]/15 text-[#A3F700] hover:bg-[#A3F700]/25"
                        }`}
                      >
                        {u.activo ? (
                          <>
                            <UserX className="h-3.5 w-3.5" />
                            Desactivar
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5" />
                            Activar
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal Nuevo Usuario */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#232834] bg-[#13161D] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#232834] pb-3">
              <h2 className="text-lg font-extrabold text-[#F5F3EA]">Crear Nuevo Usuario</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 text-[#9CA3AF] hover:text-[#F5F3EA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                  Nombre y Apellido *
                </label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Roberto Díaz"
                  className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">DNI *</label>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    value={dni}
                    onChange={(e) => setDni(e.target.value.replace(/\D/g, "").slice(0, 12))}
                    placeholder="35123456"
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">Legajo *</label>
                  <input
                    type="text"
                    required
                    value={legajo}
                    onChange={(e) => setLegajo(e.target.value.toUpperCase())}
                    placeholder="LEG-410"
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">Cargo *</label>
                <input
                  type="text"
                  required
                  value={cargo}
                  onChange={(e) => setCargo(e.target.value)}
                  placeholder="Técnico de Mantenimiento / Supervisor"
                  className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">Rol *</label>
                  <select
                    value={rol}
                    onChange={(e) => setRol(e.target.value as CreatableRole)}
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 text-sm text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  >
                    {ROLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                    PIN inicial (4 dígitos) *
                  </label>
                  <input
                    type="password"
                    required
                    inputMode="numeric"
                    maxLength={8}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                    placeholder="••••"
                    className="h-11 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-sm tracking-widest text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                  />
                </div>
              </div>

              {createError && (
                <p className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-sm text-red-200">
                  {createError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="h-11 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-sm font-bold text-[#9CA3AF]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#A3F700] px-5 text-sm font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {creating ? "Creando..." : "Crear Usuario"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Reset PIN */}
      {pinTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-[#232834] bg-[#13161D] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#232834] pb-3">
              <h2 className="text-base font-extrabold text-[#F5F3EA]">
                Resetear PIN · {pinTarget.nombre}
              </h2>
              <button
                type="button"
                onClick={() => setPinTarget(null)}
                className="p-1 text-[#9CA3AF] hover:text-[#F5F3EA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleResetPin} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#9CA3AF]">
                  Nuevo PIN (4 a 8 dígitos)
                </label>
                <input
                  type="password"
                  required
                  inputMode="numeric"
                  maxLength={8}
                  value={newPinValue}
                  onChange={(e) => setNewPinValue(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  placeholder="••••"
                  className="h-12 w-full rounded-xl border border-[#232834] bg-[#0B0D11] px-3 font-mono text-lg tracking-[0.4em] text-[#F5F3EA] outline-none focus:border-[#A3F700]"
                />
              </div>

              {pinError && (
                <p className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                  {pinError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPinTarget(null)}
                  className="h-10 rounded-xl border border-[#232834] bg-[#0B0D11] px-4 text-sm font-bold text-[#9CA3AF]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busyId === pinTarget.id}
                  className="h-10 rounded-xl bg-[#A3F700] px-4 text-sm font-extrabold text-[#0B0D11] hover:bg-[#b5ff2e] disabled:opacity-50"
                >
                  Guardar PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
