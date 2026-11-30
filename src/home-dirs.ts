// SpokenLayer's home folders (formerly NarrationLayer's). The new folder is used when it exists; when it is absent and
// the old one exists, the old one is used in place, so the rename never moves data or re-renders a cached take.
// `migrateHomeDirs` copies an old folder to its new name and marks the copy. Nothing here deletes or moves a folder.
import { existsSync, lstatSync } from "node:fs";
import { cp, lstat, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type HomeDirKind = "data" | "config" | "state";

const HOME_DIRS: Record<HomeDirKind, { current: string; legacy: string }> = {
  data: { current: ".spokenlayer", legacy: ".narrationlayer" },
  config: { current: ".config/spokenlayer", legacy: ".config/narrationlayer" },
  state: { current: ".local/state/spokenlayer", legacy: ".local/state/narrationlayer" },
};

export const MIGRATION_MARKER = ".migrated-from-narrationlayer.json";

export function homeDirPair(kind: HomeDirKind, home = os.homedir()): { current: string; legacy: string } {
  const dirs = HOME_DIRS[kind];
  return { current: path.join(home, dirs.current), legacy: path.join(home, dirs.legacy) };
}

export function resolveHomeDir(kind: HomeDirKind, home = os.homedir()): string {
  const { current, legacy } = homeDirPair(kind, home);
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

export type MigrationOutcome = "copied" | "would-copy" | "already-migrated" | "target-exists" | "nothing-to-copy";

export interface MigrationResult {
  kind: HomeDirKind;
  from: string;
  to: string;
  outcome: MigrationOutcome;
}

/** Copy each old folder to its new name, then write a marker. The old folder is left exactly where it is. */
export async function migrateHomeDirs(options: { home?: string; dryRun?: boolean; now?: () => Date } = {}): Promise<MigrationResult[]> {
  const home = options.home ?? os.homedir();
  const now = options.now ?? (() => new Date());
  const results: MigrationResult[] = [];
  for (const kind of Object.keys(HOME_DIRS) as HomeDirKind[]) {
    const { current: to, legacy: from } = homeDirPair(kind, home);
    let outcome: MigrationOutcome;
    // lstat, not exists: a dangling link at the new name is still something the rename must not replace.
    if (lstatSync(to, { throwIfNoEntry: false })) {
      outcome = existsSync(path.join(to, MIGRATION_MARKER)) ? "already-migrated" : "target-exists";
    } else if (!existsSync(from)) {
      outcome = "nothing-to-copy";
    } else if (options.dryRun) {
      outcome = "would-copy";
    } else {
      // An old root may itself be a link (say, to another disk). Copy the real folder behind it, so the new folder is
      // an independent directory; links inside it are copied as links. Copying the root link would make the new name
      // a second link to the original, and the marker below would land in the original.
      const source = await realpath(from);
      if (!(await stat(source)).isDirectory()) throw new Error(`migrate-data: ${from} is not a folder; nothing was copied`);
      // Copy beside the target and rename at the end, so an interrupted copy never becomes the folder in use.
      const partial = `${to}.partial-${process.pid}`;
      await rm(partial, { recursive: true, force: true });
      await cp(source, partial, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true });
      if (!(await lstat(partial)).isDirectory()) throw new Error(`migrate-data: the copy of ${from} is not a real folder; no marker written`);
      const marker = { from, ...(source === from ? {} : { resolved_from: source }), to, copied_at: now().toISOString(),
        note: "Copied by `spokenlayer migrate-data`; the original folder was not changed." };
      // The source may hold an entry with the marker's name, even a link to an original file: remove it from the copy
      // without following it, then create the marker exclusively, so no link can redirect the write.
      const markerPath = path.join(partial, MIGRATION_MARKER);
      await unlink(markerPath).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
      await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { flag: "wx" });
      await rename(partial, to);
      outcome = "copied";
    }
    results.push({ kind, from, to, outcome });
  }
  return results;
}
