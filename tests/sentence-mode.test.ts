import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { renderLocalTts } from "../src/pipelines/local-tts/index.js";
import { hashReferenceClip } from "../src/pipelines/local-tts/take-cache.js";
import { prepareSpeechChannels } from "../src/text-normalize.js";
import { renderSegment } from "../src/pipelines/job-render/index.js";

import { expect, test } from "bun:test";
import { getRendererConfigFromEnv } from "../src/service.js";
import { planBreathingPieces } from "../src/pipelines/local-tts/breathing.js";
import { computeContentHashKey } from "../src/pipelines/local-tts/take-cache.js";
import { qwenConfigFromProfile } from "../src/profiles.js";
import { utterancesV1, toBreathingPieces } from "../src/plan/index.js";
import { splitLongPieces } from "../src/plan/breathing.js";

const TEXT = "First, we check the build. Next: we read the results, carefully. Finally, we ship!";

test("sentence profile keeps commas and colons inside exactly three generations", () => {
  const config = qwenConfigFromProfile({ id: "synthetic", render: { splitting: "sentence", sentence_pause_seconds: "0.5", comma_pause_seconds: "0.2" } });
  expect(config.splitting).toBe("sentence");
  expect(getRendererConfigFromEnv(config).qwen?.splitting).toBe("sentence");
  const sentence = planBreathingPieces(TEXT, 0.5, 0.2, 0.35, 0.2, config.splitting);
  expect(sentence).toEqual([
    { text: "First, we check the build.", padAfterSeconds: 0.5 },
    { text: "Next: we read the results, carefully.", padAfterSeconds: 0.5 },
    { text: "Finally, we ship!", padAfterSeconds: 0 },
  ]);
  expect(planBreathingPieces(TEXT, 0.5, 0.2).length).toBeGreaterThan(3);
  expect(splitLongPieces(toBreathingPieces(utterancesV1(TEXT, config)), 0.2)).toEqual(sentence);
});

test("sentence mode retains the 24-word safety cap and middle clause cut", () => {
  const text = Array.from({ length: 40 }, (_, i) => `word${i}${i === 19 ? ',' : ''}`).join(" ") + ".";
  const pieces = planBreathingPieces(text, 0.5, 0.2, 0.35, 0.2, "sentence");
  expect(pieces).toHaveLength(2);
  expect(pieces[0]!.text.endsWith(",")).toBe(true);
  expect(pieces.map(p => p.text).join(" ")).toBe(text);
  for (const piece of pieces) expect(piece.text.split(/\s+/).length).toBeLessThanOrEqual(24);
});

test("sentence mode without pause overrides still splits sentences", () => {
  expect(planBreathingPieces(TEXT, undefined, 0, undefined, 0.14, "sentence")).toHaveLength(3);
});

test("default keeps its cache key while sentence mode gets a distinct key", () => {
  const key = (splitting?: "default" | "sentence") => computeContentHashKey({ spokenText: TEXT,
    referenceAudioSha256: "a".repeat(64), referenceText: "Synthetic reference.", params: { splitting } });
  expect(key("default")).toBe(key());
  expect(key("sentence")).not.toBe(key());
});

test("invalid profile splitting is rejected at the boundary", () => {
  expect(() => qwenConfigFromProfile({ id: "synthetic", render: { splitting: "sentnce" } })).toThrow("splitting");
});


function syntheticWav() {
  const pcm = Buffer.alloc(48000);
  for (let i = 0; i < 24000; i++) {
    const gain = i < 20400 ? 1 : i < 23280 ? Math.exp(-(i - 20400) / 360) : 0;
    pcm.writeInt16LE(Math.round(4000 * gain * Math.sin(i * 2 * Math.PI * 180 / 24000)), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF"); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

test("sentence cache with stale checks is remade and judges the same three rendered pieces", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nl-sentence-"));
  const requests: string[] = [];
  const wav = syntheticWav();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const body: unknown = await req.json();
    if (typeof body !== "object" || body === null || !("text" in body) || typeof body.text !== "string") throw new Error("Missing text");
    requests.push(body.text);
    return Response.json({ audio_b64: wav.toString("base64") });
  } });
  try {
    const referenceClip = path.join(dir, "reference.wav");
    await writeFile(referenceClip, wav);
    const cacheDir = path.join(dir, "cache");
    await mkdir(cacheDir);
    const takeChecks = { pitchCeilingHz: 300, retries: 0 };
    const key = computeContentHashKey({ spokenText: TEXT, referenceText: "Synthetic reference.", referenceAudioSha256: await hashReferenceClip(referenceClip), params: { splitting: "sentence", takeChecks } });
    await writeFile(path.join(cacheDir, `${key}.wav`), wav);
    const output = path.join(dir, "take.wav");
    const result = await renderLocalTts({ text: TEXT, output, cacheDir, cache: true,
      sampleRate: 24000, authToken: "synthetic", timeoutMs: 10000, takeChecks, prepareSpeechChannels,
      recogniseTake: async () => TEXT.split(/\s+/).map((word, i) => ({ word, start: i * 0.1, end: (i + 1) * 0.1 })),
      resolved: { referenceClip, referenceText: "Synthetic reference.", daemonUrl: `http://127.0.0.1:${server.port}`, splitting: "sentence" } });
    expect(result.kind).toBe("rendered");
    expect(requests).toEqual([TEXT, ...planBreathingPieces(TEXT, undefined, 0, undefined, 0.14, "sentence").map(p => p.text)]);
    const receipt = JSON.parse(await readFile(`${output}.cache.json`, "utf8"));
    expect(receipt.cacheKey).toBe(key);
    expect(receipt.takeChecks.cachedChecks.action).toBe("re-made");
    expect(receipt.takeChecks.cutJoins.piecesChecked).toBe(2);
  } finally { server.stop(true); await rm(dir, { recursive: true, force: true }); }
});

test("job renderer sends the sentence plan even with a small legacy utterance limit", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nl-sentence-job-"));
  const requests: string[] = [];
  try {
    await renderSegment("segment", { title: "Synthetic", script: TEXT }, {
      artifactsDir: path.join(dir, "artifacts"), dataDir: dir, jobId: "synthetic", voiceProfile: "synthetic",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        requests.push(body.text);
        return Response.json({ audio_b64: syntheticWav().toString("base64"), audio_duration_ms: 1000 });
      },
    }, { splitting: "sentence", sentence_pause_seconds: 0.5, comma_pause_seconds: 0.2,
      max_utterance_words: 3, daemon_url: "http://synthetic.invalid", auth_token: "synthetic",
      reference_clip: path.join(dir, "reference.wav"), reference_text: "Synthetic reference.",
      audio_duration_probe: async () => 4,
      audio_assembler: async ({ outputPath }) => { await writeFile(outputPath, syntheticWav()); },
    });
    expect(requests).toEqual(planBreathingPieces(TEXT, 0.5, 0.2, undefined, 0.2, "sentence").map(p => p.text));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
