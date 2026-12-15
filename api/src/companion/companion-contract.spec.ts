/**
 * ROK-1954 — Companion envelope v1 + `bg3-save` v1 conformance and drift
 * guard. Raid Ledger owns the Companion wire format
 * (`packages/contract/companion/`):
 * - C1/C2 every golden `fixtures/*.json` parses with its schema;
 * - C3 every `fixtures/invalid/*.json` is rejected — never thrown — with the
 *   issue path + code listed in `fixtures/invalid/EXPECTED.json`;
 * - C4 each anonymised raw `saveinfo/<case>.saveinfo.json` normalises to the
 *   golden `<case>.json` payload;
 * - C5 the fixtures and docs stay anonymised; C6 the placeholder WebP matches
 *   the golden thumbnail ref and is a flat single-colour image;
 * - C7 each committed `schema.json` equals a fresh generation (fix drift with
 *   `npm run build -w packages/contract && node
 *   packages/contract/scripts/gen-companion-schemas.mjs`); C8 the bg3 schema
 *   keeps `additionalProperties: false` on every object.
 * ROK-1955 adds `device-link` v1 (the HTTP link/poll bodies, not an
 * envelope message): D1 every valid fixture parses with the message schema
 * its filename prefix names, D2 every invalid fixture is rejected at its
 * pinned path + code, D3 one `$defs` entry per wire message; its drift guard
 * sits in C7.
 * ROK-1964 adds `wow-ledgerlink` v1 (wraps an unchanged LedgerLink v1 export
 * string): W1 its golden fixtures parse and each wraps its LedgerLink fixture
 * verbatim, its invalid set joins C3 and its schema.json joins C7.
 * ROK-2099 adds `wow-addon-errors` v1 (scrubbed BugGrabber records): E1
 * its golden fixtures parse and resolve through the registry, its invalid
 * set joins C3, its schema.json joins C7 (the full guard is
 * `packages/contract/src/__tests__/companion-wow-addon-errors-contract.spec.ts`).
 * Lives in the api (like `valheim-link-contract.spec.ts`) because the
 * contract workspace has no Node types for reading fixture files.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import {
  Bg3SaveInfoRawSchema,
  Bg3SaveMessageSchema,
  COMPANION_DEVICE_LINK_MESSAGES,
  CompanionEnvelopeSchema,
  buildCompanionDeviceLinkJsonSchema,
  lookupCompanionContract,
  normaliseBg3SaveInfo,
  serializeBg3SaveJsonSchema,
  serializeCompanionDeviceLinkJsonSchema,
  serializeCompanionEnvelopeJsonSchema,
  serializeWowLedgerlinkJsonSchema,
  WowLedgerlinkMessageSchema,
  WowAddonErrorsMessageSchema,
  serializeWowAddonErrorsJsonSchema,
  serializeLedgerlinkInboxJsonSchema,
  type Bg3SaveMessage,
} from '@raid-ledger/contract';

const ROOT = join(__dirname, '../../../packages/contract/companion');
const ENV_V1 = join(ROOT, 'envelope', 'v1');
const BG3_V1 = join(ROOT, 'bg3-save', 'v1');
const LINK_V1 = join(ROOT, 'device-link', 'v1');
const WOW_V1 = join(ROOT, 'wow-ledgerlink', 'v1');
const WOW_FIX = join(WOW_V1, 'fixtures');
const AERR_V1 = join(ROOT, 'wow-addon-errors', 'v1');
const AERR_FIX = join(AERR_V1, 'fixtures');
const INBOX_V1 = join(ROOT, 'ledgerlink-inbox', 'v1');
const LEDGERLINK_FIX = join(ROOT, '..', 'ledgerlink', 'v1', 'fixtures');
const LINK_FIX = join(LINK_V1, 'fixtures');
const ENV_FIX = join(ENV_V1, 'fixtures');
const BG3_FIX = join(BG3_V1, 'fixtures');
const SAVEINFO = join(BG3_FIX, 'saveinfo');
const RAW_SUFFIX = '.saveinfo.json';

const read = (dir: string, file: string): string =>
  readFileSync(join(dir, file), 'utf8');
const readJson = (dir: string, file: string): unknown =>
  JSON.parse(read(dir, file));
const namesIn = (dir: string): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== 'EXPECTED.json')
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
const rawNames = (): string[] =>
  readdirSync(SAVEINFO)
    .filter((f) => f.endsWith(RAW_SUFFIX))
    .map((f) => f.slice(0, -RAW_SUFFIX.length))
    .sort();
/** The device-link message schema whose prefix starts `name`; fails loudly when none does. */
function deviceLinkSchemaFor(name: string): z.ZodType {
  const hit = Object.entries(COMPANION_DEVICE_LINK_MESSAGES).find(([prefix]) =>
    name.startsWith(prefix),
  );
  if (hit === undefined) throw new Error(`fixture ${name} has no known prefix`);
  return hit[1];
}
const bg3Fixture = (name: string): Bg3SaveMessage =>
  Bg3SaveMessageSchema.parse(readJson(BG3_FIX, `${name}.json`));

/** Every file under `dir`, recursively, as a path relative to `dir`. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

/** Own property `key` of a JSON object node; fails loudly when absent. */
function prop(node: unknown, key: string): unknown {
  if (typeof node !== 'object' || node === null || !(key in node)) {
    throw new Error(`schema node has no "${key}"`);
  }
  const entry = Object.entries(node).find(([k]) => k === key);
  return entry?.[1];
}

/** `additionalProperties` of an object node, or `'<absent>'` (an open object). */
function additionalPropertiesOf(node: unknown): unknown {
  if (typeof node !== 'object' || node === null) return '<not an object>';
  return 'additionalProperties' in node
    ? node.additionalProperties
    : '<absent>';
}

/** The `{type:'object'}` branch of a nullable `anyOf`. */
function objectBranch(node: unknown): unknown {
  const branches = z.array(z.unknown()).parse(prop(node, 'anyOf'));
  const hit = branches.find((b) => prop(b, 'type') === 'object');
  if (hit === undefined) throw new Error('anyOf has no object branch');
  return hit;
}

const SchemaCases: ReadonlyArray<{
  label: string;
  dir: string;
  schema: z.ZodType;
}> = [
  {
    label: 'envelope',
    dir: join(ENV_FIX, 'invalid'),
    schema: CompanionEnvelopeSchema,
  },
  {
    label: 'bg3-save',
    dir: join(BG3_FIX, 'invalid'),
    schema: Bg3SaveMessageSchema,
  },
  {
    label: 'wow-ledgerlink',
    dir: join(WOW_FIX, 'invalid'),
    schema: WowLedgerlinkMessageSchema,
  },
  {
    label: 'wow-addon-errors',
    dir: join(AERR_FIX, 'invalid'),
    schema: WowAddonErrorsMessageSchema,
  },
];

describe('Companion v1 golden fixtures — valid (C1, C2)', () => {
  it('ships the agreed bg3-save cases', () => {
    expect(namesIn(BG3_FIX)).toEqual([
      'act1-solo-no-thumbnail',
      'act2-party-4p-summon',
      'file-name-bare-lsv',
      'ruleset-null',
      'unicode-save-name',
    ]);
  });

  it('ships the agreed envelope cases', () => {
    expect(namesIn(ENV_FIX)).toEqual(['bg3-save', 'unknown-contract']);
  });

  it.each(namesIn(BG3_FIX))(
    'bg3-save %s parses as message and envelope',
    (name) => {
      const body = readJson(BG3_FIX, `${name}.json`);
      expect(
        Bg3SaveMessageSchema.safeParse(body).error?.issues,
      ).toBeUndefined();
      expect(
        CompanionEnvelopeSchema.safeParse(body).error?.issues,
      ).toBeUndefined();
    },
  );

  it.each(namesIn(ENV_FIX))('envelope %s parses as an envelope', (name) => {
    const result = CompanionEnvelopeSchema.safeParse(
      readJson(ENV_FIX, `${name}.json`),
    );
    expect(result.error?.issues).toBeUndefined();
  });

  it('envelope bg3-save.json is a copy of the act2 message', () => {
    expect(readJson(ENV_FIX, 'bg3-save.json')).toEqual(
      readJson(BG3_FIX, 'act2-party-4p-summon.json'),
    );
  });

  it('envelope bg3-save.json resolves to the bg3-save v1 contract', () => {
    const env = CompanionEnvelopeSchema.parse(
      readJson(ENV_FIX, 'bg3-save.json'),
    );
    const hit = lookupCompanionContract(env.contract, env.contractVersion);
    expect(hit.kind === 'ok' && hit.spec.schema).toBe(Bg3SaveMessageSchema);
  });

  it('unknown-contract.json is a registry miss, not a parse error', () => {
    const env = CompanionEnvelopeSchema.parse(
      readJson(ENV_FIX, 'unknown-contract.json'),
    );
    expect(
      lookupCompanionContract(env.contract, env.contractVersion).kind,
    ).toBe('unknown_contract');
  });
});

describe('Companion wow-ledgerlink v1 golden fixtures (W1)', () => {
  it('ships the agreed cases', () => {
    expect(namesIn(WOW_FIX)).toEqual([
      'char-normal',
      'guild-3-pages',
      'guild-8-pages-2000-members',
      'mixed-char-guild3-raid-shuffled',
    ]);
  });

  it.each(namesIn(WOW_FIX))(
    '%s parses as message + envelope and resolves to wow-ledgerlink v1',
    (name) => {
      const body = readJson(WOW_FIX, `${name}.json`);
      expect(
        WowLedgerlinkMessageSchema.safeParse(body).error?.issues,
      ).toBeUndefined();
      const env = CompanionEnvelopeSchema.parse(body);
      const hit = lookupCompanionContract(env.contract, env.contractVersion);
      expect(hit.kind === 'ok' && hit.spec.schema).toBe(
        WowLedgerlinkMessageSchema,
      );
    },
  );

  it.each(namesIn(WOW_FIX))(
    '%s wraps its LedgerLink v1 fixture string verbatim',
    (name) => {
      const msg = WowLedgerlinkMessageSchema.parse(
        readJson(WOW_FIX, `${name}.json`),
      );
      expect(msg.payload.exportString).toBe(
        read(LEDGERLINK_FIX, `${name}.txt`),
      );
    },
  );
});

describe('Companion wow-addon-errors v1 golden fixtures (E1)', () => {
  it('ships the agreed cases', () => {
    expect(namesIn(AERR_FIX)).toEqual([
      'buggrabber-50-records',
      'buggrabber-minimal',
      'buggrabber-three-addons',
    ]);
  });

  it.each(namesIn(AERR_FIX))(
    '%s parses as message + envelope and resolves to wow-addon-errors v1',
    (name) => {
      const body = readJson(AERR_FIX, `${name}.json`);
      expect(
        WowAddonErrorsMessageSchema.safeParse(body).error?.issues,
      ).toBeUndefined();
      const env = CompanionEnvelopeSchema.parse(body);
      const hit = lookupCompanionContract(env.contract, env.contractVersion);
      expect(hit.kind === 'ok' && hit.spec.schema).toBe(
        WowAddonErrorsMessageSchema,
      );
    },
  );
});

describe.each(SchemaCases)(
  'Companion v1 $label fixtures — invalid (C3)',
  ({ dir, schema }) => {
    const expected = z
      .record(
        z.string(),
        z.object({ path: z.string(), code: z.string() }).strict(),
      )
      .parse(readJson(dir, 'EXPECTED.json'));
    const names = namesIn(dir);

    it('lists an expected issue for every invalid fixture', () => {
      expect(Object.keys(expected).sort()).toEqual(names);
    });

    /** safeParse, with a throw reported as data so the assertion names it. */
    const parseInvalid = (name: string) => {
      try {
        return {
          result: schema.safeParse(readJson(dir, `${name}.json`)),
          threw: null,
        };
      } catch (err) {
        return { result: null, threw: String(err) };
      }
    };

    it.each(names)('%s is rejected with its EXPECTED path + code', (name) => {
      const { result, threw } = parseInvalid(name);
      expect({ name, threw, success: result?.success }).toEqual({
        name,
        threw: null,
        success: false,
      });
      const issues = (result?.error?.issues ?? []).map((i) => ({
        path: i.path.map(String).join('.'),
        code: i.code,
      }));
      expect(issues).toContainEqual(expected[name]);
    });
  },
);

describe('Companion device-link v1 fixtures (D1, D2, D3)', () => {
  const valid = namesIn(LINK_FIX);
  const invalidDir = join(LINK_FIX, 'invalid');
  const invalid = namesIn(invalidDir);
  const expected = z
    .record(
      z.string(),
      z.object({ path: z.string(), code: z.string() }).strict(),
    )
    .parse(readJson(invalidDir, 'EXPECTED.json'));
  const issuesOf = (dir: string, name: string) => {
    const res = deviceLinkSchemaFor(name).safeParse(
      readJson(dir, `${name}.json`),
    );
    return res.success
      ? []
      : res.error.issues.map((i) => ({
          path: i.path.map(String).join('.'),
          code: i.code,
        }));
  };

  it('has at least one valid fixture per wire message', () => {
    const missing = Object.keys(COMPANION_DEVICE_LINK_MESSAGES).filter(
      (prefix) => !valid.some((f) => f.startsWith(prefix)),
    );
    expect(missing).toEqual([]);
  });

  it.each(valid)('D1 valid fixture %s parses', (name) => {
    expect(issuesOf(LINK_FIX, name)).toEqual([]);
  });

  it('D2 EXPECTED.json lists exactly the invalid fixtures', () => {
    expect(Object.keys(expected).sort()).toEqual(invalid);
  });

  it.each(invalid)('D2 %s is rejected at its pinned path + code', (name) => {
    expect(issuesOf(invalidDir, name)).toContainEqual(expected[name]);
  });

  it('D3 defines one $defs entry per wire message', () => {
    const defs = z
      .record(z.string(), z.unknown())
      .parse(buildCompanionDeviceLinkJsonSchema()['$defs']);
    expect(Object.keys(defs).sort()).toEqual(
      Object.keys(COMPANION_DEVICE_LINK_MESSAGES).sort(),
    );
  });
});

describe('bg3-save v1 raw SaveInfo round-trip (C4)', () => {
  it('ships a raw twin for every golden message', () => {
    expect(rawNames()).toEqual(namesIn(BG3_FIX));
  });

  it.each(rawNames())('%s normalises to the golden payload', (name) => {
    const raw = Bg3SaveInfoRawSchema.parse(
      readJson(SAVEINFO, `${name}${RAW_SUFFIX}`),
    );
    const { payload } = bg3Fixture(name);
    const meta = {
      savedAt: payload.savedAt,
      campaignKey: payload.campaignKey,
      campaignKeySource: payload.campaignKeySource,
      thumbnail: payload.thumbnail,
    };
    expect(normaliseBg3SaveInfo(raw, meta)).toEqual(payload);
  });
});

describe('Companion fixtures stay anonymised (C5)', () => {
  const RawPrivacy = z
    .object({
      'Active Party': z
        .object({
          Characters: z.array(z.object({ Position: z.unknown() }).loose()),
        })
        .loose(),
      'Save Name': z.string(),
    })
    .loose();

  it.each(rawNames())(
    '%s zeroes every Position and uses a generic save name',
    (name) => {
      const raw = RawPrivacy.parse(readJson(SAVEINFO, `${name}${RAW_SUFFIX}`));
      const positions = raw['Active Party'].Characters.map((c) => c.Position);
      expect(positions.length).toBeGreaterThan(0);
      expect(positions).toEqual(positions.map(() => [0, 0, 0]));
      // The one non-ASCII case is a fixed generic phrase (no person's name).
      if (name === 'unicode-save-name') {
        expect(raw['Save Name']).toBe('Sauvegarde rapide — 第二章 🐉');
      } else {
        expect(raw['Save Name']).toMatch(/^QuickSave_\d+$/);
      }
    },
  );

  it('no fixture or doc holds a SteamID64, a GUID, a drive path or a /Users/ path', () => {
    const textFiles = filesUnder(ROOT).filter((f) => !f.endsWith('.webp'));
    expect(textFiles.filter((f) => f.endsWith('.md')).length).toBeGreaterThan(
      3,
    );
    expect(textFiles.length).toBeGreaterThan(20);
    const leaks = textFiles.filter((f) =>
      /7656119\d{10}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|[A-Z]:\\|\/Users\//i.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(leaks).toEqual([]);
  });
});

describe('bg3-save v1 placeholder thumbnail (C6)', () => {
  it('the committed WebP matches the act2 thumbnail ref', async () => {
    const bytes = readFileSync(join(BG3_FIX, 'placeholder-thumbnail.webp'));
    const meta = await sharp(bytes).metadata();
    expect({
      sha256: createHash('sha256').update(bytes).digest('hex'),
      byteLength: bytes.length,
      contentType: `image/${meta.format}`,
      width: meta.width,
      height: meta.height,
    }).toEqual(bg3Fixture('act2-party-4p-summon').payload.thumbnail);
  });

  it('is a flat single-colour image, so a real screenshot cannot pass (ruling 5)', async () => {
    const bytes = readFileSync(join(BG3_FIX, 'placeholder-thumbnail.webp'));
    const { channels } = await sharp(bytes).stats();
    expect(channels.length).toBeGreaterThanOrEqual(3);
    const spread = channels.map((c, i) => ({
      channel: i,
      range: c.max - c.min,
    }));
    expect(spread.filter((c) => c.range > 1)).toEqual([]);
  });
});

describe('Companion v1 schema.json drift guards (C7)', () => {
  it('envelope schema.json matches a fresh generation', () => {
    expect(read(ENV_V1, 'schema.json')).toBe(
      serializeCompanionEnvelopeJsonSchema(),
    );
  });

  it('bg3-save schema.json matches a fresh generation', () => {
    expect(read(BG3_V1, 'schema.json')).toBe(serializeBg3SaveJsonSchema());
  });

  it('wow-ledgerlink schema.json matches a fresh generation', () => {
    expect(read(WOW_V1, 'schema.json')).toBe(
      serializeWowLedgerlinkJsonSchema(),
    );
  });

  it('wow-addon-errors schema.json matches a fresh generation', () => {
    expect(read(AERR_V1, 'schema.json')).toBe(
      serializeWowAddonErrorsJsonSchema(),
    );
  });

  it('device-link schema.json matches a fresh generation', () => {
    expect(read(LINK_V1, 'schema.json')).toBe(
      serializeCompanionDeviceLinkJsonSchema(),
    );
  });

  it('ledgerlink-inbox schema.json matches a fresh generation', () => {
    expect(read(INBOX_V1, 'schema.json')).toBe(
      serializeLedgerlinkInboxJsonSchema(),
    );
  });
});

describe('bg3-save v1 schema.json stays closed (C8)', () => {
  const root: unknown = readJson(BG3_V1, 'schema.json');
  const payload = prop(prop(root, 'properties'), 'payload');
  const member = prop(prop(prop(payload, 'properties'), 'party'), 'items');
  const klass = prop(prop(prop(member, 'properties'), 'classes'), 'items');
  const thumbnail = objectBranch(
    prop(prop(payload, 'properties'), 'thumbnail'),
  );

  it.each([
    ['message', root],
    ['payload', payload],
    ['party member', member],
    ['class', klass],
    ['thumbnail', thumbnail],
  ])('%s object has additionalProperties: false', (label, node) => {
    expect({
      label,
      additionalProperties: additionalPropertiesOf(node),
    }).toEqual({
      label,
      additionalProperties: false,
    });
  });
});
