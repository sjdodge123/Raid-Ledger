/**
 * ROK-2436 — plugin-scope guard, scheduled-work and boot-hook half. In a
 * scoped plugin folder (`scopedFolder`) every `@Cron` / `@Interval` /
 * `@Timeout` method and every `onModuleInit` / `onApplicationBootstrap` must
 * be gated on its plugin being active the same way the handler half accepts:
 * an active check (`getActiveSlugsSync(` / `isActive(`) in its own body or in
 * a same-class method it calls directly (one level), or the
 * `// plugin-scope: cleanup` marker. Anything else must sit in the guard's
 * allowlist with its owner plugin id AND a tagged reason
 * (`<tag>: <why>`, tag from {@link SCHEDULE_REASON}); `gap:` marks a real gap.
 *
 * Takes RAW sources (the marker is a comment); `isScopeChecked` strips
 * comments before testing for the active check.
 *
 * Known limits (TECH-DEBT-BACKLOG 2026-12-08): the active check may sit
 * anywhere in the body or one callee (not necessarily before the work, nor on
 * every branch), any `isActive(` call counts whatever its receiver or slug,
 * and plugin-owned code outside `api/src/plugins/<x>/` is not scanned.
 */
import type { ScanSource } from './hub-registration-scan';
import {
  bodyAfter,
  CLEANUP_MARKER,
  decoratedMember,
  isScopeChecked,
  type HandlerSite,
} from './hub-registration-scan.handlers';
import { scopedFolder } from './hub-registration-scan.scope';

/** `<file>#<method>` or `<file>#<Class>.<hook>` → owner plugin + tagged reason. */
export type ScheduleAllowlist = Readonly<
  Record<string, { readonly plugin: string; readonly reason: string }>
>;

/**
 * `registration`: only registers into an owner-aware registry or wires
 * lifecycle listeners — no IO of its own. `host-bookkeeping`: writes this
 * plugin's own install row through the plugin host (`ensureInstalled`: a
 * SELECT on `plugins`, an INSERT when missing) — the row the active check
 * reads, so it cannot be gated on itself; no plugin behaviour runs.
 * `seed-data` / `data-migration`: operator-ruled boot work that is safe while
 * the plugin is off — the tag must name its ruling: `seed-data (ruled …): …`.
 */
export const SCHEDULE_REASON =
  /^(?:(?:registration|host-bookkeeping|cleanup|core-auth|service-checks-active|gap)|(?:seed-data|data-migration) \(ruled [^)]+\)): \S.*$/;
const PLUGIN_ID = /^[a-z][a-z0-9-]*$/;
/** Plugin folders whose plugin id differs from the folder name. */
const FOLDER_PLUGIN: Readonly<Record<string, string>> = {
  'wow-common': 'blizzard',
};
const SCHEDULED = /^\s*@(Cron|Interval|Timeout)\(/gm;
const BOOT_HOOK =
  /^[ \t]*(?:(?:public|protected|override|async)\s+)*(onModuleInit|onApplicationBootstrap)\s*(?:=\s*(?:async\s*)?)?\(/gm;
/** Scheduling shapes this scanner cannot see: aliased / namespaced decorators, dynamic jobs. */
const UNSCANNED =
  /\bimport\s*\{[^}]*\b(?:Cron|Interval|Timeout)\s+as\s+\w+|@\w+\.(?:Cron|Interval|Timeout)\(|\b(?:addCronJob|addInterval|addTimeout)\s*\(|\bnew\s+CronJob\s*\(/g;

/** The plugin id that owns scoped file `file`, or undefined when unscoped. */
function ownerOf(file: string): string | undefined {
  const folder = scopedFolder(file);
  return folder === undefined ? undefined : (FOLDER_PLUGIN[folder] ?? folder);
}

const CLASS_DECL =
  /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class (\w+)/gm;

/**
 * The class containing offset `at`: its name (the last `class X` declared
 * before `at`, or `?`) and its text — from that declaration up to the next
 * class declaration (or file end). One-level callee lookups must stay inside
 * it, so another class's same-named gated helper never gates this site. A
 * same-file subclass calling an inherited helper therefore fails the guard
 * (the safe direction): declare it or move the gate into the subclass.
 */
function classAt(text: string, at: number): { name: string; text: string } {
  const decls = [...text.matchAll(CLASS_DECL)];
  const next = decls.findIndex((d) => (d.index ?? 0) > at);
  const own = next < 0 ? decls[decls.length - 1] : decls[next - 1];
  const end = next < 0 ? text.length : (decls[next]?.index ?? text.length);
  return {
    name: own?.[1] ?? '?',
    text: text.slice(own?.index ?? 0, end),
  };
}

/** Every scheduled method and boot hook in one raw source. */
function sitesIn(src: ScanSource): HandlerSite[] {
  const scheduled = [...src.text.matchAll(SCHEDULED)].map((m) => {
    const at = m.index ?? 0;
    const { name, body } = decoratedMember(src.text, at);
    const classText = classAt(src.text, at).text;
    return { key: `${src.file}#${name}`, body, classText };
  });
  const hooks = [...src.text.matchAll(BOOT_HOOK)].map((m) => {
    const at = m.index ?? 0;
    const cls = classAt(src.text, at);
    const hook = `${cls.name}.${m[1] ?? ''}`;
    const body = bodyAfter(src.text, at + m[0].length - 1);
    return { key: `${src.file}#${hook}`, body, classText: cls.text };
  });
  return [...scheduled, ...hooks];
}

/** Every `@Cron` / `@Interval` / `@Timeout` method and boot hook in scoped plugin folders. */
export function scopedScheduledSites(
  rawSources: readonly ScanSource[],
): HandlerSite[] {
  return rawSources
    .filter((s) => scopedFolder(s.file) !== undefined)
    .flatMap(sitesIn);
}

/** Problems with one allowlist entry (missing site, already gated, bad plugin/reason). */
function entryProblems(
  key: string,
  entry: ScheduleAllowlist[string],
  sites: readonly HandlerSite[],
): string[] {
  const site = sites.find((s) => s.key === key);
  if (site === undefined)
    return [`${key}: allowlisted but no such scoped cron or boot hook`];
  if (isScopeChecked(site))
    return [`${key}: allowlisted but already checked — drop it`];
  const problems: string[] = [];
  const owner = ownerOf(key.split('#')[0] ?? '');
  if (!PLUGIN_ID.test(entry.plugin))
    problems.push(`${key}: allowlist entry has no owner plugin id`);
  else if (entry.plugin !== owner)
    problems.push(
      `${key}: allowlist plugin "${entry.plugin}" does not own this folder (expected "${owner ?? '?'}")`,
    );
  if (!SCHEDULE_REASON.test(entry.reason))
    problems.push(
      `${key}: allowlist reason "${entry.reason}" is not "<tag>: <why>" with a tag from the fixed set`,
    );
  return problems;
}

/** Scoped files that schedule work in a shape `sitesIn` cannot scan. */
function unscannedShapes(rawSources: readonly ScanSource[]): string[] {
  return rawSources
    .filter((s) => scopedFolder(s.file) !== undefined)
    .flatMap((s) =>
      [...s.text.matchAll(UNSCANNED)].map(
        (m) =>
          `${s.file}: "${m[0]}" schedules work this guard cannot scan — use a plain @Cron/@Interval/@Timeout with an active check`,
      ),
    );
}

/** Every ungated, un-allowlisted scoped cron / boot hook, plus allowlist problems. */
export function scheduleScopeViolations(
  rawSources: readonly ScanSource[],
  allow: ScheduleAllowlist,
): string[] {
  const sites = scopedScheduledSites(rawSources);
  const ungated = sites
    .filter((s) => !isScopeChecked(s) && allow[s.key] === undefined)
    .map(
      (s) =>
        `${s.key} has no active check (getActiveSlugsSync / isActive) or ${CLEANUP_MARKER} marker and is not allowlisted`,
    );
  const stale = Object.entries(allow).flatMap(([key, entry]) =>
    entryProblems(key, entry, sites),
  );
  return [...ungated, ...unscannedShapes(rawSources), ...stale];
}
