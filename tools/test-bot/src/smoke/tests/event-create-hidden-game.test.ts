/**
 * ROK-2453 — `/event create game:<hidden game>` is refused and creates nothing,
 * and the command's game autocomplete no longer offers the hidden game.
 *
 * Drives the real `/event create` handler through the DEMO_MODE slash-command
 * harness (as `/bind event` does in bind-event-hidden-game.test.ts), hides a
 * demo game through the admin API, and checks the ephemeral refusal text. The
 * game is unhidden in `finally`. No fixed-delay waits: the refusal is the
 * handler's own reply, so the no-event check runs once after it.
 */
import { SmokeAssertionError } from "../assert.js";
import { deleteEvent } from "../fixtures.js";
import type { SmokeTest, TestContext } from "../types.js";

const REFUSAL = /is hidden or banned by an admin, so events can't use it/;

interface CommandReply {
  content?: string;
  embeds?: { title?: string; description?: string }[];
}

/**
 * One visible registry game with a unique name (`/event create` looks the
 * game up by name).
 */
async function pickVisibleGame(
  ctx: TestContext,
): Promise<{ id: number; name: string }> {
  const res = await ctx.api.get<{
    data?: { id: number; name: string; hidden: boolean; banned: boolean }[];
  }>("/admin/settings/games?limit=100");
  const visible = (res.data ?? []).filter((g) => !g.hidden && !g.banned);
  const game = visible.find(
    (g) => visible.filter((o) => o.name === g.name).length === 1,
  );
  if (!game) {
    throw new SmokeAssertionError(
      "ROK-2453 needs a visible game with a unique name",
    );
  }
  return game;
}

function eventCreate(
  ctx: TestContext,
  title: string,
  gameName: string,
): Promise<CommandReply> {
  return ctx.api.post<CommandReply>("/admin/test/slash-command", {
    commandName: "event",
    subcommand: "create",
    options: { title, game: gameName, time: "tomorrow 8pm" },
    discordUserId: ctx.testBotDiscordId,
    guildId: ctx.config.guildId,
    channelId: ctx.defaultChannelId,
  });
}

/**
 * Ids of the game's events whose title is exactly `title`. `/events` has no
 * text search, so filter by `gameId` (plus ad-hoc and cancelled rows, and only
 * events starting after the test began) and match the title here.
 */
async function eventsTitled(
  ctx: TestContext,
  title: string,
  gameId: number,
  since: string,
): Promise<number[]> {
  const query = new URLSearchParams({
    gameId: String(gameId),
    startAfter: since,
    includeAdHoc: "true",
    includeCancelled: "true",
    limit: "100",
    page: "1",
  });
  const res = await ctx.api.get<{ data?: { id: number; title: string }[] }>(
    `/events?${query.toString()}`,
  );
  return (res.data ?? []).filter((e) => e.title === title).map((e) => e.id);
}

async function autocompleteNames(
  ctx: TestContext,
  value: string,
): Promise<string[]> {
  const res = await ctx.api.post<{ choices?: { name: string }[] }>(
    "/admin/test/slash-command/autocomplete",
    {
      commandName: "event",
      subcommand: "create",
      focusedOption: "game",
      value,
      guildId: ctx.config.guildId,
    },
  );
  return (res.choices ?? []).map((c) => c.name);
}

async function assertRefusedAndNothingCreated(
  ctx: TestContext,
  title: string,
  game: { id: number; name: string },
  since: string,
): Promise<void> {
  const res = await eventCreate(ctx, title, game.name);
  if (!REFUSAL.test(res.content ?? "")) {
    throw new SmokeAssertionError(
      `/event create game:"${game.name}" (hidden) must refuse, got ` +
        JSON.stringify(res),
    );
  }
  const created = await eventsTitled(ctx, title, game.id, since);
  if (created.length > 0) {
    throw new SmokeAssertionError(
      `Refused /event create must create nothing, found events ${JSON.stringify(created)}`,
    );
  }
  const offered = await autocompleteNames(ctx, game.name);
  if (offered.includes(game.name)) {
    throw new SmokeAssertionError(
      `/event create autocomplete must not offer hidden "${game.name}", got ${JSON.stringify(offered)}`,
    );
  }
}

/** Unhide the game and delete any event a regression created. */
async function cleanup(
  ctx: TestContext,
  title: string,
  gameId: number,
  since: string,
): Promise<unknown> {
  const unhideErr = await ctx.api
    .post(`/admin/settings/games/${gameId}/unhide`, {})
    .then(
      () => null,
      (err: unknown) => err,
    );
  const leaked = await eventsTitled(ctx, title, gameId, since).catch(
    () => [] as number[],
  );
  for (const id of leaked) await deleteEvent(ctx.api, id).catch(() => {});
  return unhideErr;
}

const eventCreateHiddenGame: SmokeTest = {
  name: "ROK-2453: /event create refuses a hidden game and creates nothing",
  category: "command",
  // Serial: hiding a game is global and would surprise a parallel test.
  serial: true,
  async run(ctx) {
    const game = await pickVisibleGame(ctx);
    const title = `rok2453-${Date.now()}`;
    const since = new Date().toISOString();
    await ctx.api.post(`/admin/settings/games/${game.id}/hide`, {});
    let bodyPassed = false;
    try {
      await assertRefusedAndNothingCreated(ctx, title, game, since);
      bodyPassed = true;
    } finally {
      // A failed unhide leaves a demo game hidden for every later test: fail
      // loudly (without masking the body's own error when it already threw).
      const unhideErr = await cleanup(ctx, title, game.id, since);
      if (unhideErr !== null) {
        console.error("[ROK-2453] unhide failed", unhideErr);
        if (bodyPassed) {
          throw new SmokeAssertionError(
            `ROK-2453 could not unhide game ${String(game.id)}: ${String(unhideErr)}`,
          );
        }
      }
    }
  },
};

export const eventCreateHiddenGameTests: SmokeTest[] = [eventCreateHiddenGame];
