/**
 * ROK-2435 — a Confirm / Tentative press on an out-of-date reschedule DM.
 *
 * The reschedule DM's embed timestamp is the start time it announced
 * (`DiscordNotificationEmbedService.resolveTimestamp` stamps
 * `payload.newStartTime`, ROK-545). When the event has moved since — another
 * reschedule, a delay (whose DM has no buttons), an edit — the press is
 * refused: the member is answering a time that no longer exists. The reply
 * names the CURRENT start and links the event page, never "the newest
 * reschedule message" (there may be none). A DM whose embed carries no
 * readable timestamp keeps today's behaviour.
 */
import type { ButtonInteraction } from 'discord.js';
import { eventPageUrl } from '../../calendar-sync/write/calendar-write-copy.helpers';
import type { CharacterImportSettings } from '../utils/character-import-link.helpers';
import type { RescheduleEventRow } from './reschedule-response.helpers';

type StaleDmEvent = Pick<RescheduleEventRow, 'id' | 'duration'>;

/**
 * The refusal text: the event's current start as a Discord timestamp, plus
 * the event page link when a trusted client URL is configured (ROK-1627).
 */
export function buildStaleRescheduleDmReply(
  currentStart: Date,
  eventUrl: string | null,
): string {
  const unix = Math.floor(currentStart.getTime() / 1000);
  const where = eventUrl
    ? `on the event page instead: ${eventUrl}`
    : 'on the event page instead.';
  return `This message is out of date: the event now starts <t:${unix}:F>. Please respond ${where}`;
}

/** The start time a reschedule DM announced, or null when it carries none. */
export function announcedStartOf(
  message: Pick<ButtonInteraction['message'], 'embeds'> | null | undefined,
): Date | null {
  const stamp = message?.embeds?.[0]?.timestamp;
  if (!stamp) return null;
  const at = new Date(stamp);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** True when the DM announced a start other than the event's current one. */
export function isStaleRescheduleDm(
  announced: Date | null,
  event: Pick<RescheduleEventRow, 'duration'>,
): boolean {
  if (!announced) return false;
  const toSecond = (d: Date): number => Math.floor(d.getTime() / 1000);
  return toSecond(announced) !== toSecond(event.duration[0]);
}

/** Tell a Confirm/Tentative press its DM is out of date; true when it was. */
export async function replyIfStaleRescheduleDm(
  i: ButtonInteraction,
  event: StaleDmEvent,
  settings: CharacterImportSettings,
): Promise<boolean> {
  if (!isStaleRescheduleDm(announcedStartOf(i.message), event)) return false;
  const clientUrl = await settings.getTrustedClientUrl();
  const url = clientUrl ? eventPageUrl(clientUrl, event.id) : null;
  const content = buildStaleRescheduleDmReply(event.duration[0], url);
  await i.editReply({ content });
  return true;
}
