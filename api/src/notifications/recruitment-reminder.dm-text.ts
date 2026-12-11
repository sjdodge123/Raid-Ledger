import type { EligibleEvent } from './recruitment-reminder.helpers';
import {
  DISCORD_MESSAGE_KEY,
  buildLiteralDmMessage,
} from './notification-embed.discord-text';

/**
 * The recruitment DM text (backlog L2859): the stored in-app `message` raw,
 * and a payload carrying the Discord copy with the game name and event title
 * markdown-escaped and link-neutralised.
 */
export function recruitmentDmText(
  event: Pick<EligibleEvent, 'gameName' | 'title'>,
  eventDate: string,
  signupSummary: string,
): { message: string; dmPayload: Record<string, string> } {
  const { message, discordMessage } = buildLiteralDmMessage(
    (esc) =>
      `Spots available for ${esc.text(event.gameName)}: ${esc.text(event.title)} on ${eventDate}. ${signupSummary} — sign up now!`,
  );
  return { message, dmPayload: { [DISCORD_MESSAGE_KEY]: discordMessage } };
}
