/**
 * ROK-2354 — the AI chat DM and `ai:*` button handlers are AI-plugin
 * behaviours: while the `ai` plugin is off a DM is ignored and a press gets
 * the ephemeral "disabled" reply, with no AiChatService (LLM/DB) call.
 * With the plugin on both paths are unchanged.
 */
import { Test } from '@nestjs/testing';
import type { ButtonInteraction, Message } from 'discord.js';
import { AiChatListener } from './ai-chat.listener';
import { AI_CHAT_DISABLED_COPY } from './ai-chat.constants';
import { AiChatService, type AiChatResponse } from './ai-chat.service';
import { DiscordBotClientService } from '../../../discord-bot/discord-bot-client.service';
import { PluginRegistryService } from '../../plugin-host/plugin-registry.service';

const RESPONSE: AiChatResponse = {
  content: 'Hello',
  embeds: [],
  components: [],
  rows: [],
};

function dm(): { msg: Message; reply: jest.Mock } {
  const reply = jest.fn().mockResolvedValue(undefined);
  const msg = {
    author: { id: 'u1', bot: false },
    content: 'what events are on?',
    reply,
  } as unknown as Message;
  return { msg, reply };
}

function press(): {
  interaction: ButtonInteraction;
  deferReply: jest.Mock;
  editReply: jest.Mock;
} {
  const deferReply = jest.fn().mockResolvedValue(undefined);
  const editReply = jest.fn().mockResolvedValue(undefined);
  const interaction = {
    customId: 'ai:events',
    user: { id: 'u1' },
    deferReply,
    editReply,
  } as unknown as ButtonInteraction;
  return { interaction, deferReply, editReply };
}

describe('AiChatListener — AI plugin gate (ROK-2354)', () => {
  let listener: AiChatListener;
  let plugins: { isActive: jest.Mock };
  let chat: { handleInteraction: jest.Mock };

  beforeEach(async () => {
    plugins = { isActive: jest.fn().mockReturnValue(true) };
    chat = { handleInteraction: jest.fn().mockResolvedValue(RESPONSE) };
    const module = await Test.createTestingModule({
      providers: [
        AiChatListener,
        {
          provide: DiscordBotClientService,
          useValue: { getClient: jest.fn() },
        },
        { provide: AiChatService, useValue: chat },
        { provide: PluginRegistryService, useValue: plugins },
      ],
    }).compile();
    listener = module.get(AiChatListener);
  });

  /** ROK-2399: attach through the binding and return the bound callbacks. */
  function bound(): Map<string, (arg: unknown) => void> {
    const on = jest.fn();
    const client = { on, removeListener: jest.fn() };
    const clientService = { getClient: () => client };
    Reflect.set(listener, 'clientService', clientService);
    listener.onBotConnected();
    return new Map(
      on.mock.calls.map((c: unknown[]) => [
        String(c[0]),
        c[1] as (arg: unknown) => void,
      ]),
    );
  }

  it('ROK-2399: the bound messageCreate callback stays silent while the AI plugin is off', async () => {
    plugins.isActive.mockReturnValue(false);
    const { msg, reply } = dm();
    Reflect.set(msg, 'channel', { isDMBased: () => true });
    const onMessage = bound().get('messageCreate');
    expect(onMessage).toBeDefined();
    onMessage?.(msg);
    await new Promise((r) => setImmediate(r));
    expect(plugins.isActive).toHaveBeenCalledWith('ai');
    expect(chat.handleInteraction).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it('ROK-2399: the bound interactionCreate callback refuses an ai:* press while the AI plugin is off', async () => {
    plugins.isActive.mockReturnValue(false);
    const { interaction, editReply } = press();
    Reflect.set(interaction, 'isButton', () => true);
    const onInteraction = bound().get('interactionCreate');
    expect(onInteraction).toBeDefined();
    onInteraction?.(interaction);
    await new Promise((r) => setImmediate(r));
    expect(chat.handleInteraction).not.toHaveBeenCalled();
    expect(editReply).toHaveBeenCalledWith({ content: AI_CHAT_DISABLED_COPY });
  });

  it('ignores a DM (no chat call, no reply) while the AI plugin is off', async () => {
    plugins.isActive.mockReturnValue(false);
    const { msg, reply } = dm();
    await listener.handleDm(msg);
    expect(plugins.isActive).toHaveBeenCalledWith('ai');
    expect(chat.handleInteraction).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it('answers a DM as before while the AI plugin is on', async () => {
    const { msg, reply } = dm();
    await listener.handleDm(msg);
    expect(chat.handleInteraction).toHaveBeenCalledWith(
      'u1',
      'what events are on?',
    );
    expect(reply).toHaveBeenCalledWith({ content: 'Hello' });
  });

  it('refuses a button press ephemerally with no chat call while the AI plugin is off', async () => {
    plugins.isActive.mockReturnValue(false);
    const { interaction, deferReply, editReply } = press();
    await listener.handleButton(interaction);
    expect(deferReply).toHaveBeenCalledWith({ ephemeral: true });
    expect(chat.handleInteraction).not.toHaveBeenCalled();
    expect(editReply).toHaveBeenCalledWith({ content: AI_CHAT_DISABLED_COPY });
  });

  it('answers a button press as before while the AI plugin is on', async () => {
    const { interaction, editReply } = press();
    await listener.handleButton(interaction);
    expect(chat.handleInteraction).toHaveBeenCalledWith(
      'u1',
      undefined,
      'ai:events',
    );
    expect(editReply).toHaveBeenCalledWith({ content: 'Hello' });
  });
});
