"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AUDIO_BITRATE, MAX_RECORDING_SECONDS, RECORDINGS_BUCKET, SILENCE_AUTOSTOP_SECONDS } from "@/lib/config";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/browser";
import { Icon } from "./Icon";
import { MAX_AUDIO_BYTES } from "@/lib/uploadChecks";

type Phase = "idle" | "recording" | "uploading" | "processing" | "error";

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
const SILENCE_RMS = 0.012; // below this counts as silence

/** One tap to start, one tap to stop. Uploads directly to storage, then runs AI extraction. */
export function Recorder() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const lastSoundRef = useRef(0);
  const wakeRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => () => cleanup(), []);

  function cleanup() {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    ctxRef.current?.close().catch(() => {});
    wakeRef.current?.release().catch(() => {});
    timerRef.current = rafRef.current = null;
    streamRef.current = null;
    ctxRef.current = null;
    wakeRef.current = null;
  }

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      streamRef.current = stream;
      const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      const rec = new MediaRecorder(stream, { mimeType: mimeType || undefined, audioBitsPerSecond: AUDIO_BITRATE });
      chunksRef.current = [];
      rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
      rec.onstop = () => void finish(rec.mimeType || mimeType || "audio/webm");
      rec.start(1000);
      recRef.current = rec;

      // Level meter + silence auto-stop
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        const rms = Math.sqrt(sum / buf.length);
        setLevel(Math.min(1, rms * 8));
        if (rms > SILENCE_RMS) lastSoundRef.current = Date.now();
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      startedAtRef.current = lastSoundRef.current = Date.now();
      setSeconds(0);
      timerRef.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setSeconds(s);
        const silentFor = (Date.now() - lastSoundRef.current) / 1000;
        if (s >= MAX_RECORDING_SECONDS || silentFor >= SILENCE_AUTOSTOP_SECONDS) stop();
      }, 500);

      wakeRef.current = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
      setPhase("recording");
    } catch (e) {
      cleanup();
      setError(e instanceof Error ? `Microphone: ${e.message}` : "Microphone not available");
      setPhase("error");
    }
  }

  function stop() {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    recRef.current = null;
  }

  async function finish(mime: string) {
    const duration = (Date.now() - startedAtRef.current) / 1000;
    cleanup();
    const blob = new Blob(chunksRef.current, { type: mime.split(";")[0] });
    chunksRef.current = [];
    if (duration < 1.5 || blob.size < 2000) {
      setPhase("idle");
      setError("Recording too short — try again.");
      return;
    }
    try {
      setPhase("uploading");
      if (blob.size > MAX_AUDIO_BYTES) throw new Error("Recording exceeds 20 MB. Use a shorter recording.");
      const res = await apiFetch("/api/sessions", {
        method: "POST",
        body: JSON.stringify({ mime, duration_s: Math.round(duration * 10) / 10 }),
      });
      const created = await res.json();
      if (!res.ok) throw new Error(created.error ?? "Could not start session");
      const { error: upErr } = await supabaseBrowser()
        .storage.from(RECORDINGS_BUCKET)
        .uploadToSignedUrl(created.path, created.token, blob, { contentType: blob.type });
      if (upErr) throw new Error(`Upload failed: ${upErr.message}`);

      setPhase("processing");
      // Even if processing fails, the review screen offers retry + manual add.
      await apiFetch(`/api/sessions/${created.id}/process`, { method: "POST" }).catch(() => null);
      router.push(`/review/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setPhase("error");
    }
  }

  const mm = String(Math.floor(seconds / 60)).padStart(1, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  return (
    <div className="flex flex-col items-center gap-5 py-6">
      {phase === "recording" ? (
        <>
          <div className="badge-danger !text-xs">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" /> Recording · <span className="tabular-nums">{mm}:{ss}</span>
          </div>
          <div className="h-2 w-64 overflow-hidden rounded-full bg-slate-200" aria-label="Microphone level">
            <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-75" style={{ width: `${level * 100}%` }} />
          </div>
          <button onClick={stop}
            className="relative flex h-36 w-36 flex-col items-center justify-center gap-1 rounded-full bg-red-600 text-lg font-semibold tracking-wide text-white shadow-lg ring-8 ring-red-100 transition-transform hover:bg-red-700 active:scale-95">
            <span className="h-7 w-7 rounded-md bg-white" aria-hidden />
            Stop
          </button>
          <p className="max-w-xs text-center text-sm text-slate-500">
            Before stopping, say &ldquo;Final&rdquo;, then part brand, bike model, side, part and quantity.
            For example, &ldquo;Final, Honda Shine BS6, front brake cable, two pieces.&rdquo;
          </p>
        </>
      ) : phase === "uploading" || phase === "processing" ? (
        <div className="flex h-40 flex-col items-center justify-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" aria-hidden />
          <p className="font-medium">{phase === "uploading" ? "Uploading…" : "Finding parts…"}</p>
        </div>
      ) : (
        <>
          <button onClick={start}
            className="flex h-36 w-36 flex-col items-center justify-center gap-1.5 rounded-full bg-emerald-700 text-lg font-semibold tracking-wide text-white shadow-lg ring-8 ring-emerald-100 transition-transform hover:bg-emerald-800 active:scale-95">
            <Icon name="mic" size={40} />
            Start
          </button>
        </>
      )}
      {error && <p className="flex max-w-xs items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert"><Icon name="alert" size={16} />{error}</p>}
    </div>
  );
}
