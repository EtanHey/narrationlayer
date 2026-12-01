import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { openingPitch, openingPitchFromFrames, openingPitchReason, OPENING_PITCH_DEFAULTS } from "../src/quality/opening-pitch.js";
import { checkTake } from "../src/quality/check-take.js";
import { renderLocalTts, type LocalTtsRenderOptions } from "../src/pipelines/local-tts/index.js";
import { prepareSpeechChannels } from "../src/text-normalize.js";

// Synthetic voice: tone segments (Hz, or a [from, to] glide), phase-continuous, decaying over the last 0.15 s.
type Segment = { hz: number | [number, number]; seconds: number } | { silence: number };
function signal(sr: number, segments: Segment[]): Float32Array {
  const total = segments.reduce((n, s) => n + Math.round(sr * ("silence" in s ? s.silence : s.seconds)), 0);
  const out = new Float32Array(total), fade = total - Math.round(sr * 0.15);
  let i = 0, phase = 0;
  for (const s of segments) {
    const count = Math.round(sr * ("silence" in s ? s.silence : s.seconds));
    for (let k = 0; k < count; k++, i++) {
      if ("silence" in s) continue;
      const hz = typeof s.hz === "number" ? s.hz : s.hz[0] + (s.hz[1] - s.hz[0]) * k / count;
      phase += 2 * Math.PI * hz / sr;
      out[i] = 0.2 * Math.sin(phase) * (i < fade ? 1 : Math.exp(-(i - fade) / (sr * 0.03)));
    }
  }
  return out;
}
function wav(samples: Float32Array, sr: number) {
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => pcm.writeInt16LE(Math.round(v * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF"); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const SHOUTED: Segment[] = [{ hz: 280, seconds: 2 }, { hz: 140, seconds: 4 }];

test("a high opening over a normal body fails with the ratio in its reason", () => {
  const r = openingPitch(signal(8000, SHOUTED), 8000);
  expect(r.failed).toBe(true);
  expect(r.ratio!).toBeCloseTo(2, 1);
  expect(openingPitchReason(r)).toBe("opening-pitch: opening pitch 2.0× body (280 Hz vs 140 Hz)");
});

test("the opening is timed from the first voiced frame, not from the file start", () => {
  // Timed from the file start, the first 2 s would be silence and the take would not be judged.
  const r = openingPitch(signal(8000, [{ silence: 2.5 }, ...SHOUTED]), 8000);
  expect(r.failed).toBe(true);
  expect(r.openingHz!).toBeCloseTo(280, 0);
});

test("an ordinary take, one stressed first word and a rising question ending do not fail", () => {
  const ordinary = openingPitch(signal(8000, [{ hz: 150, seconds: 1 }, { hz: 135, seconds: 2 }, { hz: 145, seconds: 3 }]), 8000);
  expect(ordinary).toMatchObject({ failed: false });
  expect(ordinary.ratio!).toBeLessThan(1.1);
  // One stressed word at 1.8× for 0.5 s: most of the opening is still at body pitch.
  expect(openingPitch(signal(8000, [{ hz: 250, seconds: 0.5 }, { hz: 140, seconds: 5.5 }]), 8000).failed).toBe(false);
  // A question that glides up to twice the body pitch over its last second.
  const question = openingPitch(signal(8000, [{ hz: 140, seconds: 4 }, { hz: [140, 280], seconds: 1 }]), 8000);
  expect(question.failed).toBe(false);
  expect(question.ratio!).toBeLessThan(1.1);
});

test("a take with too little voiced body is not judged", () => {
  const r = openingPitch(signal(8000, [{ hz: 280, seconds: 2 }, { hz: 140, seconds: 0.3 }]), 8000);
  expect(r).toMatchObject({ failed: false, ratio: null, note: "not judged: too little voiced opening or body" });
  expect(r.bodyFrames).toBeLessThan(OPENING_PITCH_DEFAULTS.minBodyFrames);
});

test("the threshold is a ratio strictly above 1.8×, and bad options throw", () => {
  // 248 Hz over 140 Hz is 1.77×; 256 Hz is 1.83×.
  expect(openingPitch(signal(8000, [{ hz: 248, seconds: 2 }, { hz: 140, seconds: 4 }]), 8000).failed).toBe(false);
  expect(openingPitch(signal(8000, [{ hz: 256, seconds: 2 }, { hz: 140, seconds: 4 }]), 8000).failed).toBe(true);
  expect(() => openingPitch(signal(8000, SHOUTED), 8000, { maxRatio: 1 })).toThrow();
});

// Real pitch tracks (numbers, no audio) from the 30 Nov page's kept takes; see the fixture's "about".
const fixture = JSON.parse(readFileSync("tests/fixtures/opening-pitch-tracks.json", "utf8")) as
  { sampleRate: number; tracks: Record<string, { frames: [number, number][] }> };
const judged = (key: string) => openingPitchFromFrames(
  fixture.tracks[key]!.frames.map(([center, hz]) => ({ center, hz })), fixture.sampleRate);

test("real takes: the shouted fleet-rules-02 fails; the nearest other expert take, a median one and a host question pass", () => {
  const shouted = judged("fleet-rules-02");
  expect(shouted.failed).toBe(true);
  expect(shouted.ratio!).toBeCloseTo(2.0, 1);
  expect(openingPitchReason(shouted)).toBe("opening-pitch: opening pitch 2.0× body (280 Hz vs 140 Hz)");
  expect(judged("memory-22")).toMatchObject({ failed: false });
  expect(judged("memory-22").ratio!).toBeCloseTo(1.69, 2);
  expect(judged("fleet-rules-11")).toMatchObject({ failed: false });
  expect(judged("google-04")).toMatchObject({ failed: false });
  expect(judged("google-04").ratio).not.toBeNull();
});

test("check-take fails a take with a shouted opening and passes the same words at an even pitch", async () => {
  await mkdir("docs.local/opening-pitch-tests", { recursive: true });
  const dir = path.resolve(await mkdtemp("docs.local/opening-pitch-tests/check-"));
  try {
    await writeFile(path.join(dir, "sent"), "Hello moon.");
    await writeFile(path.join(dir, "words.json"), JSON.stringify([{ word: "Hello", start: 0.1, end: 2 }, { word: "moon.", start: 2.1, end: 5.8 }]));
    for (const [name, segments, pass] of [["shouted", SHOUTED, false], ["even", [{ hz: 140, seconds: 6 }], true]] as const) {
      await writeFile(path.join(dir, `${name}.wav`), wav(signal(24000, [...segments]), 24000));
      const verdict = await checkTake(path.join(dir, `${name}.wav`), path.join(dir, "sent"), path.join(dir, "words.json"), "synthetic", 300);
      expect(verdict.pitch.failed).toBe(false);
      expect(verdict.openingPitch.failed).toBe(!pass);
      expect(verdict.pass).toBe(pass);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("the runner retries a take with a shouted opening that is under the pitch ceiling, and keeps the even take", async () => {
  await mkdir("docs.local/opening-pitch-tests", { recursive: true });
  const dir = path.resolve(await mkdtemp("docs.local/opening-pitch-tests/runner-"));
  let calls = 0;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() {
    calls++;
    return Response.json({ audio_b64: wav(signal(24000, calls === 1 ? SHOUTED : [{ hz: 140, seconds: 6 }]), 24000).toString("base64") });
  } });
  try {
    await writeFile(path.join(dir, "reference.wav"), wav(signal(24000, [{ hz: 140, seconds: 1 }]), 24000));
    const args: LocalTtsRenderOptions = { text: "Hello moon.", output: path.join(dir, "out.wav"), sampleRate: 24000,
      resolved: { daemonUrl: `http://127.0.0.1:${server.port}`, referenceClip: path.join(dir, "reference.wav"), referenceText: "Synthetic reference." },
      cacheDir: path.join(dir, "cache"), cache: true, authToken: "synthetic", timeoutMs: 10000, prepareSpeechChannels,
      recogniseTake: async () => [{ word: "Hello", start: 0.1, end: 2 }, { word: "moon", start: 2.1, end: 5.8 }],
      takeChecks: { pitchCeilingHz: 300, retries: 2 } };
    await renderLocalTts(args);
    expect(calls).toBe(2);
    const receipt = JSON.parse(await readFile(`${args.output}.cache.json`, "utf8"));
    expect(receipt.takeChecks).toMatchObject({ attempts: 2, gaveUp: false,
      failures: [{ source: "render", attempt: 1, reason: "opening-pitch: opening pitch 2.0× body (280 Hz vs 140 Hz)" }] });
    // Like the ceiling check, a shouted take is never kept as a best word-mismatch take.
    expect(receipt.takeChecks.wordMatch.attempts[0]).toEqual({ source: "render", attempt: 1, editCount: null });
  } finally { server.stop(true); await rm(dir, { recursive: true, force: true }); }
});
