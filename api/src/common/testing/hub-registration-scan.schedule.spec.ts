/**
 * ROK-2436 — mutation probes for the cron / boot-hook half of the
 * plugin-scope guard: each fixture below must go red, so the real-tree guard
 * in `plugins/plugin-host/plugin-scope-schedule.guard.spec.ts` cannot pass
 * vacuously.
 */
import type { ScanSource } from './hub-registration-scan';
import { scheduleScopeViolations } from './hub-registration-scan.schedule';

const FILE = 'plugins/valheim/x.cron.ts';
const CHECK = `    if (!this.registry.isActive(VALHEIM_PLUGIN_ID)) return;`;
const WORK = `    await this.repo.write();`;
const UNGATED = `has no active check (getActiveSlugsSync / isActive) or // plugin-scope: cleanup marker and is not allowlisted`;

function cron(
  body: string,
  decorator = `@Cron('0 */5 * * * *', { name: 'X' })`,
) {
  return [
    {
      file: FILE,
      text: `export class XCron {\n  ${decorator}\n  async tick(): Promise<void> {\n${body}\n  }\n}\n`,
    },
  ] satisfies ScanSource[];
}

function boot(body: string, hook = 'onModuleInit', file = FILE): ScanSource[] {
  return [
    {
      file,
      text: `// a class comment\nexport class XService {\n  async ${hook}(): Promise<void> {\n${body}\n  }\n\n  private async work(): Promise<void> {\n${CHECK}\n  }\n}\n`,
    },
  ];
}

describe('ROK-2436 — scheduled methods (each must go red)', () => {
  it('fails an ungated @Cron, @Interval and @Timeout', () => {
    for (const d of [`@Cron('* * * * *')`, `@Interval(1000)`, `@Timeout(5)`]) {
      expect(scheduleScopeViolations(cron(WORK, d), {})).toEqual([
        `${FILE}#tick ${UNGATED}`,
      ]);
    }
  });

  it('passes an inline check, a one-level delegated check and the cleanup marker', () => {
    expect(scheduleScopeViolations(cron(CHECK), {})).toEqual([]);
    expect(scheduleScopeViolations(boot('    await this.work();'), {})).toEqual(
      [],
    );
    expect(
      scheduleScopeViolations(cron('    // plugin-scope: cleanup'), {}),
    ).toEqual([]);
  });

  it('does not count a commented-out check', () => {
    expect(scheduleScopeViolations(cron(`    // ${CHECK.trim()}`), {})).toEqual(
      [`${FILE}#tick ${UNGATED}`],
    );
  });
});

describe('ROK-2436 — boot hooks (each must go red)', () => {
  it('fails an ungated onModuleInit and onApplicationBootstrap, keyed by class', () => {
    expect(scheduleScopeViolations(boot(WORK), {})).toEqual([
      `${FILE}#XService.onModuleInit ${UNGATED}`,
    ]);
    expect(
      scheduleScopeViolations(boot(WORK, 'onApplicationBootstrap'), {}),
    ).toEqual([`${FILE}#XService.onApplicationBootstrap ${UNGATED}`]);
  });

  it('ignores core/ and plugin-host/ folders and non-plugin code', () => {
    for (const file of [
      'plugins/core/x.ts',
      'plugins/plugin-host/x.ts',
      'events/x.ts',
    ]) {
      expect(
        scheduleScopeViolations(boot(WORK, 'onModuleInit', file), {}),
      ).toEqual([]);
    }
  });
});

describe('ROK-2436 — allowlist entries need an owner plugin and a reason', () => {
  const key = `${FILE}#XService.onModuleInit`;

  it('accepts a declared exception with plugin id and tagged reason', () => {
    const allow = {
      [key]: { plugin: 'valheim', reason: 'seed-data: safe while off' },
    };
    expect(scheduleScopeViolations(boot(WORK), allow)).toEqual([]);
  });

  it('rejects an empty or untagged reason and an empty plugin id', () => {
    const bad = (plugin: string, reason: string) =>
      scheduleScopeViolations(boot(WORK), { [key]: { plugin, reason } });
    expect(bad('valheim', '')).toEqual([
      `${key}: allowlist reason "" is not "<tag>: <why>" with a tag from the fixed set`,
    ]);
    expect(bad('valheim', 'gap:')).toHaveLength(1);
    expect(bad('valheim', 'because')).toHaveLength(1);
    expect(bad('', 'registration: wires a registry')).toEqual([
      `${key}: allowlist entry has no owner plugin id`,
    ]);
  });

  it('rejects a stale entry: no such site, or a site already gated', () => {
    const entry = { plugin: 'valheim', reason: 'gap: writes while off' };
    expect(
      scheduleScopeViolations(boot(WORK), {
        [key]: entry,
        [`${FILE}#gone`]: entry,
      }),
    ).toEqual([
      `${FILE}#gone: allowlisted but no such scoped cron or boot hook`,
    ]);
    expect(
      scheduleScopeViolations(cron(CHECK), { [`${FILE}#tick`]: entry }),
    ).toEqual([`${FILE}#tick: allowlisted but already checked — drop it`]);
  });
});
