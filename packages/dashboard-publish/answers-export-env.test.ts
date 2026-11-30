// SpokenLayer (formerly NarrationLayer): the publish runtime comes from SPOKENLAYER_PUBLISH_RUNTIME, then the older
// NARRATIONLAYER_PUBLISH_RUNTIME. Without either (and without --runtime) the export refuses RUNTIME_MISSING.
import {test, expect} from 'bun:test';
// @ts-ignore standalone publisher command
import {main} from './answers-export.mjs';

const NAMES = ['SPOKENLAYER_PUBLISH_RUNTIME', 'NARRATIONLAYER_PUBLISH_RUNTIME'] as const;

async function withRuntimeEnv(env: Partial<Record<(typeof NAMES)[number], string>>) {
  const saved = Object.fromEntries(NAMES.map(name => [name, process.env[name]]));
  for (const name of NAMES) delete process.env[name];
  Object.assign(process.env, env);
  try {
    // No --dashboard: a runtime found in the env gets past RUNTIME_MISSING to the argument check.
    return await main(['export', '--out', 'unused.md']).then(() => 'ok', (error: Error) => error.message);
  } finally {
    for (const name of NAMES) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
  }
}

test('the publish runtime env: SpokenLayer name, NarrationLayer fallback, refusal without either', async () => {
  const argumentError = 'Unique dashboard ids, output and local runtime are required.';
  expect(await withRuntimeEnv({SPOKENLAYER_PUBLISH_RUNTIME: '/synthetic/runtime.mjs'})).toBe(argumentError);
  expect(await withRuntimeEnv({NARRATIONLAYER_PUBLISH_RUNTIME: '/synthetic/runtime.mjs'})).toBe(argumentError);
  expect(await withRuntimeEnv({})).toContain('RUNTIME_MISSING');
});
