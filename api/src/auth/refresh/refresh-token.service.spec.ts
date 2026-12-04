/**
 * ROK-1809 Codex r2: nothing inside a locked rotation transaction may use the
 * outer pool. The session length (a settings read that can reload through the
 * outer pool) must resolve BEFORE `db.transaction` opens — otherwise, at
 * `DB_POOL_MAX=1`, the reload waits on the connection the transaction holds.
 */
import type Redis from 'ioredis';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../drizzle/schema';
import type { SettingsService } from '../../settings/settings.service';
import type { ImpersonationSessionService } from '../impersonation/impersonation-session.service';
import { UnauthorizedException } from '@nestjs/common';
import { RefreshTokenService } from './refresh-token.service';

function build() {
  const order: string[] = [];
  const chain = {
    select: () => chain,
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    limit: () => Promise.resolve([]),
    transaction: () => {
      order.push('transaction');
      return Promise.resolve(null);
    },
  };
  const settings = {
    get: jest.fn(() => {
      order.push('settings');
      return Promise.resolve(null);
    }),
  };
  const service = new RefreshTokenService(
    chain as unknown as PostgresJsDatabase<typeof schema>,
    settings as unknown as SettingsService,
    {} as Redis,
    {} as ImpersonationSessionService,
  );
  return { service, order };
}

describe('ROK-1809 RefreshTokenService.rotate — no outer-pool read inside the tx', () => {
  it('resolves the session length before opening the rotation transaction', async () => {
    const t = build();
    await expect(t.service.rotate('raw-token')).resolves.toBeNull();
    expect(t.order).toEqual(['settings', 'transaction']);
  });
});

/** A db whose transaction runs the callback against a tx returning `users`. */
function buildIssueDb(users: Array<{ id: number }>) {
  const inserted: unknown[] = [];
  const tx = {
    select: () => tx,
    from: () => tx,
    where: () => tx,
    for: () => Promise.resolve(users),
    insert: () => ({
      values: (row: unknown) => {
        inserted.push(row);
        return Promise.resolve();
      },
    }),
  };
  // A bare insert outside the tx is what the FK race looked like: 23503.
  const fkError = Object.assign(new Error('refresh_tokens_user_id_fkey'), {
    code: '23503',
  });
  const db = {
    transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    insert: () => ({ values: () => Promise.reject(fkError) }),
  };
  const service = new RefreshTokenService(
    db as unknown as PostgresJsDatabase<typeof schema>,
    { get: jest.fn(() => Promise.resolve(null)) } as unknown as SettingsService,
    {} as Redis,
    {} as ImpersonationSessionService,
  );
  return { service, inserted };
}

describe('ROK-2398 RefreshTokenService.issue — user gone', () => {
  it('rejects with 401 and inserts nothing when the user row is gone', async () => {
    const t = buildIssueDb([]);
    await expect(
      t.service.issue(42, { authMethod: 'local' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.inserted).toHaveLength(0);
  });

  it('inserts the family row when the user exists', async () => {
    const t = buildIssueDb([{ id: 42 }]);
    const issued = await t.service.issue(42, { authMethod: 'local' });
    expect(issued.userId).toBe(42);
    expect(t.inserted).toHaveLength(1);
  });
});
