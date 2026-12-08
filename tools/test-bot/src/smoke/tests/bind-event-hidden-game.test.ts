/**
 * ROK-2431 — `/bind event:<id> game:<hidden game>` is refused.
 *
 * Drives the real `/bind` handler through the DEMO_MODE slash-command harness,
 * hides a demo game through the admin API, and checks the ephemeral refusal
 * text plus that the event kept its game. The game is unhidden in `finally`.
 * Deterministic polling only — no fixed-delay waits.
 */
import { pollForCondition } from '../../helpers/polling.js';
import { SmokeAssertionError } from '../assert.js';
import type { BindReply } from '../bind-reply.js';
import { createEvent, deleteEvent } from '../fixtures.js';
import type { SmokeTest, TestContext } from '../types.js';

const REFUSAL = /is hidden or banned by an admin, so events can't use it/;

function bindEventGame(
  ctx: TestContext,
  eventId: number,
  gameName: string,
): Promise<BindReply> {
  return ctx.api.post<BindReply>('/admin/test/slash-command', {
    commandName: 'bind',
    options: { event: String(eventId), game: gameName },
    discordUserId: ctx.operatorDiscordId,
    guildId: ctx.config.guildId,
    channelId: ctx.defaultChannelId,
  });
}

async function eventGameId(
  ctx: TestContext,
  eventId: number,
): Promise<unknown> {
  const ev = await ctx.api.get<{ game?: { id?: number } | null }>(
    `/events/${eventId}`,
  );
  return ev.game?.id ?? null;
}

/**
 * Two visible registry games with distinct names (`/bind` looks the game up
 * by name). `ctx.games` holds at most one synthetic demo game, so the admin
 * game registry is the source.
 */
async function pickTwoGames(
  ctx: TestContext,
): Promise<[{ id: number; name: string }, { id: number; name: string }]> {
  const res = await ctx.api.get<{
    data?: { id: number; name: string; hidden: boolean; banned: boolean }[];
  }>('/admin/settings/games?limit=100');
  const visible = (res.data ?? []).filter((g) => !g.hidden && !g.banned);
  const unique = visible.filter(
    (g) => visible.filter((o) => o.name === g.name).length === 1,
  );
  const home = unique.at(0);
  const target = unique.at(-1);
  if (!home || !target || home.id === target.id) {
    throw new SmokeAssertionError(
      `ROK-2431 needs two visible games with distinct names, got ${String(unique.length)}`,
    );
  }
  return [home, target];
}

const bindEventHiddenGame: SmokeTest = {
  name: 'ROK-2431: /bind event refuses moving an event to a hidden game',
  category: 'command',
  // Serial: hiding a game is global and would surprise a parallel test.
  serial: true,
  async run(ctx) {
    const [home, target] = await pickTwoGames(ctx);
    const ev = await createEvent(ctx.api, 'rok2431', { gameId: home.id });
    await ctx.api.post(`/admin/settings/games/${target.id}/hide`, {});
    let bodyPassed = false;
    try {
      const res = await bindEventGame(ctx, ev.id, target.name);
      if (!REFUSAL.test(res.content ?? '')) {
        throw new SmokeAssertionError(
          `/bind event game:"${target.name}" (hidden) must refuse, got ` +
            JSON.stringify(res),
        );
      }
      const kept = await pollForCondition(
        async () => ((await eventGameId(ctx, ev.id)) === home.id ? true : null),
        ctx.config.timeoutMs,
        { intervalMs: 1000, backoff: false },
      ).catch(() => false);
      if (!kept) {
        throw new SmokeAssertionError(
          `Refused /bind must keep event ${String(ev.id)} on game ${String(home.id)}, ` +
            `got ${JSON.stringify(await eventGameId(ctx, ev.id))}`,
        );
      }
      bodyPassed = true;
    } finally {
      // A failed unhide leaves a demo game hidden for every later test: fail
      // loudly (without masking the body's own error when it already threw).
      const unhideErr = await ctx.api
        .post(`/admin/settings/games/${target.id}/unhide`, {})
        .then(
          () => null,
          (err: unknown) => err,
        );
      await deleteEvent(ctx.api, ev.id).catch(() => {});
      if (unhideErr !== null) {
        console.error('[ROK-2431] unhide failed', unhideErr);
        if (bodyPassed) {
          throw new SmokeAssertionError(
            `ROK-2431 could not unhide game ${String(target.id)}: ${String(unhideErr)}`,
          );
        }
      }
    }
  },
};

export const bindEventHiddenGameTests: SmokeTest[] = [bindEventHiddenGame];
