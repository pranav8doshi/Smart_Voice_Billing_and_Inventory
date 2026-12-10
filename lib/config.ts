// Single source of tunable behaviour. Never hard-code these values elsewhere.

export const AUDIO_RETENTION_DAYS = 10; // delete audio after N days (daily cron)
export const MAX_RECORDING_SECONDS = 300; // auto-stop
export const SILENCE_AUTOSTOP_SECONDS = 45; // auto-stop after this much silence
export const AUDIO_BITRATE = 32_000; // MediaRecorder audioBitsPerSecond (webm/opus)
export const DEFAULT_MIN_QTY = 2; // reorder level for new items
export const ALIAS_MIN_CONFIRMATIONS = 2; // alias auto-applies only after N confirmations
export const VELOCITY_WINDOW_DAYS = 30; // sales-speed window
export const SLOW_MOVER_MIN_SALES = 5; // below this (per 90d), use min_qty not velocity
export const FULL_CATALOG_PROMPT_MAX_ITEMS = 1500; // above this, use shortlist (2-stage) matching
export const MAX_PROMPT_ALIASES = 200; // learned aliases sent as hints in the prompt

export const RECORDINGS_BUCKET = "recordings";

// Model ids are env-overridable so they can be swapped without code changes.
export const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
export const GROQ_STT_MODEL = process.env.GROQ_STT_MODEL ?? "whisper-large-v3";
export const GROQ_LLM_MODEL = process.env.GROQ_LLM_MODEL ?? "openai/gpt-oss-120b";
