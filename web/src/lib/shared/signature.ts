/**
 * Shared speech-cache signature primitives for both synthesis bridges
 * (workspace `tts.ts` and news/studio `studio/speech.ts`).
 *
 * A signature must cover everything that changes the audio: the
 * post-processing version, voice, spoken text, delivery parameters, seed —
 * and the voice-studio revision (package version + model identity + the
 * character profile hash), so retraining a character or swapping model
 * weights invalidates cached audio instead of silently reusing the old
 * voice. The revision string is composed here (pure) and *read* by
 * `studio/speech.ts` (`voiceStudioRevision`), which owns the filesystem
 * access; this module stays importable from tests and render scripts.
 *
 * Pure functions; only `node:crypto` is imported.
 */
import { createHash } from 'node:crypto'

/**
 * Post-processing version: loudness alignment + silence trim + short-block
 * merge/split. Bumping it re-synthesizes existing projects once so old
 * unprocessed audio is never mixed with new.
 */
export const SPEECH_PROC_VERSION = 'proc2'

/**
 * Placeholder revision used when the embedded voice-studio copy cannot be
 * inspected (files missing/unreadable, or a non-Qwen system voice). It is a
 * stable constant — never a timestamp — so signatures stay reproducible;
 * bump it manually only when the embedded copy is replaced without any
 * readable version marker changing. See docs/voice-studio-sync.md.
 */
export const VOICE_STUDIO_REVISION_PLACEHOLDER = 'vs-rev-unknown'

export type VoiceRevisionParts = {
  /** voice-studio package.json `version`, if readable. */
  packageVersion?: string | null
  /** Model directory identity, e.g. `Qwen3-TTS-12Hz-1.7B-Base-8bit`. */
  modelId?: string | null
  /** Short hash of the character profile (profile.json + speaker vector,
   *  or the voices.json entry for built-in voices). */
  profileHash?: string | null
}

/**
 * Compose the stable revision string folded into speech signatures.
 * Missing parts degrade to explicit markers rather than disappearing, so a
 * profile appearing/disappearing still changes the revision.
 */
export function composeVoiceRevision(parts: VoiceRevisionParts): string {
  const clean = (value: string | null | undefined, fallback: string) =>
    value && value.trim() ? value.trim() : fallback
  return [
    `vs-${clean(parts.packageVersion, 'unknown')}`,
    clean(parts.modelId, 'model-unknown'),
    clean(parts.profileHash, 'profile-unknown'),
  ].join('/')
}

/** Short content hash for profile bytes / JSON entries. */
export function shortHash(data: string | Uint8Array): string {
  return createHash('sha1').update(data).digest('hex').slice(0, 12)
}

/**
 * Cache signature over an ordered list of JSON-serializable parts.
 * `length` trims the hex digest (workspace filenames use 16, the on-disk
 * speech cache uses the full digest).
 */
export function speechSignature(parts: readonly unknown[], length = 16): string {
  return createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, length)
}

export type VoiceSignatureInput = {
  voice: string
  spokenText: string
  mood: string
  strength: number
  tempo: number
  seed: number
}

/**
 * Workspace block signature: post-processing version + voice revision +
 * delivery parameters. The revision defaults to the stable placeholder so
 * the function stays pure/deterministic; synthesis passes the real revision
 * read from the embedded voice-studio copy (`voiceStudioRevision`).
 * Changing either version re-synthesizes existing projects once so stale
 * audio is never mixed with new.
 */
export function buildVoiceSignature(
  input: VoiceSignatureInput,
  revision: string = VOICE_STUDIO_REVISION_PLACEHOLDER,
): string {
  return speechSignature([
    SPEECH_PROC_VERSION,
    revision,
    input.voice,
    input.spokenText.trim(),
    input.mood,
    Number(input.strength.toFixed(2)),
    Number(input.tempo.toFixed(2)),
    input.seed,
  ])
}

/**
 * In-memory key for one synthesized line, shared by the news (`keyFor`) and
 * studio (`soundKey`) pipelines so preview and export look up the same
 * audio. Not a cache signature — it only has to be consistent within a run.
 */
export function speechLineKey(voice: string, rate: number, text: string): string {
  return JSON.stringify([voice, rate, text.trim()])
}
