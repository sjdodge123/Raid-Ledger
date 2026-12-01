import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  OwnerDiscordNamesService,
  type OwnerDiscordNamesSection,
} from '../../../../discord-bot/member-names/owner-discord-names.service';
import { DrizzleAsyncProvider } from '../../../../drizzle/drizzle.module';
import * as schema from '../../../../drizzle/schema';

/**
 * ROK-2387 — `{ ownerDiscordNames }` for Valheim hub layers, keyed by the
 * `valheim_profiles.id` (as a string) each row already carries as
 * `characterId`. Callers run it only after the D6 member-or-staff check, so
 * visitors never receive it. Unclaimed profiles get no label.
 */
@Injectable()
export class ValheimOwnerNamesService {
  constructor(
    @Inject(DrizzleAsyncProvider)
    private readonly db: PostgresJsDatabase<typeof schema>,
    private readonly ownerNames: OwnerDiscordNamesService,
  ) {}

  async byProfileIds(
    profileIds: readonly (number | null)[],
  ): Promise<OwnerDiscordNamesSection> {
    const ids = [...new Set(profileIds.flatMap((id) => (id ? [id] : [])))];
    if (ids.length === 0) return {};
    const p = schema.valheimProfiles;
    const rows = await this.db
      .select({ id: p.id, userId: p.claimedBy })
      .from(p)
      .where(inArray(p.id, ids));
    const pairs = new Map<string, number>();
    for (const r of rows) if (r.userId) pairs.set(String(r.id), r.userId);
    return this.ownerNames.byKey(pairs);
  }
}
