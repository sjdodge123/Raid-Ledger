/**
 * Backlog 4746 — the note's last editor is selected with the moderation
 * columns, so `toPerson` sets the contract's `blocked` flag (ROK-2328).
 * SQL shape only (`drizzle.mock()` + `toSQL()`); the real read is the
 * integration spec's "banned last editor" case.
 */
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../drizzle/schema';
import { toPerson } from '../posts/hub-posts.helpers';
import { findNoteQuery } from './hub-session-note.queries';

const db = drizzle.mock({ schema });

describe('findNoteQuery (backlog 4746)', () => {
  it("selects the last editor's banned_at / deactivated_at", () => {
    const { sql } = findNoteQuery(db, 1).toSQL();
    expect(sql).toContain('"users"."banned_at"');
    expect(sql).toContain('"users"."deactivated_at"');
  });

  it('a row with deactivatedAt maps to blocked: deactivated', () => {
    const editor = {
      userId: 7,
      username: 'mira',
      displayName: 'Mira',
      avatar: null,
      customAvatarUrl: null,
      discordId: null,
      bannedAt: null,
      deactivatedAt: new Date('2026-12-01T00:00:00Z'),
    };
    expect(toPerson(editor)).toMatchObject({
      userId: 7,
      blocked: 'deactivated',
    });
  });
});
