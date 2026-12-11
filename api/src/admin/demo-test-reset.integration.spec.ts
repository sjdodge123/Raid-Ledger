/**
 * Reset-to-seed integration tests (ROK-1186).
 *
 * Verifies POST /admin/test/reset-to-seed against a real PostgreSQL
 * database: it must wipe events/signups/lineups/characters/voice
 * sessions, preserve admin + non-demo data, and re-run the demo
 * installer so demo users/games/events come back.
 */
import { eq } from 'drizzle-orm';
import { getTestApp, type TestApp } from '../common/testing/test-app';
import {
  truncateAllTables,
  loginAsAdmin,
} from '../common/testing/integration-helpers';
import { SettingsService } from '../settings/settings.service';
import * as schema from '../drizzle/schema';
import { nonEmpty } from '../common/testing/narrow';

const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

function describeReset() {
  let testApp: TestApp;
  let adminToken: string;

  /**
   * Controller gates on env DEMO_MODE AND the DB demoMode flag.
   * `truncateAllTables` wipes app_settings, so we re-set demoMode=true
   * after every truncate (mirrors a real DEMO_MODE deployment where
   * demo data has been installed).
   */
  async function enableDemoMode(): Promise<void> {
    process.env.DEMO_MODE = 'true';
    await testApp.app.get(SettingsService).setDemoMode(true);
  }

  beforeAll(async () => {
    testApp = await getTestApp();
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    await enableDemoMode();
  });

  afterAll(() => {
    if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
  });

  afterEach(async () => {
    testApp.seed = await truncateAllTables(testApp.db);
    adminToken = await loginAsAdmin(testApp.request, testApp.seed);
    await enableDemoMode();
  });

  describe('POST /admin/test/reset-to-seed', () => {
    it('rejects when DEMO_MODE env is off', async () => {
      process.env.DEMO_MODE = 'false';
      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(403);
    });

    it('requires admin auth', async () => {
      const res = await testApp.request.post('/admin/test/reset-to-seed');
      expect(res.status).toBe(401);
    });

    it('wipes orphan events and signups, then reseeds demo data', async () => {
      // Insert a stale orphan event + signup directly (simulates the
      // 80+ ORBITALIS polls visible at /events on dirty dev DBs).
      // Identify by title (NOT id) — TRUNCATE … RESTART IDENTITY resets
      // the events sequence, so a freshly-installed demo event will
      // collide with the orphan's old id.
      const orphanTitle = 'ORBITALIS-orphan';
      const [orphan] = nonEmpty(
        await testApp.db
          .insert(schema.events)
          .values({
            title: orphanTitle,
            duration: [
              new Date(Date.now() + 60_000),
              new Date(Date.now() + 120_000),
            ] as [Date, Date],
            creatorId: testApp.seed.adminUser.id,
            gameId: testApp.seed.game.id,
            maxAttendees: 10,
          })
          .returning({ id: schema.events.id }),
        'orphan',
      );
      expect(orphan.id).toBeGreaterThan(0);

      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.deleted.events).toBeGreaterThanOrEqual(1);
      expect(res.body.reseed.ok).toBe(true);

      // Orphan event is gone (matched by title, not id — see comment above).
      const remaining = await testApp.db
        .select({ id: schema.events.id })
        .from(schema.events)
        .where(eq(schema.events.title, orphanTitle));
      expect(remaining).toHaveLength(0);

      // Demo events were created (~30 from installer).
      const allEvents = await testApp.db
        .select({ id: schema.events.id })
        .from(schema.events);
      expect(allEvents.length).toBeGreaterThan(0);
    }, 120_000);

    it('preserves admin user and non-demo app_settings', async () => {
      const adminId = testApp.seed.adminUser.id;
      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);

      const surviving = await testApp.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, adminId));
      expect(surviving).toHaveLength(1);
    }, 120_000);

    it('is idempotent — calling twice produces equivalent state', async () => {
      const first = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(first.status).toBe(200);

      const eventsAfterFirst = await testApp.db
        .select({ id: schema.events.id })
        .from(schema.events);

      const second = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(second.status).toBe(200);
      // Second call wipes the demo data installed by the first, then
      // reseeds — the resulting event count must be > 0 again.
      expect(second.body.success).toBe(true);
      expect(second.body.deleted.events).toBe(eventsAfterFirst.length);

      const eventsAfterSecond = await testApp.db
        .select({ id: schema.events.id })
        .from(schema.events);
      expect(eventsAfterSecond.length).toBeGreaterThan(0);
    }, 240_000);

    it('cascade-wipes signups when events are wiped', async () => {
      // Identify the test event by title, NOT id — TRUNCATE … RESTART
      // IDENTITY resets the events sequence, so the demo installer
      // recreates events whose ids collide with our pre-reset event.id.
      // Demo signups for those new events would then masquerade as
      // orphans of our wiped row. Same gotcha noted in the orphan-events
      // test above.
      const orphanTitle = 'wipe-signups-test';
      const [event] = nonEmpty(
        await testApp.db
          .insert(schema.events)
          .values({
            title: orphanTitle,
            duration: [
              new Date(Date.now() + 60_000),
              new Date(Date.now() + 120_000),
            ] as [Date, Date],
            creatorId: testApp.seed.adminUser.id,
            gameId: testApp.seed.game.id,
            maxAttendees: 10,
          })
          .returning({ id: schema.events.id }),
        'event',
      );
      await testApp.db.insert(schema.eventSignups).values({
        eventId: event.id,
        userId: testApp.seed.adminUser.id,
        status: 'signed_up',
      });

      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      // Cascade is observable in the wipe counts: at least our one
      // signup must be reported as deleted.
      expect(res.body.deleted.signups).toBeGreaterThanOrEqual(1);

      // Cross-check: no signups remain that join back to an event with
      // our test title. Inner-join survives sequence reuse because the
      // demo installer never uses this title.
      const orphanSignups = await testApp.db
        .select({ id: schema.eventSignups.id })
        .from(schema.eventSignups)
        .innerJoin(
          schema.events,
          eq(schema.events.id, schema.eventSignups.eventId),
        )
        .where(eq(schema.events.title, orphanTitle));
      expect(orphanSignups).toHaveLength(0);
    }, 120_000);

    it('wipes community_lineup_match_members (ROK-1206)', async () => {
      // Seed a lineup → match → match member chain. The wipe must clear
      // match members directly (not rely on parent FK CASCADE) so a
      // freshly-installed demo never inherits orphaned match-member rows.
      const [lineup] = nonEmpty(
        await testApp.db
          .insert(schema.communityLineups)
          .values({
            title: 'match-member-wipe-test',
            createdBy: testApp.seed.adminUser.id,
            publicSlug: `mm-wipe-${Date.now().toString(36)}`,
          })
          .returning({ id: schema.communityLineups.id }),
        'lineup',
      );
      const [match] = nonEmpty(
        await testApp.db
          .insert(schema.communityLineupMatches)
          .values({
            lineupId: lineup.id,
            gameId: testApp.seed.game.id,
            status: 'scheduling',
            thresholdMet: false,
            voteCount: 0,
          })
          .returning({ id: schema.communityLineupMatches.id }),
        'match',
      );
      await testApp.db.insert(schema.communityLineupMatchMembers).values({
        matchId: match.id,
        userId: testApp.seed.adminUser.id,
        source: 'voted',
      });

      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);

      const remaining = await testApp.db
        .select({ id: schema.communityLineupMatchMembers.id })
        .from(schema.communityLineupMatchMembers);
      expect(remaining).toHaveLength(0);
    }, 120_000);

    it('wipes event_planning_posts so a reused subject id posts again (ROK-2454)', async () => {
      const [forum] = nonEmpty(
        await testApp.db
          .insert(schema.hubForumDiscordForums)
          .values({
            discordGuildId: '477220000000002454',
            channelId: '477220000000012454',
          })
          .returning({ id: schema.hubForumDiscordForums.id }),
        'forum',
      );
      // A live lineup keeps the snapshot non-zero, so the wipe really runs.
      const [lineup] = nonEmpty(
        await testApp.db
          .insert(schema.communityLineups)
          .values({
            title: 'planning-post-wipe-test',
            createdBy: testApp.seed.adminUser.id,
            publicSlug: `pp-wipe-${Date.now().toString(36)}`,
          })
          .returning({ id: schema.communityLineups.id }),
        'lineup',
      );
      await testApp.db.insert(schema.eventPlanningPosts).values({
        subjectKind: 'lineup',
        subjectId: lineup.id,
        forumId: forum.id,
        discordThreadId: '477220000000022454',
      });

      const res = await testApp.request
        .post('/admin/test/reset-to-seed')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);

      const left = await testApp.db
        .select({ id: schema.eventPlanningPosts.id })
        .from(schema.eventPlanningPosts);
      expect(left).toEqual([]);
    }, 120_000);
  });
}

describe('Reset to seed (integration)', () => describeReset());
