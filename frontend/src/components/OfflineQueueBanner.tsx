"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WifiOff, RefreshCw } from "lucide-react";

export const OFFLINE_QUEUE_KEY = "cheraul_offline_queue";

export interface QueuedChatPayload {
  id: string;
  pozo_id: number;
  turno_id: number;
  modo: "reporte" | "consulta";
  texto: string;
  audio_b64: string | null;
  mime_type: string | null;
  foto_url: string | null;
  queued_at: string;
}

export function getOfflineQueue(): QueuedChatPayload[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: QueuedChatPayload[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignorar error de cuota de almacenamiento
  }
}

export function enqueueOfflineMessage(
  payload: Omit<QueuedChatPayload, "id" | "queued_at">
): QueuedChatPayload[] {
  const current = getOfflineQueue();
  const next: QueuedChatPayload[] = [
    ...current,
    {
      ...payload,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      queued_at: new Date().toISOString(),
    },
  ];
  saveOfflineQueue(next);
  return next;
}

interface OfflineQueueBannerProps {
  apiUrl: string;
  authToken: string;
  queueVersion: number;
  onSynced: (syncedCount: number) => void;
}

export default function OfflineQueueBanner({
  apiUrl,
  authToken,
  queueVersion,
  onSynced,
}: OfflineQueueBannerProps) {
  const [isOnline, setIsOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const syncingRef = useRef(false);

  const refreshQueueCount = useCallback(() => {
    setPendingCount(getOfflineQueue().length);
  }, []);

  const syncQueue = useCallback(async () => {
    if (syncingRef.current || !authToken) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const queue = getOfflineQueue();
    if (queue.length === 0) {
      setPendingCount(0);
      return;
    }

    syncingRef.current = true;
    setIsSyncing(true);

    const remaining: QueuedChatPayload[] = [];
    let synced = 0;

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        const resp = await fetch(`${apiUrl}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            pozo_id: item.pozo_id,
            turno_id: item.turno_id,
            modo: item.modo,
            texto: item.texto,
            audio_b64: item.audio_b64,
            mime_type: item.mime_type,
            foto_url: item.foto_url,
          }),
        });

        if (!resp.ok && resp.status >= 500) {
          remaining.push(item);
        } else if (resp.ok) {
          synced += 1;
        }
      } catch {
        remaining.push(...queue.slice(i));
        break;
      }
    }

    saveOfflineQueue(remaining);
    setPendingCount(remaining.length);
    setIsSyncing(false);
    syncingRef.current = false;

    if (synced > 0) {
      onSynced(synced);
    }
  }, [apiUrl, authToken, onSynced]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    setIsOnline(navigator.onLine);
    refreshQueueCount();

    const handleOnline = () => {
      setIsOnline(true);
      void syncQueue();
    };
    const handleOffline = () => {
      setIsOnline(false);
      refreshQueueCount();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    if (navigator.onLine && getOfflineQueue().length > 0) {
      void syncQueue();
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshQueueCount, syncQueue]);

  useEffect(() => {
    refreshQueueCount();
  }, [queueVersion, refreshQueueCount]);

  if (isOnline && pendingCount === 0) {
    return null;
  }

  return (
    <div className="border-b border-amber-400/35 bg-amber-500/15 px-4 py-2.5 text-amber-200">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 text-xs sm:text-sm">
        <div className="flex items-center gap-2 font-medium">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {!isOnline
              ? `Sin señal · ${pendingCount} ${
                  pendingCount === 1 ? "reporte" : "reportes"
                } en cola local`
              : isSyncing
              ? `Sincronizando ${pendingCount} ${
                  pendingCount === 1 ? "reporte pendiente" : "reportes pendientes"
                }...`
              : `${pendingCount} ${
                  pendingCount === 1 ? "reporte" : "reportes"
                } en cola local listos para sincronizar`}
          </span>
        </div>

        {isOnline && pendingCount > 0 && (
          <button
            type="button"
            onClick={() => void syncQueue()}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            Reintentar
          </button>
        )}
      </div>
    </div>
  );
}
