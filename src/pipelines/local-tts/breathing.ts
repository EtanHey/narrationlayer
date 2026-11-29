import { writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { breathingV1, toBreathingPieces } from "../../plan/index.js";
import { splitLongPieces } from "../../plan/breathing.js";
import { buildPcmSilenceArgs, escapeConcatPath, buildWavConcatArgs } from "../../audio/ffmpeg-args.js";
import { ffmpegRun, ffmpegToMonoS16Wav, ffmpegAtempo } from "../../audio/ffmpeg-run.js";
import { synthesize } from "./synthesis.js";
import { RunnerFailure } from "./failure.js";
import type { JoinedPiece } from "./keep-pieces.js";

/** The pieces breathing cuts `spokenText` into; fewer than 2 means the take has no joins. */
export function planBreathingPieces(spokenText: string, sentencePad?: number, commaPad = 0, colonPad?: number, splitPause = commaPad, splitting?: "default" | "sentence") {
  const planned = splitting === "sentence"
    ? toBreathingPieces(breathingV1(spokenText, sentencePad ?? 0.55, 0, 0))
    : sentencePad === undefined
    ? [{ text: spokenText.trim(), padAfterSeconds: 0 }]
    : toBreathingPieces(breathingV1(spokenText, sentencePad, commaPad, colonPad));
  return splitLongPieces(planned, splitPause);
}

/**
 * BREATHING stage: re-synthesize the whole-segment text as discrete sentence/clause
 * pieces, mono-s16 each, then concat them interleaved with PCM silence pads so the
 * voice "breathes" between sentences. Without profile pauses it only cuts text longer
 * than MAX_BREATHING_PIECE_WORDS. Runs AFTER atempo, BEFORE loudness. Overwrites `output` in place with
 * the assembled, padded WAV.
 */
export async function applyBreathingInPlace(opts: {
  output: string;
  sampleRate: number;
  spokenText: string;
  /** The profile's pauses; without them the text is cut only where it is too long. */
  pads?: { sentence: number; comma: number; colon?: number };
  /** Silence after a piece cut for length. */
  splitPause: number;
  splitting?: "default" | "sentence";
  daemonUrl: string;
  authToken: string;
  referenceClip: string;
  referenceText: string;
  model?: string;
  timeoutMs: number;
  eqHighshelfHz?: number;
  eqHighshelfGainDb?: number;
  atempo?: number;
  /** Called after the join succeeds, while each piece's joined audio still exists. */
  onJoined?: (pieces: JoinedPiece[]) => Promise<void>;
}): Promise<{ applied: boolean; pieces: number }> {
  const pieces = planBreathingPieces(opts.spokenText, opts.pads?.sentence, opts.pads?.comma, opts.pads?.colon, opts.splitPause, opts.splitting);
  // Nothing to interleave: 0 or 1 piece => leave the whole-segment WAV untouched.
  if (pieces.length < 2) {
    return { applied: false, pieces: pieces.length };
  }

  const dir = path.dirname(opts.output);
  const base = path.basename(opts.output);
  const concatEntries: string[] = [];
  const joined: JoinedPiece[] = [];
  const cleanup: string[] = [];
  let preserveIntermediates = false;
  try {
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      // Synthesize this piece via the SAME daemon path as the whole segment.
      const audioBuf = await synthesize({
        daemonUrl: opts.daemonUrl,
        authToken: opts.authToken,
        referenceClip: opts.referenceClip,
        referenceText: opts.referenceText,
        model: opts.model,
        text: piece.text,
        timeoutMs: opts.timeoutMs,
      });
      const rawPath = path.join(dir, `${base}.breath-${i}.raw`);
      const wavPath = path.join(dir, `${base}.breath-${i}.wav`);
      cleanup.push(rawPath, wavPath);
      await writeFile(rawPath, audioBuf);
      await ffmpegToMonoS16Wav(rawPath, wavPath, opts.sampleRate, {
        eqHighshelfHz: opts.eqHighshelfHz,
        eqHighshelfGainDb: opts.eqHighshelfGainDb,
      });
      // Apply atempo PER PIECE (before silence) so the speech is sped/slowed but the
      // PCM-silence breaths keep their EXACT profile pad durations.
      if (opts.atempo !== undefined) {
        const tempoPath = path.join(dir, `${base}.breath-${i}.tempo.wav`);
        cleanup.push(tempoPath);
        await ffmpegAtempo(wavPath, tempoPath, opts.sampleRate, opts.atempo);
        concatEntries.push(tempoPath);
      } else {
        concatEntries.push(wavPath);
      }
      joined.push({ text: piece.text, audioPath: concatEntries.at(-1)! });
      // Interleave a PCM-silence breath after every piece except the last.
      if (piece.padAfterSeconds > 0 && i < pieces.length - 1) {
        const silPath = path.join(dir, `${base}.sil-${i}.wav`);
        cleanup.push(silPath);
        await ffmpegRun(
          buildPcmSilenceArgs(silPath, piece.padAfterSeconds, opts.sampleRate),
        );
        concatEntries.push(silPath);
        joined[i]!.pauseAfterPath = silPath;
      }
    }

    const listPath = path.join(dir, `${base}.breath.concat.txt`);
    cleanup.push(listPath);
    await writeFile(
      listPath,
      concatEntries.map((p) => `file '${escapeConcatPath(p)}'`).join("\n"),
      "utf8",
    );
    const assembled = path.join(dir, `${base}.breath.out.wav`);
    cleanup.push(assembled);
    await ffmpegRun(buildWavConcatArgs(listPath, assembled));
    if (opts.onJoined) await opts.onJoined(joined);
    await rename(assembled, opts.output);
    // `assembled` was renamed onto output; drop it from cleanup-removal set.
    cleanup.splice(cleanup.indexOf(assembled), 1);
    return { applied: true, pieces: pieces.length };
  } catch (error) {
    // Match the former immediate exit on HTTP/missing-audio failures. Ordinary
    // thrown failures (including timeouts and ffmpeg errors) still clean up.
    preserveIntermediates = error instanceof RunnerFailure;
    throw error;
  } finally {
    const { unlink } = await import("node:fs/promises");
    for (const p of preserveIntermediates ? [] : cleanup) {
      try {
        await unlink(p);
      } catch {
        /* best effort */
      }
    }
  }
}
