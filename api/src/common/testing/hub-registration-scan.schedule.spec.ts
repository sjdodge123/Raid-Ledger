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

describe('ROK-2436 — one-level callee lookup stays in the containing class', () => {
  it("does not let another class's same-named gated helper satisfy the check", () => {
    // XService.work() is gated (boot fixture); YService.work() is not. Each
    // hook / cron must be judged against its OWN class's helper.
    const second = `\nexport class YService {\n  async onModuleInit(): Promise<void> {\n    await this.work();\n  }\n\n  @Cron('* * * * *')\n  async tick(): Promise<void> {\n    await this.work();\n  }\n\n  private async work(): Promise<void> {\n${WORK}\n  }\n}\n`;
    const text = `${boot('    await this.work();')[0]?.text ?? ''}${second}`;
    expect(scheduleScopeViolations([{ file: FILE, text }], {})).toEqual([
      `${FILE}#tick ${UNGATED}`,
      `${FILE}#YService.onModuleInit ${UNGATED}`,
    ]);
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

  it('finds public async / protected / override / arrow-property hooks', () => {
    for (const head of [
      'public async onModuleInit(): Promise<void> {',
      'protected async onModuleInit(): Promise<void> {',
      'override async onModuleInit(): Promise<void> {',
      'onModuleInit = async (): Promise<void> => {',
    ]) {
      const text = `export class XService {\n  ${head}\n${WORK}\n  };\n}\n`;
      expect(scheduleScopeViolations([{ file: FILE, text }], {})).toEqual([
        `${FILE}#XService.onModuleInit ${UNGATED}`,
      ]);
    }
  });

  it('keys a hook in a second class of the same file by that class', () => {
    const text = `${boot(CHECK)[0]?.text ?? ''}\nexport class YService {\n  onApplicationBootstrap(): void {\n${WORK}\n  }\n  async onModuleInit(): Promise<void> {\n${WORK}\n  }\n}\n`;
    expect(scheduleScopeViolations([{ file: FILE, text }], {})).toEqual([
      `${FILE}#YService.onApplicationBootstrap ${UNGATED}`,
      `${FILE}#YService.onModuleInit ${UNGATED}`,
    ]);
  });

  it('fails scheduling shapes it cannot scan: aliased / namespaced decorator, dynamic jobs', () => {
    for (const code of [
      `import { Cron as Every } from '@nestjs/schedule';`,
      `  @schedule.Cron('* * * * *')`,
      `this.schedulerRegistry.addInterval('x', setInterval(f, 5));`,
      `const job = new CronJob('* * * * *', f);`,
    ]) {
      const v = scheduleScopeViolations([{ file: FILE, text: code }], {});
      expect(v).toHaveLength(1);
      expect(v[0]).toContain('schedules work this guard cannot scan');
    }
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
      [key]: {
        plugin: 'valheim',
        reason: 'seed-data (ruled INV-1, 2026-12-08): safe while off',
      },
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

describe('ROK-2436 — allowlist tags and owner plugin', () => {
  const key = `${FILE}#XService.onModuleInit`;

  it('accepts host-bookkeeping; rejects seed-data / data-migration without a ruling', () => {
    const bad = (reason: string) =>
      scheduleScopeViolations(boot(WORK), {
        [key]: { plugin: 'valheim', reason },
      });
    expect(bad('host-bookkeeping: ensureInstalled writes its row')).toEqual([]);
    expect(bad('seed-data: safe while off')).toHaveLength(1);
    expect(bad('data-migration: one-time')).toHaveLength(1);
    expect(bad('data-migration (ruled INV-9): one-time')).toEqual([]);
  });

  it('rejects an owner plugin that does not own the folder; maps wow-common → blizzard', () => {
    const reason = 'gap: writes while off';
    expect(
      scheduleScopeViolations(boot(WORK), {
        [key]: { plugin: 'bg3', reason },
      }),
    ).toEqual([
      `${key}: allowlist plugin "bg3" does not own this folder (expected "valheim")`,
    ]);
    const wow = 'plugins/wow-common/x.ts';
    const allow = (plugin: string) => ({
      [`${wow}#XService.onModuleInit`]: { plugin, reason },
    });
    const src = boot(WORK, 'onModuleInit', wow);
    expect(scheduleScopeViolations(src, allow('blizzard'))).toEqual([]);
    expect(scheduleScopeViolations(src, allow('wow-common'))).toHaveLength(1);
  });
});
