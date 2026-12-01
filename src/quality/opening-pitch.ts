import { pitchFrames } from "./take-checks.js";

/**
 * Opening pitch: a take whose first words are pitched far above the rest of the same take
 * (heard as a shouted opening) is retried. The ceiling check misses it when the spike stays
 * under the profile's ceiling: the 30 Nov `fleet-rules-02` take opened at 280 Hz, under a
 * 300 Hz ceiling, over a 140 Hz body.
 *
 * Opening: the voiced frames in the first `windowSeconds` after the first voiced frame.
 * Body: every voiced frame after that. Medians of each, from the same YIN tracker as the
 * ceiling check. Measured on that page's 114 expert takes (2 s window): fleet-rules-02 2.00×,
 * the next 1.69×, median 1.14×. Its host takes (mostly short questions) top out at 1.41×.
 * Under 20 voiced opening or 50 voiced body frames (0.5 s of pitch) a take is not judged.
 */
export const OPENING_PITCH_DEFAULTS = { windowSeconds: 2, maxRatio: 1.8, minOpeningFrames: 20, minBodyFrames: 50 };
export type OpeningPitchOptions = Partial<typeof OPENING_PITCH_DEFAULTS>;

export type OpeningPitchResult = {
  failed: boolean;
  openingHz: number | null;
  bodyHz: number | null;
  ratio: number | null;
  openingFrames: number;
  bodyFrames: number;
  note?: "not judged: too little voiced opening or body";
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b), i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i]! : (sorted[i - 1]! + sorted[i]!) / 2;
}

/** Judge voiced frames (`center` in samples at `sampleRate`), as `pitchFrames` returns them. */
export function openingPitchFromFrames(frames: readonly { center: number; hz: number }[], sampleRate: number,
  options: OpeningPitchOptions = {}): OpeningPitchResult {
  const o = { ...OPENING_PITCH_DEFAULTS, ...options };
  if (!(o.maxRatio > 1) || !(o.windowSeconds > 0)) throw new Error("invalid opening pitch options");
  const end = (frames[0]?.center ?? 0) + o.windowSeconds * sampleRate;
  const opening = frames.filter(f => f.center < end).map(f => f.hz);
  const body = frames.filter(f => f.center >= end).map(f => f.hz);
  if (opening.length < o.minOpeningFrames || body.length < o.minBodyFrames)
    return { failed: false, openingHz: null, bodyHz: null, ratio: null, openingFrames: opening.length,
      bodyFrames: body.length, note: "not judged: too little voiced opening or body" };
  const openingHz = median(opening), bodyHz = median(body), ratio = openingHz / bodyHz;
  return { failed: ratio > o.maxRatio, openingHz, bodyHz, ratio, openingFrames: opening.length, bodyFrames: body.length };
}

export function openingPitch(samples: Float32Array, sampleRate: number, options: OpeningPitchOptions = {}) {
  return openingPitchFromFrames(pitchFrames(samples, sampleRate), sampleRate, options);
}

/** The retry reason, e.g. `opening-pitch: opening pitch 2.0× body (280 Hz vs 140 Hz)`. */
export function openingPitchReason(r: OpeningPitchResult) {
  return `opening-pitch: opening pitch ${r.ratio!.toFixed(1)}× body (${Math.round(r.openingHz!)} Hz vs ${Math.round(r.bodyHz!)} Hz)`;
}
