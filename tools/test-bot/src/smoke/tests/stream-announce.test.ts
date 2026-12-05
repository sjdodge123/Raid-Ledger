/**
 * ROK-2412 — the bot announces in a bound `stream-announcements` channel when
 * an opted-in, Twitch-verified player goes live.
 *
 * CI has no Twitch keys and the companion bot can never stream, so the test
 * marks a seeded fixture user's Twitch link verified (ROK-2411 fixture) and
 * emits the went-live event through the DEMO_MODE fixture, which answers only
 * after the announcer finished. From the event down — eligibility, dedupe,
 * the embed and the Discord send — it is the real path.
 *
 * Binds ONE existing non-default, non-pool text channel (never a new channel,
 * ROK-1623). Every title carries a per-run token and the channel is snapshotted
 * before acting, so another run's posts in the shared guild cannot satisfy an
 * assertion. Deterministic polling only — no fixed-delay waits.
 */
import { pollForEmbed, snapshotMessageIds } from '../../helpers/polling.js';
import { readLastMessages, type SimpleMessage } from '../../helpers/messages.js';
import { SmokeAssertionError } from '../assert.js';
import { assertConditionNeverMet, createBinding, deleteBinding } from '../fixtures.js';
import { seedFixtureUser } from '../fixtures-lfg.js';
import {
  emitTwitchWentLive,
  setTwitchVerifiedLink,
  type TwitchWentLive,
} from '../fixtures-twitch.js';
import { listBindings, nonPoolFixtures } from '../quick-play-bindings.js';
import type { DiscordChannel, SmokeTest, TestContext } from '../types.js';

const STREAM_PURPOSE = 'stream-announcements';
/** Fixture slot no other smoke uses (3..7 are taken). */
const FIXTURE_SLOT = 8;
/** The fixture answers after the send, so a short window is enough. */
const NEVER_WINDOW_MS = 15_000;

/** Digits only, unique per run (the verified-link fixture refuses a held id). */
function randomDigits(n: number): string {
  let out = String(1 + Math.floor(Math.random() * 9));
  while (out.length < n) out += String(Math.floor(Math.random() * 10));
  return out;
}

/** Drop every stream-announcements row — a crashed earlier run, or teardown. */
async function sweepStreamBindings(ctx: TestContext): Promise<void> {
  for (const row of await listBindings(ctx.api)) {
    if (row.bindingPurpose === STREAM_PURPOSE) await deleteBinding(ctx.api, row.id);
  }
}

/** The first candidate text channel of the Quick Play smokes' set. */
async function pickChannel(ctx: TestContext): Promise<DiscordChannel> {
  const { texts } = await nonPoolFixtures(ctx);
  const channel = texts[0];
  if (!channel) {
    throw new SmokeAssertionError(
      'ROK-2412 needs one non-default, non-pool text channel; got none',
    );
  }
  return channel;
}

/** New messages (not in `before`) carrying an embed titled `title`. */
async function postsTitled(
  channelId: string,
  before: Set<string>,
  title: string,
): Promise<SimpleMessage[]> {
  const msgs = await readLastMessages(channelId, 25);
  return msgs.filter(
    (m) => !before.has(m.id) && m.embeds.some((e) => e.title === title),
  );
}

/** (b) exactly one embed: title, Twitch URL, Game field, display name. */
async function assertAnnounced(
  ctx: TestContext,
  channel: DiscordChannel,
  before: Set<string>,
  live: TwitchWentLive,
): Promise<void> {
  const msg = await pollForEmbed(
    channel.id,
    (m) => m.embeds.some((e) => e.title === live.title),
    ctx.config.timeoutMs,
    { excludeIds: before },
  );
  const embed = msg.embeds.find((e) => e.title === live.title);
  const url = `https://www.twitch.tv/${live.login}`;
  const problems = [
    embed?.url === url ? null : `url ${String(embed?.url)} !== ${url}`,
    embed?.fields.some((f) => f.name === 'Game') ? null : 'no "Game" field',
    embed?.description?.includes(live.displayName) ? null : 'description lacks the display name',
    msg.content === '' ? null : `message has content (could ping): ${JSON.stringify(msg.content)}`,
  ].filter((p): p is string => p !== null);
  const count = (await postsTitled(channel.id, before, live.title)).length;
  if (count !== 1) problems.push(`expected ONE announcement, found ${String(count)}`);
  if (problems.length > 0) {
    throw new SmokeAssertionError(
      `(b) go-live embed in #${channel.name}: ${problems.join('; ')} — ${JSON.stringify(embed)}`,
    );
  }
}

/** (c)/(d) no new embed titled `title` beyond `allowed` within the window. */
function assertNoMore(
  channel: DiscordChannel,
  before: Set<string>,
  title: string,
  allowed: number,
  label: string,
): Promise<void> {
  return assertConditionNeverMet(
    async () => (await postsTitled(channel.id, before, title)).length > allowed,
    NEVER_WINDOW_MS,
    `${label}: unexpected announcement "${title}" in #${channel.name}`,
  );
}

async function runStreamAnnounce(ctx: TestContext, channel: DiscordChannel): Promise<void> {
  const user = await seedFixtureUser(ctx.api, 3, FIXTURE_SLOT);
  const run = randomDigits(8);
  const link = {
    userId: user.userId,
    twitchUserId: randomDigits(12),
    login: `rlsmoke_${run}`,
  };
  await setTwitchVerifiedLink(ctx.api, { ...link, announceOptIn: true });
  try {
    await announceThenRefuse(ctx, channel, link, run);
  } finally {
    // Leave the fixture user unverified (ROK-2411 route; opt-in goes false too).
    await user.api
      .delete('/plugins/twitch/stream-links/me/twitch/verification')
      .catch(() => {});
  }
}

/** Steps (b)–(d): announce once, dedupe the same stream, refuse after opt-out. */
async function announceThenRefuse(
  ctx: TestContext,
  channel: DiscordChannel,
  link: Pick<TwitchWentLive, 'userId' | 'twitchUserId' | 'login'>,
  run: string,
): Promise<void> {
  const live: TwitchWentLive = {
    ...link,
    displayName: `RLSmoke${run}`,
    streamId: randomDigits(14),
    startedAt: new Date().toISOString(),
    title: `ROK-2412 smoke go-live ${run}`,
    gameName: 'Smoke Test Game',
  };
  const before = await snapshotMessageIds(channel.id);
  await emitTwitchWentLive(ctx.api, live);
  await assertAnnounced(ctx, channel, before, live);

  await emitTwitchWentLive(ctx.api, live);
  await assertNoMore(channel, before, live.title, 1, '(c) same stream id announced twice');

  await setTwitchVerifiedLink(ctx.api, { ...link, announceOptIn: false });
  const optedOut = { ...live, streamId: randomDigits(14), title: `ROK-2412 smoke opted-out ${run}` };
  await emitTwitchWentLive(ctx.api, optedOut);
  await assertNoMore(channel, before, optedOut.title, 0, '(d) opted-out player announced');
}

const streamAnnounce: SmokeTest = {
  name: 'ROK-2412: go-live announcement posts once in the stream-announcements channel',
  category: 'embed',
  // Serial: it posts into a shared non-pool text channel that parallel tests
  // may watch, and it sweeps every stream-announcements row.
  serial: true,
  async run(ctx) {
    const channel = await pickChannel(ctx);
    await sweepStreamBindings(ctx);
    try {
      await createBinding(ctx.api, {
        channelId: channel.id,
        channelType: 'text',
        purpose: STREAM_PURPOSE,
      });
      await runStreamAnnounce(ctx, channel);
    } finally {
      // Ids come from the API, so a half-run test still cleans up.
      await sweepStreamBindings(ctx).catch(() => {});
    }
  },
};

export const streamAnnounceTests: SmokeTest[] = [streamAnnounce];
