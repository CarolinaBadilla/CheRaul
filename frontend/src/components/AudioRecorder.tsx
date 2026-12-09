"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square, Loader2 } from "lucide-react";

interface AudioRecorderProps {
  onAudioReady: (b64: string, mimeType: string) => void;
  onAudioRejected?: (reason: string) => void;
  disabled?: boolean;
}

const MIN_DURATION_MS = 1500;
const MIN_BLOB_BYTES = 3000;
const SHORT_AUDIO_NOTICE =
  "Audio muy corto o sin voz, mantené presionado para hablar.";

const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

function detectSupportedMimeType(): string {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return "";
  }
  for (const type of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return "";
}

export default function AudioRecorder({
  onAudioReady,
  onAudioRejected,
  disabled = false,
}: AudioRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStartMsRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const startRecording = async () => {
    if (disabled || isProcessing || isRecording) return;
    setError(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError("Tu navegador no soporta grabación de audio.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = detectSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const durationMs = Date.now() - recordingStartMsRef.current;
        setIsRecording(false);
        stopTracks();

        const resolvedMime =
          recorder.mimeType || mimeType || chunksRef.current[0]?.type || "audio/mp4";
        const blob = new Blob(chunksRef.current, { type: resolvedMime });

        if (
          chunksRef.current.length === 0 ||
          durationMs < MIN_DURATION_MS ||
          blob.size < MIN_BLOB_BYTES
        ) {
          if (onAudioRejected) {
            onAudioRejected(SHORT_AUDIO_NOTICE);
          } else {
            setError(SHORT_AUDIO_NOTICE);
          }
          return;
        }

        setIsProcessing(true);

        const reader = new FileReader();
        reader.onloadend = () => {
          setIsProcessing(false);
          const result = typeof reader.result === "string" ? reader.result : "";
          const base64 = result.includes(",") ? result.split(",")[1] : result;
          if (base64) {
            onAudioReady(base64, resolvedMime);
          }
        };
        reader.onerror = () => {
          setIsProcessing(false);
          const msg = "No se pudo procesar el audio grabado.";
          if (onAudioRejected) {
            onAudioRejected(msg);
          } else {
            setError(msg);
          }
        };
        reader.readAsDataURL(blob);
      };

      recordingStartMsRef.current = Date.now();
      recorder.start(250);
      setSeconds(0);
      setIsRecording(true);
      timerRef.current = setInterval(() => {
        setSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      stopTracks();
      const msg = "Permiso de micrófono denegado o no disponible.";
      if (onAudioRejected) {
        onAudioRejected(msg);
      } else {
        setError(msg);
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
  };

  const toggleRecording = () => {
    if (isRecording) {
      stopRecording();
    } else {
      void startRecording();
    }
  };

  const formattedTime = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(
    seconds % 60
  ).padStart(2, "0")}`;

  return (
    <div className="flex flex-col items-stretch gap-1">
      <button
        type="button"
        onClick={toggleRecording}
        disabled={disabled || isProcessing}
        aria-label={isRecording ? "Detener grabación de voz" : "Grabar reporte por voz"}
        className={`flex h-12 min-h-[48px] min-w-[48px] items-center justify-center gap-2 rounded-xl px-4 text-base font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
          isRecording
            ? "animate-pulse bg-red-600 text-[#F5F3EA] shadow-lg shadow-red-600/30 hover:bg-red-500"
            : "bg-[#A3F700] text-[#0B0D11] shadow-lg shadow-[#A3F700]/20 hover:bg-[#b5ff2e]"
        }`}
      >
        {isProcessing ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : isRecording ? (
          <>
            <Square className="h-4 w-4 fill-current" />
            <span className="font-mono text-sm">{formattedTime}</span>
          </>
        ) : (
          <>
            <Mic className="h-5 w-5" />
            <span className="hidden sm:inline">Voz</span>
          </>
        )}
      </button>
      {error && <p className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
