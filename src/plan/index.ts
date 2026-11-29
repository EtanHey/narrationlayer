import type { NarrationPacingConfig } from "../core/render-types.js";
import { planNarrationUtterances, type PlannedUtterance } from "./utterances.js";
import { DEFAULT_COLON_PAUSE_SECONDS, splitForBreathing } from "./breathing.js";

export interface Piece {
  text: string;
  pauseAfterSeconds: number;
}

/** Job planner: legacy pacing by default, sentence boundaries when selected. */
export function utterancesV1(text: string, config: NarrationPacingConfig = {}): Piece[] {
  if (config.splitting === "sentence") {
    const sentencePad = config.pause_strategy === "none" ? 0 : config.sentence_pause_seconds ?? 0.55;
    return breathingV1(text, sentencePad, 0, 0);
  }
  return planNarrationUtterances(text, config).map(piece => ({ text: piece.text, pauseAfterSeconds: piece.pause_after_seconds }));
}

/** breathing-v1: the runner planner, with its original pad arguments. */
export function breathingV1(text: string, sentencePad: number, commaPad: number, colonPad = DEFAULT_COLON_PAUSE_SECONDS): Piece[] {
  return splitForBreathing(text, sentencePad, commaPad, colonPad).map(piece => ({ text: piece.text, pauseAfterSeconds: piece.padAfterSeconds }));
}

export function toPlannedUtterances(pieces: Piece[]): PlannedUtterance[] {
  return pieces.map(piece => ({ text: piece.text, pause_after_seconds: piece.pauseAfterSeconds }));
}

export function toBreathingPieces(pieces: Piece[]): ReturnType<typeof splitForBreathing> {
  return pieces.map(piece => ({ text: piece.text, padAfterSeconds: piece.pauseAfterSeconds }));
}
