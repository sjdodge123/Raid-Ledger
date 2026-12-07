import { Test } from '@nestjs/testing';
import { AiChatTestController } from './ai-chat-test.controller';
import { AiChatService } from '../plugins/ai/ai-chat/ai-chat.service';
import { AI_CHAT_DISABLED_COPY } from '../plugins/ai/ai-chat/ai-chat.constants';
import { SettingsService } from '../settings/settings.service';
import { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';
import { AI_MANIFEST } from '../plugins/ai/ai-manifest';

/** ROK-2354: the DEMO_MODE simulator honours the AI plugin gate. */
describe('AiChatTestController — ai-chat-simulate plugin gate', () => {
  let controller: AiChatTestController;
  let handleInteraction: jest.Mock;
  let isActive: jest.Mock;
  const body = { discordUserId: '123456789', text: 'hi' };

  beforeEach(async () => {
    handleInteraction = jest.fn();
    isActive = jest.fn().mockReturnValue(true);
    const module = await Test.createTestingModule({
      controllers: [AiChatTestController],
      providers: [
        { provide: AiChatService, useValue: { handleInteraction } },
        { provide: SettingsService, useValue: { set: jest.fn() } },
        { provide: PluginRegistryService, useValue: { isActive } },
      ],
    }).compile();
    controller = module.get(AiChatTestController);
  });

  it('returns the disabled reply without calling the service while the AI plugin is off', async () => {
    isActive.mockReturnValue(false);
    handleInteraction.mockResolvedValue({ content: 'LLM reply' });
    const res = await controller.aiChatSimulate(body);
    expect(res).toEqual({
      content: AI_CHAT_DISABLED_COPY,
      embeds: [],
      components: [],
      rows: [],
    });
    expect(handleInteraction).not.toHaveBeenCalled();
    expect(isActive).toHaveBeenCalledWith(AI_MANIFEST.id);
  });

  it('passes the service reply through unchanged while the AI plugin is on', async () => {
    const reply = { content: 'Hello', embeds: [], components: [], rows: [] };
    handleInteraction.mockResolvedValue(reply);
    const res = await controller.aiChatSimulate(body);
    expect(res).toBe(reply);
    expect(handleInteraction).toHaveBeenCalledWith(
      '123456789',
      'hi',
      undefined,
    );
  });

  it('keeps the disabled reply when the plugin is on but the service declines', async () => {
    handleInteraction.mockResolvedValue(null);
    const res = await controller.aiChatSimulate(body);
    expect(res).toMatchObject({ content: AI_CHAT_DISABLED_COPY });
    expect(handleInteraction).toHaveBeenCalledTimes(1);
  });
});
