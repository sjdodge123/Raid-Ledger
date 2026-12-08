/**
 * ROK-2435 — a Confirm / Tentative press on an out-of-date reschedule DM.
 *
 * The reschedule DM's embed timestamp is the start time it announced
 * (`DiscordNotificationEmbedService.resolveTimestamp` stamps
 * `payload.newStartTime`, ROK-545). When the event has moved again since, the
 * press is refused: the member is answering a time that no longer exists.
 * A DM whose embed carries no readable timestamp keeps today's behaviour.
 */
import type { ButtonInteraction } from 'discord.js';
import type { RescheduleEventRow } from './reschedule-response.helpers';

export const RESCHEDULE_STALE_DM_REPLY =
  'This reschedule message is out of date: the event has been moved again since it was sent. Please respond from the newest reschedule message instead.';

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
  const toSecond = (d: Date) => Math.floor(d.getTime() / 1000);
  return toSecond(announced) !== toSecond(event.duration[0]);
}

/** Tell a Confirm/Tentative press its DM is out of date; true when it was. */
export async function replyIfStaleRescheduleDm(
  i: ButtonInteraction,
  event: Pick<RescheduleEventRow, 'duration'>,
): Promise<boolean> {
  if (!isStaleRescheduleDm(announcedStartOf(i.message), event)) return false;
  await i.editReply({ content: RESCHEDULE_STALE_DM_REPLY });
  return true;
}
