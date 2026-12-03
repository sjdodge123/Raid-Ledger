import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import {
  loadLinkedDiscordUsers,
  pickOwnerDiscordName,
} from './owner-discord-name.helpers';

const member = (
  nickname: string | null,
  globalName: string | null,
  username = 'discord_user',
) => ({ nickname, user: { globalName, username } });

describe('pickOwnerDiscordName (ROK-2387 fallback order)', () => {
  it('prefers the guild nickname', () => {
    expect(pickOwnerDiscordName(member('Nick', 'Global'), 'stored')).toBe(
      'Nick',
    );
  });

  it('falls back to the global display name when there is no nickname', () => {
    expect(pickOwnerDiscordName(member(null, 'Global'), 'stored')).toBe(
      'Global',
    );
  });

  it('falls back to the cached @username when nickname and global name are blank', () => {
    expect(pickOwnerDiscordName(member('  ', null, 'cached'), 'stored')).toBe(
      'cached',
    );
  });

  it('uses the stored @username when the member is not cached', () => {
    expect(pickOwnerDiscordName(undefined, 'stored')).toBe('stored');
  });

  it('returns null when every source is blank (no empty parentheses)', () => {
    expect(pickOwnerDiscordName(undefined, '   ')).toBeNull();
  });

  it('caps a very long name at 64 characters', () => {
    const long = 'x'.repeat(80);
    expect(pickOwnerDiscordName(member(long, null), 'stored')).toHaveLength(64);
  });

  it('caps by code point, never splitting an emoji surrogate pair', () => {
    const name = 'a'.repeat(63) + '😀😀';
    const capped = pickOwnerDiscordName(member(name, null), 'stored');
    expect(capped).toBe('a'.repeat(63) + '😀');
  });
});

describe('loadLinkedDiscordUsers (ROK-2387)', () => {
  function fakeDb(rows: unknown[]) {
    const where = jest.fn().mockResolvedValue(rows);
    const from = jest.fn().mockReturnValue({ where });
    const select = jest.fn().mockReturnValue({ from });
    return {
      db: { select } as unknown as PostgresJsDatabase<typeof schema>,
      select,
    };
  }

  it('skips the query for an empty id list', async () => {
    const { db, select } = fakeDb([]);
    await expect(loadLinkedDiscordUsers(db, [])).resolves.toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it('runs ONE query and drops local/unlinked stand-in ids', async () => {
    const { db, select } = fakeDb([
      { id: 1, discordId: '123456789012345678', username: 'linked' },
      { id: 2, discordId: 'local:a@b.c', username: 'local' },
      { id: 3, discordId: 'unlinked:9', username: 'gone' },
    ]);
    const out = await loadLinkedDiscordUsers(db, [1, 2, 3, 1]);
    expect(select).toHaveBeenCalledTimes(1);
    expect(out).toEqual([
      { id: 1, discordId: '123456789012345678', username: 'linked' },
    ]);
  });
});
