/**
 * ROK-2377: the first free-text message of a fresh ai-chat session must carry
 * the linked RL user id, so the per-user LLM limiter runs on it too.
 */
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '../../../drizzle/schema';
import type { EventsService } from '../../../events/events.service';
import type { UsersService } from '../../../users/users.service';
import type { LlmService } from '../llm.service';
import type { SettingsService } from '../../../settings/settings.service';
import type { IgdbService } from '../../../igdb/igdb.service';
import type { LineupsService } from '../../../lineups/lineups.service';
import type { SchedulingService } from '../../../lineups/scheduling/scheduling.service';
import type { AnalyticsService } from '../../../events/analytics.service';
import { AiChatService } from './ai-chat.service';
import { LLM_FEATURE_TAG } from './ai-chat.constants';

function makeService(linkedUser: { id: number; role: string } | null) {
  const chat = jest.fn().mockResolvedValue({ content: 'no-such-path' });
  const llm = { isPluginActive: () => true, chat } as unknown as LlmService;
  const users = {
    findByDiscordId: jest.fn().mockResolvedValue(linkedUser),
  } as unknown as UsersService;
  const settings = {
    get: jest.fn().mockResolvedValue('true'),
  } as unknown as SettingsService;
  const service = new AiChatService(
    {} as EventsService,
    users,
    llm,
    settings,
    {} as IgdbService,
    {} as LineupsService,
    {} as SchedulingService,
    {} as AnalyticsService,
    {} as PostgresJsDatabase<typeof schema>,
  );
  return { service, chat };
}

describe('AiChatService — free-text LLM classify (ROK-2377)', () => {
  it('passes the linked user id on the first message of a fresh session', async () => {
    const { service, chat } = makeService({ id: 42, role: 'member' });

    await service.handleInteraction(
      'discord-1',
      'what is happening this weekend',
    );

    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledWith(expect.anything(), {
      feature: LLM_FEATURE_TAG,
      userId: 42,
    });
  });

  it('omits the user id for a Discord user with no linked account', async () => {
    const { service, chat } = makeService(null);

    await service.handleInteraction(
      'discord-2',
      'what is happening this weekend',
    );

    expect(chat).toHaveBeenCalledWith(expect.anything(), {
      feature: LLM_FEATURE_TAG,
    });
  });
});
