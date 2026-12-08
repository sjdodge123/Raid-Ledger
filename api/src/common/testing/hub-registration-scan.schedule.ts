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
 * lifecycle listeners — no IO of its own. `seed-data` / `data-migration`:
 * operator-ruled boot work that is safe while the plugin is off (ROK-2436).
 */
export const SCHEDULE_REASON =
  /^(registration|seed-data|data-migration|cleanup|core-auth|service-checks-active|gap): \S.*$/;
const PLUGIN_ID = /^[a-z][a-z0-9-]*$/;
const SCHEDULED = /^\s*@(Cron|Interval|Timeout)\(/gm;
const BOOT_HOOK =
  /^[ \t]*(?:(?:public|async)\s+)*(onModuleInit|onApplicationBootstrap)\s*\(/gm;

/** The last `class X` declared before `at`, or `?`. */
function classAt(text: string, at: number): string {
  const head = text.slice(0, at);
  const names = [
    ...head.matchAll(/^(?:export\s+)?(?:abstract\s+)?class (\w+)/gm),
  ];
  return names[names.length - 1]?.[1] ?? '?';
}

/** Every scheduled method and boot hook in one raw source. */
function sitesIn(src: ScanSource): HandlerSite[] {
  const scheduled = [...src.text.matchAll(SCHEDULED)].map((m) => {
    const { name, body } = decoratedMember(src.text, m.index ?? 0);
    return { key: `${src.file}#${name}`, body, classText: src.text };
  });
  const hooks = [...src.text.matchAll(BOOT_HOOK)].map((m) => {
    const at = m.index ?? 0;
    const hook = `${classAt(src.text, at)}.${m[1] ?? ''}`;
    const body = bodyAfter(src.text, at + m[0].length - 1);
    return { key: `${src.file}#${hook}`, body, classText: src.text };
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
  if (!PLUGIN_ID.test(entry.plugin))
    problems.push(`${key}: allowlist entry has no owner plugin id`);
  if (!SCHEDULE_REASON.test(entry.reason))
    problems.push(
      `${key}: allowlist reason "${entry.reason}" is not "<tag>: <why>" with a tag from the fixed set`,
    );
  return problems;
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
  return [...ungated, ...stale];
}
