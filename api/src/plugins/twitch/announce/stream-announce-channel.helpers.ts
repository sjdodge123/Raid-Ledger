/**
 * ROK-2415 — the Stream Announcements Channel setting: the one Discord text
 * channel the bot posts go-live embeds in. Unset ⇒ no posts (no fallback).
 */
import { SETTING_KEYS } from '../../../drizzle/schema/app-settings';
import type { SettingsCore } from '../../../settings/settings-bot.helpers';

/** The chosen channel id, or null when go-live posts are off. */
export async function getStreamAnnounceChannel(
  svc: SettingsCore,
): Promise<string | null> {
  return svc.get(SETTING_KEYS.DISCORD_BOT_STREAM_ANNOUNCE_CHANNEL);
}

/** Store the channel id; `null` deletes the key (posts off). */
export async function setStreamAnnounceChannel(
  svc: SettingsCore,
  channelId: string | null,
): Promise<void> {
  if (channelId === null) {
    await svc.delete(SETTING_KEYS.DISCORD_BOT_STREAM_ANNOUNCE_CHANNEL);
    return;
  }
  await svc.set(SETTING_KEYS.DISCORD_BOT_STREAM_ANNOUNCE_CHANNEL, channelId);
}
