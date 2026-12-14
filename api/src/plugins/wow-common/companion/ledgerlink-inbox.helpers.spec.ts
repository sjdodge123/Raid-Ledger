/**
 * ROK-2460 — the pure half of the LedgerLink inbox: which hubs are wanted,
 * the entry mapping, the invalid-entry drop and the 20-guild cap.
 */
import {
  LedgerlinkInboxSchema,
  ledgerlinkInboxSha256Hex,
} from '@raid-ledger/contract';
import {
  capEntries,
  isWanted,
  selectInboxEntries,
  toIsoMillis,
  type InboxCandidateRow,
} from './ledgerlink-inbox.helpers';

const HUB_AT = '2026-12-01T10:00:00.123456Z';
const NO_REPORT = {
  text: null,
  reportedAt: null,
  reportedBy: null,
  acked: false,
};

function row(over: Partial<InboxCandidateRow> = {}): InboxCandidateRow {
  return {
    id: 7,
    region: 'eu',
    name: 'Inbox Keepers',
    sourceName: 'Inbox Keepers',
    nameKey: 'inbox keepers',
    rawRealm: null,
    motd: 'Raid Thursday 20:00',
    motdUpdatedAt: HUB_AT,
    followsEvents: true,
    report: NO_REPORT,
    ...over,
  };
}

describe('isWanted (D4)', () => {
  it('switch on, hub MOTD set, never reported → wanted', () => {
    expect(isWanted(row())).toBe(true);
  });

  it('switch off → not wanted even when the game differs', () => {
    const report = { ...NO_REPORT, text: 'old', reportedAt: HUB_AT };
    expect(isWanted(row({ followsEvents: false, report }))).toBe(false);
  });

  it('no hub MOTD → not wanted', () => {
    expect(isWanted(row({ motd: null }))).toBe(false);
  });

  it('game shows the hub text → not wanted', () => {
    const report = {
      ...NO_REPORT,
      text: 'Raid Thursday 20:00',
      reportedAt: '2026-12-02T00:00:00.000000Z',
    };
    expect(isWanted(row({ report }))).toBe(false);
  });

  it('game changed later, not acked → not wanted; acked → wanted', () => {
    const report = {
      ...NO_REPORT,
      text: 'Officer typed this',
      reportedAt: '2026-12-02T00:00:00.000000Z',
    };
    expect(isWanted(row({ report }))).toBe(false);
    expect(isWanted(row({ report: { ...report, acked: true } }))).toBe(true);
  });
});

describe('toIsoMillis', () => {
  it('turns microsecond UTC text into Date.toISOString()', () => {
    expect(toIsoMillis(HUB_AT)).toBe('2026-12-01T10:00:00.123Z');
  });

  it('keeps null', () => {
    expect(toIsoMillis(null)).toBeNull();
  });
});

describe('selectInboxEntries', () => {
  it('maps a wanted hub to a contract entry (source name, key, hash)', () => {
    const { guilds, invalid } = selectInboxEntries([
      row({ sourceName: null, name: 'Fallback Name', rawRealm: 'Gehennas' }),
    ]);
    expect(invalid).toEqual([]);
    expect(guilds).toEqual([
      {
        hubGuildId: 7,
        region: 'eu',
        guildName: 'Fallback Name',
        guildNameKey: 'inbox keepers',
        realm: 'Gehennas',
        motd: 'Raid Thursday 20:00',
        motdSha256: ledgerlinkInboxSha256Hex('Raid Thursday 20:00'),
        hubUpdatedAt: '2026-12-01T10:00:00.123Z',
      },
    ]);
  });

  it('drops an entry the contract refuses and names its path', () => {
    const { guilds, invalid } = selectInboxEntries([
      row({ id: 3, sourceName: 'Bad\u0001Name' }),
      row({ id: 4 }),
    ]);
    expect(guilds.map((g) => g.hubGuildId)).toEqual([4]);
    expect(invalid).toEqual([{ hubGuildId: 3, paths: ['guildName'] }]);
  });

  it('drops a hub whose MOTD stamp is missing (hubUpdatedAt required)', () => {
    const { guilds, invalid } = selectInboxEntries([
      row({ motdUpdatedAt: null }),
    ]);
    expect(guilds).toEqual([]);
    expect(invalid).toEqual([{ hubGuildId: 7, paths: ['hubUpdatedAt'] }]);
  });

  it('sorts by hubGuildId and the answer parses through the inbox schema', () => {
    const { guilds } = selectInboxEntries([row({ id: 9 }), row({ id: 2 })]);
    expect(guilds.map((g) => g.hubGuildId)).toEqual([2, 9]);
    expect(() =>
      LedgerlinkInboxSchema.parse({ inboxVersion: 1, guilds }),
    ).not.toThrow();
  });
});

describe('capEntries (max 20, most recent hub update first)', () => {
  it('keeps the 20 most recently updated, sorted by id, and reports the rest', () => {
    const rows = Array.from({ length: 22 }, (_, i) =>
      row({
        id: i + 1,
        motdUpdatedAt: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000000Z`,
      }),
    );
    const { guilds, capped } = selectInboxEntries(rows);
    expect(guilds).toHaveLength(20);
    expect(guilds.map((g) => g.hubGuildId)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 3),
    );
    expect(capped).toEqual([2, 1]);
  });

  it('leaves an inbox at or under the cap alone', () => {
    const { kept, capped } = capEntries([], 20);
    expect(kept).toEqual([]);
    expect(capped).toEqual([]);
  });
});
