// Rendering the structured `audio.generate` parameters into the Gemini Interactions request, per model family (ADR-0042 §7),
// and reading the response. Pure: the adapter sends what this builds, the actual request body goes into the evidence.
// Lyria (music, short tones): one prompt text with the structured fields written the way its documentation asks for them
// (`Lyrics:` section, `[Verse]` / `[Chorus]` tags the caller writes, "Instrumental only, no vocals.", `[0:00 - 0:10]`
// lines, "120 BPM", "in G major"), reference images as image contents. Gemini TTS (speech): the speaking style in front
// of the text, `generation_config.speech_config` for the voices (one speaker: a voice; two: named speakers).
import type { AudioRequest } from "../application/ports.ts";
import { modelEntry } from "../domain/models.ts";

export type Family = "LYRIA" | "TTS";

/** The family a model belongs to (decided by what it serves: VOICE models are speech models). */
export function familyOf(model: string): Family {
  return modelEntry("GEMINI", model).capabilities.types.includes("VOICE") ? "TTS" : "LYRIA";
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;

/** The text of a Lyria request: the prompt, then each structured field that was given. */
export function lyriaPrompt(request: AudioRequest): string {
  const { params, model } = request;
  const lines = [params.prompt];
  const tempo = [
    params.bpm === undefined ? null : `${params.bpm} BPM`,
    params.musical_key === undefined ? null : `in ${params.musical_key}`,
  ].filter((part): part is string => part !== null);
  if (tempo.length > 0) lines.push(`${tempo.join(", ")}.`);
  if (params.instrumental === true) lines.push("Instrumental only, no vocals.");
  if (params.vocals !== undefined) lines.push(`Vocals: ${params.vocals}.`);
  // A model that always returns its own fixed length is not told a length.
  if (params.duration_ms !== undefined && !modelEntry("GEMINI", model).capabilities.fixed_duration)
    lines.push(`Length: about ${Math.round(params.duration_ms / 1000)} seconds.`);
  if (params.sections !== undefined)
    lines.push("Structure:", ...params.sections.map((s) => `[${clock(s.start_ms)} - ${clock(s.end_ms)}] ${s.text}`));
  if (params.lyrics !== undefined) lines.push("Lyrics:", params.lyrics);
  return lines.join("\n");
}

/** The text of a speech request: the style in front when given (multi-speaker turns are written in the prompt). */
export function speechPrompt(request: AudioRequest): string {
  const { prompt, style } = request.params;
  return style === undefined ? prompt : `${style}: ${prompt}`;
}

export interface InteractionBody {
  readonly model: string;
  readonly input: string | readonly Record<string, unknown>[];
  readonly store: false;
  readonly automatic_continuation: false;
  readonly response_format?: Record<string, unknown>;
  readonly generation_config?: Record<string, unknown>;
}

const MIME_OF_FORMAT = { MP3: "audio/mp3", WAV: "audio/wav" } as const;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** The request body, reference images inline (base64). */
export function renderRequest(request: AudioRequest): InteractionBody {
  const common = { model: request.model, store: false, automatic_continuation: false } as const;
  if (familyOf(request.model) === "TTS") {
    const speakers = request.params.speakers;
    return {
      ...common,
      input: speechPrompt(request),
      response_format: { type: "audio" },
      ...(speakers === undefined
        ? {}
        : {
            generation_config: {
              speech_config:
                speakers.length === 1
                  ? [{ voice: (speakers[0] as { voice: string }).voice }]
                  : speakers.map((s) => ({ speaker: s.name, voice: s.voice })),
            },
          }),
    };
  }
  const text = lyriaPrompt(request);
  const format = request.params.output_format;
  return {
    ...common,
    input:
      request.references.length === 0
        ? text
        : [
            { type: "text", text },
            ...request.references.map((r) => ({ type: "image", mime_type: "image/png", data: base64(r.bytes) })),
          ],
    ...(format === undefined ? {} : { response_format: { type: "audio", mime_type: MIME_OF_FORMAT[format] } }),
  };
}

/** The request as kept in the evidence: reference images reduced to their digests. */
export function evidenceRequest(body: InteractionBody, request: AudioRequest): Record<string, unknown> {
  if (typeof body.input === "string") return { ...body };
  let next = 0;
  return {
    ...body,
    input: body.input.map((part) =>
      part.type === "image"
        ? { type: "image", mime_type: part.mime_type, sha256: request.references[next++]?.sha256 }
        : part,
    ),
  };
}

/** A WAV file around raw 16-bit little-endian mono PCM (Gemini TTS returns `audio/L16;rate=24000` without a header). */
export function wrapPcm16(pcm: Uint8Array, sampleRate: number, channels = 1): Uint8Array {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** The sample rate a raw L16 media type states (`audio/L16;codec=pcm;rate=24000`), null when it does not. */
export function rateOf(mediaType: string): number | null {
  const match = /(?:^|;)\s*rate=(\d+)/i.exec(mediaType);
  return match === null ? null : Number(match[1]);
}
