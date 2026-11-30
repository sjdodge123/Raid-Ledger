import type { Logger } from '@nestjs/common';
import type { LlmService } from '../../../ai/llm.service';
import { llmClassify, summarizeWithLlm } from './llm-helpers';
import { LLM_FEATURE_TAG } from '../ai-chat.constants';

function makeLlm(): { service: LlmService; chat: jest.Mock } {
  const chat = jest.fn().mockResolvedValue({ content: 'events' });
  const service = {
    isPluginActive: () => true,
    chat,
  } as unknown as LlmService;
  return { service, chat };
}

const logger = { warn: jest.fn() } as unknown as Logger;

describe('ai-chat LLM helpers — per-user limiter context (ROK-2377)', () => {
  it('llmClassify passes the linked user id so the per-user limiter runs', async () => {
    const { service, chat } = makeLlm();
    await llmClassify(service, 'what events are on', 42);
    expect(chat).toHaveBeenCalledWith(expect.anything(), {
      feature: LLM_FEATURE_TAG,
      userId: 42,
    });
  });

  it('summarizeWithLlm passes the linked user id so the per-user limiter runs', async () => {
    const { service, chat } = makeLlm();
    await summarizeWithLlm(service, logger, 'data', undefined, 7);
    expect(chat).toHaveBeenCalledWith(expect.anything(), {
      feature: LLM_FEATURE_TAG,
      userId: 7,
    });
  });

  it('omits userId for an unlinked Discord user', async () => {
    const { service, chat } = makeLlm();
    await llmClassify(service, 'what events are on', null);
    expect(chat).toHaveBeenCalledWith(expect.anything(), {
      feature: LLM_FEATURE_TAG,
    });
  });
});
