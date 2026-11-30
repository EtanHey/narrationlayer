// NarrationLayer is now SpokenLayer. Every old name keeps working: the env names, the home folders (read in place
// until `migrate-data` copies them), the bin names, the MCP server and its tool names. Each test below runs an
// old-name caller and a new-name caller against the same code.
import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { readEnv } from "../src/core/env.js";
import { homeDirPair, migrateHomeDirs, MIGRATION_MARKER, resolveHomeDir } from "../src/home-dirs.js";
import { spawnChecked } from "./support/spawn.js";
import { compatProfile, fixture, runner, runnerArgs, wrappers } from "./compat/harness.js";

const ROOT = path.resolve(import.meta.dir, "..");
const BUN = process.execPath;
const NOTE = /^\[spokenlayer\] NARRATIONLAYER_[A-Z0-9_]+ is a deprecated name; use SPOKENLAYER_[A-Z0-9_]+\. NARRATIONLAYER_\* names keep working \(NarrationLayer is now SpokenLayer\)\.$/;

function scratch(label: string): string {
  return mkdtempSync(path.join(os.tmpdir(), `spokenlayer-rename-${label}-`));
}

/** A child environment with no inherited SpokenLayer or NarrationLayer variable, so each case sets exactly its own. */
function childEnv(home: string, extra: Record<string, string> = {}): Record<string, string | undefined> {
  return { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, ...extra };
}

function run(args: string[], env: Record<string, string | undefined>) {
  const result = spawnChecked([BUN, ...args], { cwd: ROOT, env, timeout: 10_000 });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

/** Every file under a folder with its bytes (symlinks by target), for byte-for-byte comparisons. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const rel = path.relative(dir, full);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) out[rel] = `-> ${readlinkSync(full)}`;
      else if (stat.isDirectory()) walk(full);
      else out[rel] = readFileSync(full, "base64");
    }
  };
  walk(dir);
  return out;
}

test("readEnv: SPOKENLAYER_<NAME> wins whenever set, even empty; NARRATIONLAYER_<NAME> is the fallback", () => {
  expect(readEnv("DATA_DIR", { SPOKENLAYER_DATA_DIR: "/new", NARRATIONLAYER_DATA_DIR: "/old" })).toBe("/new");
  expect(readEnv("DATA_DIR", { SPOKENLAYER_DATA_DIR: "", NARRATIONLAYER_DATA_DIR: "/old" })).toBe("");
  expect(readEnv("DATA_DIR", { SPOKENLAYER_DATA_DIR: "/new" })).toBe("/new");
  expect(readEnv("DATA_DIR", {})).toBeUndefined();
});

test("readEnv writes one deprecation note per process, only when an old name is read", () => {
  const script = `import { readEnv } from ${JSON.stringify(path.join(ROOT, "src/core/env.ts"))};
    console.log(JSON.stringify([readEnv("QWEN3_TIMEOUT_MS"), readEnv("PROFILES_FILE"), readEnv("QWEN3_TIMEOUT_MS")]));`;
  const home = scratch("note");
  try {
    const legacy = run(["--eval", script], childEnv(home, { NARRATIONLAYER_QWEN3_TIMEOUT_MS: "5", NARRATIONLAYER_PROFILES_FILE: "p.yaml" }));
    const current = run(["--eval", script], childEnv(home, { SPOKENLAYER_QWEN3_TIMEOUT_MS: "5", SPOKENLAYER_PROFILES_FILE: "p.yaml" }));
    expect(legacy.stdout).toBe(current.stdout);
    expect(JSON.parse(current.stdout)).toEqual(["5", "p.yaml", "5"]);
    expect(current.stderr).toBe("");
    const lines = legacy.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(NOTE);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("each home folder: the new name when present, else the old one in place, else the new name", () => {
  const home = scratch("homes");
  try {
    for (const kind of ["data", "config", "state"] as const) {
      const { current, legacy } = homeDirPair(kind, home);
      expect(path.basename(current)).toBe(kind === "data" ? ".spokenlayer" : "spokenlayer");
      expect(path.basename(legacy)).toBe(kind === "data" ? ".narrationlayer" : "narrationlayer");
      expect(resolveHomeDir(kind, home)).toBe(current);
      mkdirSync(legacy, { recursive: true });
      expect(resolveHomeDir(kind, home)).toBe(legacy);
      mkdirSync(current, { recursive: true });
      expect(resolveHomeDir(kind, home)).toBe(current);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("migrateHomeDirs copies and marks each old folder, never changes the original, and is idempotent", async () => {
  const home = scratch("migrate");
  try {
    const data = homeDirPair("data", home);
    const config = homeDirPair("config", home);
    const state = homeDirPair("state", home);
    mkdirSync(path.join(data.legacy, "jobs", "job-1"), { recursive: true });
    mkdirSync(path.join(data.legacy, "tts-cache"), { recursive: true });
    writeFileSync(path.join(data.legacy, "jobs", "job-1", "job.json"), '{"job_id":"job-1"}\n');
    writeFileSync(path.join(data.legacy, "tts-cache", "abc.wav"), Buffer.from([82, 73, 70, 70, 0, 1, 2]));
    symlinkSync("tts-cache/abc.wav", path.join(data.legacy, "latest.wav"));
    mkdirSync(config.legacy, { recursive: true });
    writeFileSync(path.join(config.legacy, "pronunciation.yaml"), "terms: []\n");
    const before = { data: tree(data.legacy), config: tree(config.legacy) };

    const dry = await migrateHomeDirs({ home, dryRun: true });
    expect(dry.map((r) => [r.kind, r.outcome])).toEqual([["data", "would-copy"], ["config", "would-copy"], ["state", "nothing-to-copy"]]);
    expect(existsSync(data.current) || existsSync(config.current) || existsSync(state.current)).toBe(false);

    const now = () => new Date("2026-12-01T00:00:00.000Z");
    const copied = await migrateHomeDirs({ home, now });
    expect(copied.map((r) => [r.kind, r.outcome])).toEqual([["data", "copied"], ["config", "copied"], ["state", "nothing-to-copy"]]);
    expect({ data: tree(data.legacy), config: tree(config.legacy) }).toEqual(before);
    for (const [pair, original] of [[data, before.data], [config, before.config]] as const) {
      const { [MIGRATION_MARKER]: marker, ...rest } = tree(pair.current);
      expect(rest).toEqual(original);
      expect(JSON.parse(Buffer.from(marker!, "base64").toString())).toMatchObject({ from: pair.legacy, to: pair.current, copied_at: "2026-12-01T00:00:00.000Z" });
    }
    expect(readdirSync(home, { recursive: true }).filter((name) => String(name).includes(".partial-"))).toEqual([]);
    expect(resolveHomeDir("data", home)).toBe(data.current);

    const again = await migrateHomeDirs({ home });
    expect(again.map((r) => r.outcome)).toEqual(["already-migrated", "already-migrated", "nothing-to-copy"]);

    mkdirSync(state.legacy, { recursive: true });
    mkdirSync(state.current, { recursive: true });
    writeFileSync(path.join(state.current, "own.log"), "kept\n");
    expect((await migrateHomeDirs({ home }))[2]!.outcome).toBe("target-exists");
    expect(tree(state.current)).toEqual({ "own.log": Buffer.from("kept\n").toString("base64") });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("migrateHomeDirs copies the real folder behind a symlinked old root; the original stays byte-identical", async () => {
  const home = scratch("migrate-link");
  try {
    // ~/.narrationlayer and ~/.config/narrationlayer are links to real folders elsewhere (say, another disk).
    const external = path.join(home, "external");
    mkdirSync(path.join(external, "data", "tts-cache"), { recursive: true });
    writeFileSync(path.join(external, "data", "tts-cache", "abc.wav"), Buffer.from([82, 73, 70, 70, 9]));
    symlinkSync("tts-cache/abc.wav", path.join(external, "data", "latest.wav"));
    mkdirSync(path.join(external, "config"), { recursive: true });
    writeFileSync(path.join(external, "config", "pronunciation.yaml"), "terms: []\n");
    const data = homeDirPair("data", home);
    const config = homeDirPair("config", home);
    mkdirSync(path.dirname(config.legacy), { recursive: true });
    symlinkSync(path.join(external, "data"), data.legacy);
    symlinkSync(path.join(external, "config"), config.legacy);
    const before = tree(external);

    const results = await migrateHomeDirs({ home });
    expect(results.map((r) => [r.kind, r.outcome])).toEqual([["data", "copied"], ["config", "copied"], ["state", "nothing-to-copy"]]);
    expect(tree(external)).toEqual(before); // no marker, nothing new, in either original
    expect(lstatSync(data.legacy).isSymbolicLink() && lstatSync(config.legacy).isSymbolicLink()).toBe(true);
    for (const [pair, sub] of [[data, "data"], [config, "config"]] as const) {
      expect(lstatSync(pair.current).isSymbolicLink()).toBe(false);
      expect(lstatSync(pair.current).isDirectory()).toBe(true);
      const { [MIGRATION_MARKER]: marker, ...rest } = tree(pair.current);
      expect(rest).toEqual(Object.fromEntries(Object.entries(before).filter(([rel]) => rel.startsWith(`${sub}/`)).map(([rel, v]) => [rel.slice(sub.length + 1), v])));
      expect(JSON.parse(Buffer.from(marker!, "base64").toString())).toMatchObject({ from: pair.legacy, resolved_from: realpathSync(path.join(external, sub)), to: pair.current });
    }
    expect(lstatSync(path.join(data.current, "latest.wav")).isSymbolicLink()).toBe(true); // inner links stay links

    // A dangling link at a new name is something the rename must not replace.
    const state = homeDirPair("state", home);
    mkdirSync(state.legacy, { recursive: true });
    symlinkSync(path.join(home, "nowhere"), state.current);
    expect((await migrateHomeDirs({ home }))[2]!.outcome).toBe("target-exists");
    expect(readlinkSync(state.current)).toBe(path.join(home, "nowhere"));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("migrateHomeDirs never writes its marker through a marker-named link in the source", async () => {
  const home = scratch("migrate-marker-link");
  try {
    const external = path.join(home, "external");
    mkdirSync(external, { recursive: true });
    writeFileSync(path.join(external, "keep.json"), "ORIGINAL");
    symlinkSync(path.join(external, "keep.json"), path.join(external, MIGRATION_MARKER));
    const data = homeDirPair("data", home);
    symlinkSync(external, data.legacy);
    const before = tree(external);

    expect((await migrateHomeDirs({ home }))[0]!.outcome).toBe("copied");
    expect(readFileSync(path.join(external, "keep.json"), "utf8")).toBe("ORIGINAL");
    expect(tree(external)).toEqual(before);
    const marker = path.join(data.current, MIGRATION_MARKER);
    expect(lstatSync(marker).isSymbolicLink()).toBe(false);
    expect(JSON.parse(readFileSync(marker, "utf8"))).toMatchObject({ from: data.legacy, to: data.current });
    expect(readFileSync(path.join(data.current, "keep.json"), "utf8")).toBe("ORIGINAL");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("CLI: an old-env-only run and a new-env-only run give the same create, render and status", () => {
  const home = scratch("cli-env");
  try {
    const job = JSON.parse(readFileSync(path.join(ROOT, "examples/sample-job.json"), "utf8"));
    const jobPath = path.join(home, "job.json");
    writeFileSync(jobPath, JSON.stringify({ ...job, job_id: "rename-proof" }));
    const outputs = (["NARRATIONLAYER_DATA_DIR", "SPOKENLAYER_DATA_DIR"] as const).map((name) => {
      const dataDir = path.join(home, name);
      const env = childEnv(home, { [name]: dataDir });
      const steps = [["create-job", jobPath, "--json"], ["render", "rename-proof", "--json"], ["status", "rename-proof"], ["doctor", "--json"]]
        .map((args) => run(["src/cli.ts", ...args], env));
      for (const step of steps) expect(step.code, step.stderr).toBe(0);
      expect(JSON.parse(steps[3]!.stdout).data_dir).toBe(dataDir);
      const stdout = steps.map((s) => s.stdout).join("\n").replaceAll(dataDir, "<DATA>")
        .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<TIME>");
      return { stdout, stderr: steps.map((s) => s.stderr) };
    });
    expect(outputs[0]!.stdout).toBe(outputs[1]!.stdout);
    expect(outputs[1]!.stderr).toEqual(["", "", "", ""]);
    for (const stderr of outputs[0]!.stderr) expect(stderr.trimEnd()).toMatch(NOTE);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

test("CLI: with no env, ~/.narrationlayer is used in place until migrate-data copies it to ~/.spokenlayer", () => {
  const home = scratch("cli-home");
  try {
    const doctor = () => JSON.parse(run(["src/cli.ts", "doctor", "--json"], childEnv(home)).stdout);
    expect(doctor()).toMatchObject({ service: "SpokenLayer", formerly: "NarrationLayer", data_dir: path.join(home, ".spokenlayer") });
    mkdirSync(path.join(home, ".narrationlayer", "jobs"), { recursive: true });
    expect(doctor().data_dir).toBe(path.join(home, ".narrationlayer"));
    const migrated = run(["src/cli.ts", "migrate-data", "--json"], childEnv(home));
    expect(migrated.code, migrated.stderr).toBe(0);
    expect(JSON.parse(migrated.stdout).results.map((r: { outcome: string }) => r.outcome)).toEqual(["copied", "nothing-to-copy", "nothing-to-copy"]);
    expect(existsSync(path.join(home, ".narrationlayer", "jobs"))).toBe(true);
    expect(doctor().data_dir).toBe(path.join(home, ".spokenlayer"));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

test("package: each spokenlayer bin has its narrationlayer alias on the same file, and both script names run", () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  expect(pkg.name).toBe("spokenlayer");
  for (const suffix of ["", "-mcp", "-local-tts"]) {
    expect(pkg.bin[`spokenlayer${suffix}`]).toBeTruthy();
    expect(pkg.bin[`narrationlayer${suffix}`]).toBe(pkg.bin[`spokenlayer${suffix}`]);
  }
  const home = scratch("scripts");
  try {
    for (const script of ["spokenlayer", "narrationlayer"]) {
      const out = run(["run", script, "doctor"], childEnv(home, { SPOKENLAYER_DATA_DIR: path.join(home, "data") }));
      expect(out.code, out.stderr).toBe(0);
      expect(out.stdout).toContain("SpokenLayer v1 (formerly NarrationLayer)");
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

async function mcpSession(dataDir: string, requests: object[]): Promise<{ id: number; result?: any; error?: any }[]> {
  const proc = Bun.spawn([BUN, "src/mcp-server.ts"], { cwd: ROOT, env: childEnv(path.dirname(dataDir), { SPOKENLAYER_DATA_DIR: dataDir }), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), 8_000);
  try {
    for (const request of requests) proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...request })}\n`);
    proc.stdin.end();
    return (await new Response(proc.stdout).text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } finally {
    clearTimeout(timer);
    proc.kill();
    await proc.exited;
  }
}

test("MCP over stdio: spokenlayer-mcp lists and answers the new tool names and every NarrationLayer alias", async () => {
  const home = scratch("mcp");
  const dataDir = path.join(home, "data");
  const job = (job_id: string) => ({ job_id, voice_profile: "neutral-reader", renderer: "fake", segments: [{ id: "s1", title: "T", script: "Both names work." }] });
  try {
    const first = await mcpSession(dataDir, [
      { id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "rename-test", version: "0" } } },
      { id: 2, method: "tools/list" },
      { id: 3, method: "tools/call", params: { name: "spokenlayer_create_job", arguments: { job: job("via-new") } } },
      { id: 4, method: "tools/call", params: { name: "create_narration_job", arguments: { job: job("via-old") } } },
    ]);
    const byId = (replies: typeof first, id: number) => replies.find((r) => r.id === id)!;
    expect(byId(first, 1).result.serverInfo.name).toBe("spokenlayer-mcp");
    const names: string[] = byId(first, 2).result.tools.map((t: { name: string }) => t.name);
    for (const name of ["spokenlayer_create_job", "spokenlayer_render_job", "spokenlayer_get_status", "spokenlayer_get_result", "spokenlayer_list_jobs",
      "create_narration_job", "render_narration_job", "get_narration_status", "get_narration_result", "list_narration_jobs"]) expect(names).toContain(name);
    for (const id of [3, 4]) expect(byId(first, id).error).toBeUndefined();

    const second = await mcpSession(dataDir, [
      { id: 5, method: "tools/call", params: { name: "spokenlayer_list_jobs", arguments: {} } },
      { id: 6, method: "tools/call", params: { name: "list_narration_jobs", arguments: {} } },
      { id: 7, method: "tools/call", params: { name: "spokenlayer_render_job", arguments: { job_id: "via-old" } } },
      { id: 8, method: "tools/call", params: { name: "render_narration_job", arguments: { job_id: "via-new" } } },
    ]);
    const text = (id: number) => JSON.parse(byId(second, id).result.content[0].text);
    expect(text(5).jobs.sort()).toEqual(["via-new", "via-old"]);
    expect(text(6)).toEqual(text(5));
    expect(text(7).status.status).toBe("done");
    expect(text(8).status.status).toBe("done");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 20_000);

test("runner: an old-env-only run fails the same way as a new-env-only run, after one deprecation note", async () => {
  const results = [];
  for (const legacyEnv of [false, true]) {
    const f = await fixture();
    try {
      await wrappers(f.root); await compatProfile(f); f.failAt(1, "http");
      results.push({ ...(await runner(f, [...runnerArgs(f, "First. Second.", "compat-voice"), "--timeout-ms", "2000"], true, legacyEnv)), requests: f.requests.length });
    } finally { await f.close(); }
  }
  const [current, legacy] = results;
  expect(current!.code).toBe(1);
  expect(legacy!.code).toBe(1);
  expect(legacy!.requests).toBe(current!.requests);
  expect(current!.stderr).toBe("local-tts-runner: daemon /synthesize failed (500): synthetic failure\n");
  const [note, ...rest] = legacy!.stderr.split("\n");
  expect(note).toMatch(NOTE);
  expect(rest.join("\n")).toBe(current!.stderr);
}, 30_000);
