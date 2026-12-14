/**
 * ROK-2412 / ROK-2415 — the bot announces in the Stream Announcements Channel
 * (an admin setting on Discord → Channels, `PUT /plugins/twitch/admin/
 * stream-announce-channel`; the `stream-announcements` binding is gone) when an
 * opted-in, Twitch-verified player goes live. With no channel set, nothing posts.
 *
 * CI has no Twitch keys and the companion bot can never stream, so the test
 * marks a seeded fixture user's Twitch link verified (ROK-2411 fixture) and
 * emits the went-live event through the DEMO_MODE fixture, which answers only
 * after the announcer finished. From the event down — eligibility, dedupe,
 * the embed and the Discord send — it is the real path.
 *
 * Points the setting at ONE existing non-default, non-pool text channel (never
 * a new channel, ROK-1623) and restores the prior value afterwards. Every title carries a per-run token and the channel is snapshotted
 * before acting, so another run's posts in the shared guild cannot satisfy an
 * assertion. Deterministic polling only — no fixed-delay waits.
 *
 * ROK-2462: the card is `▸ LIVE · Twitch` with one sentence, the stream
 * preview and a `Watch on Twitch ↗` link; went-offline (the DEMO fixture
 * `POST /admin/test/twitch/went-offline`) edits the SAME message to
 * `■ ENDED · Twitch · …`, and a new stream id inside the re-open window flips
 * it back to LIVE instead of posting a second card.
 */
import { pollForEmbed, snapshotMessageIds } from '../../helpers/polling.js';
import { readLastMessages, type SimpleMessage } from '../../helpers/messages.js';
import { SmokeAssertionError } from '../assert.js';
import { assertConditionNeverMet } from '../fixtures.js';
import { seedFixtureUser } from '../fixtures-lfg.js';
import {
  emitTwitchWentLive,
  emitTwitchWentOffline,
  setTwitchVerifiedLink,
  type TwitchWentLive,
} from '../fixtures-twitch.js';
import { nonPoolFixtures } from '../quick-play-bindings.js';
import type { DiscordChannel, SmokeTest, TestContext } from '../types.js';

/** ROK-2415: the single go-live channel setting (admin, twitch plugin). */
const STREAM_CHANNEL_PATH = '/plugins/twitch/admin/stream-announce-channel';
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

/** The current Stream Announcements Channel (null when unset). */
async function getStreamChannel(ctx: TestContext): Promise<string | null> {
  const body = await ctx.api.get<{ channelId?: unknown }>(STREAM_CHANNEL_PATH);
  return typeof body.channelId === 'string' ? body.channelId : null;
}

/** Set (or clear, with null) the Stream Announcements Channel. */
async function setStreamChannel(ctx: TestContext, channelId: string | null): Promise<void> {
  await ctx.api.put(STREAM_CHANNEL_PATH, { channelId });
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

const LIVE_AUTHOR = '▸ LIVE · Twitch';
const ENDED_AUTHOR = '■ ENDED · Twitch';
const WATCH_LABEL = 'Watch on Twitch ↗';

/** (b) exactly one LIVE card: title, Twitch URL, sentence, preview, Watch link. */
async function assertAnnounced(
  ctx: TestContext,
  channel: DiscordChannel,
  before: Set<string>,
  live: TwitchWentLive,
): Promise<SimpleMessage> {
  const msg = await pollForEmbed(
    channel.id,
    (m) => m.embeds.some((e) => e.title === live.title),
    ctx.config.timeoutMs,
    { excludeIds: before },
  );
  const embed = msg.embeds.find((e) => e.title === live.title);
  const url = `https://www.twitch.tv/${live.login}`;
  const watch = msg.components.find((c) => c.label === WATCH_LABEL);
  const problems = [
    embed?.url === url ? null : `url ${String(embed?.url)} !== ${url}`,
    embed?.author === LIVE_AUTHOR ? null : `author ${String(embed?.author)} !== ${LIVE_AUTHOR}`,
    embed?.description?.includes(`is streaming **${live.gameName}**`) ? null : 'sentence lacks "is streaming <game>"',
    embed?.fields.length === 0 ? null : 'card still has fields (the Game field is gone)',
    embed?.image?.includes(`live_user_${live.login}-`) ? null : `no stream preview: ${String(embed?.image)}`,
    watch?.url === url ? null : `no "${WATCH_LABEL}" link to ${url}`,
    msg.content === '' ? null : `message has content (could ping): ${JSON.stringify(msg.content)}`,
  ].filter((p): p is string => p !== null);
  const count = (await postsTitled(channel.id, before, live.title)).length;
  if (count !== 1) problems.push(`expected ONE announcement, found ${String(count)}`);
  if (problems.length > 0) {
    throw new SmokeAssertionError(
      `(b) go-live card in #${channel.name}: ${problems.join('; ')} — ${JSON.stringify(embed)}`,
    );
  }
  return msg;
}

/** (f) went-offline edits message `id` to ENDED: no preview, no button. */
async function assertEnded(ctx: TestContext, channel: DiscordChannel, id: string): Promise<void> {
  const msg = await pollForEmbed(
    channel.id,
    (m) => m.id === id && m.embeds.some((e) => e.author?.startsWith(ENDED_AUTHOR) === true),
    ctx.config.timeoutMs,
  );
  const embed = msg.embeds[0];
  const problems = [
    embed?.description?.includes('was streaming') ? null : 'sentence is not past tense',
    embed?.image ? `preview still shown: ${embed.image}` : null,
    msg.components.length === 0 ? null : 'the Watch button is still there',
  ].filter((p): p is string => p !== null);
  if (problems.length > 0) {
    throw new SmokeAssertionError(
      `(f) ENDED card in #${channel.name}: ${problems.join('; ')} — ${JSON.stringify(embed)}`,
    );
  }
}

/** (g) a new stream id inside the window re-opens message `id`: LIVE again, no second post. */
async function assertReopened(
  ctx: TestContext,
  channel: DiscordChannel,
  before: Set<string>,
  id: string,
  restart: TwitchWentLive,
): Promise<void> {
  await pollForEmbed(
    channel.id,
    (m) => m.id === id && m.embeds.some((e) => e.author === LIVE_AUTHOR && e.title === restart.title),
    ctx.config.timeoutMs,
  );
  const posts = await postsTitled(channel.id, before, restart.title);
  if (posts.length !== 1 || posts[0]?.id !== id) {
    throw new SmokeAssertionError(
      `(g) restart must reuse message ${id} in #${channel.name}; found ${JSON.stringify(posts.map((p) => p.id))}`,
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
  // The verified-link fixture installs + activates the twitch plugin. The
  // channel route sits behind PluginActiveGuard (403 while the plugin is off),
  // so this MUST run before the setting is read or written.
  await setTwitchVerifiedLink(ctx.api, { ...link, announceOptIn: true });
  try {
    await withStreamChannel(ctx, channel, async () => {
      await announceThenRefuse(ctx, channel, link, run);
      await setTwitchVerifiedLink(ctx.api, { ...link, announceOptIn: true });
      await clearedChannelPostsNothing(ctx, channel, link, run);
    });
  } finally {
    // Leave the fixture user unverified (ROK-2411 route; opt-in goes false too).
    await user.api
      .delete('/plugins/twitch/stream-links/me/twitch/verification')
      .catch(() => {});
  }
}

/**
 * (a) point the Stream Announcements Channel at `channel` for `body`, then put
 * back whatever the instance had before (null clears it).
 */
async function withStreamChannel(
  ctx: TestContext,
  channel: DiscordChannel,
  body: () => Promise<void>,
): Promise<void> {
  const prior = await getStreamChannel(ctx);
  try {
    await setStreamChannel(ctx, channel.id);
    if ((await getStreamChannel(ctx)) !== channel.id) {
      throw new SmokeAssertionError(`(a) Stream Announcements Channel did not save #${channel.name}`);
    }
    await body();
  } finally {
    await setStreamChannel(ctx, prior).catch(() => {});
  }
}

/** Steps (b)–(d), (f), (g): announce once, dedupe, end, re-open, refuse after opt-out. */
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
  const card = await assertAnnounced(ctx, channel, before, live);

  await emitTwitchWentLive(ctx.api, live);
  await assertNoMore(channel, before, live.title, 1, '(c) same stream id announced twice');

  await emitTwitchWentOffline(ctx.api, live);
  await assertEnded(ctx, channel, card.id);
  const restart = { ...live, streamId: randomDigits(14), title: `ROK-2462 smoke restart ${run}` };
  await emitTwitchWentLive(ctx.api, restart);
  await assertReopened(ctx, channel, before, card.id, restart);

  await setTwitchVerifiedLink(ctx.api, { ...link, announceOptIn: false });
  const optedOut = { ...live, streamId: randomDigits(14), title: `ROK-2412 smoke opted-out ${run}` };
  await emitTwitchWentLive(ctx.api, optedOut);
  await assertNoMore(channel, before, optedOut.title, 0, '(d) opted-out player announced');
}

/** (e) channel cleared → an opted-in, verified go-live posts nothing. */
async function clearedChannelPostsNothing(
  ctx: TestContext,
  channel: DiscordChannel,
  link: Pick<TwitchWentLive, 'userId' | 'twitchUserId' | 'login'>,
  run: string,
): Promise<void> {
  await setStreamChannel(ctx, null);
  const before = await snapshotMessageIds(channel.id);
  const live: TwitchWentLive = {
    ...link,
    displayName: `RLSmoke${run}`,
    streamId: randomDigits(14),
    startedAt: new Date().toISOString(),
    title: `ROK-2415 smoke no-channel ${run}`,
    gameName: 'Smoke Test Game',
  };
  await emitTwitchWentLive(ctx.api, live);
  await assertNoMore(channel, before, live.title, 0, '(e) announced with no channel set');
}

const streamAnnounce: SmokeTest = {
  name: 'ROK-2415/ROK-2462: go-live card posts once, ends and re-opens in the Stream Announcements Channel',
  category: 'embed',
  // Serial: it posts into a shared non-pool text channel that parallel tests
  // may watch, and it changes the instance-wide Stream Announcements Channel.
  serial: true,
  async run(ctx) {
    await runStreamAnnounce(ctx, await pickChannel(ctx));
  },
};

export const streamAnnounceTests: SmokeTest[] = [streamAnnounce];
