// SpokenLayer environment names (formerly NarrationLayer). Every reader asks for a name without its prefix:
// SPOKENLAYER_<NAME> wins whenever it is set, even to "", and NARRATIONLAYER_<NAME> is the deprecated fallback.
// The first fallback read in a process writes one deprecation note to stderr; the old names keep working.
export const ENV_PREFIX = "SPOKENLAYER_";
export const LEGACY_ENV_PREFIX = "NARRATIONLAYER_";

type Env = Record<string, string | undefined>;

let legacyNoted = false;

export function readEnv(name: string, env: Env = process.env): string | undefined {
  const current = env[ENV_PREFIX + name];
  if (current !== undefined) {
    return current;
  }
  const legacy = env[LEGACY_ENV_PREFIX + name];
  if (legacy !== undefined && !legacyNoted) {
    legacyNoted = true;
    process.stderr.write(
      `[spokenlayer] ${LEGACY_ENV_PREFIX}${name} is a deprecated name; use ${ENV_PREFIX}${name}. ` +
        `${LEGACY_ENV_PREFIX}* names keep working (NarrationLayer is now SpokenLayer).\n`,
    );
  }
  return legacy;
}
