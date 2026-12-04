import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import { AdminGuard } from '../auth/admin.guard';
import { DemoModeGuard } from './demo-mode.guard';
import { AiChatService } from '../plugins/ai/ai-chat/ai-chat.service';
import { AI_CHAT_DISABLED_COPY } from '../plugins/ai/ai-chat/ai-chat.constants';
import { AI_MANIFEST } from '../plugins/ai/ai-manifest';
import { PluginRegistryService } from '../plugins/plugin-host/plugin-registry.service';
import { SettingsService } from '../settings/settings.service';
import { SETTING_KEYS } from '../drizzle/schema';
import {
  AiChatSimulateSchema,
  ExpireAiChatSessionSchema,
  SetAiChatEnabledSchema,
} from './demo-test.schemas';

/** Reply the simulator returns while AI chat is off (feature or plugin). */
function disabledResponse() {
  return {
    content: AI_CHAT_DISABLED_COPY,
    embeds: [],
    components: [],
    rows: [],
  };
}

/**
 * AI Chat test endpoints — DEMO_MODE only (ROK-566).
 * Extracted from DemoTestController to stay under 300-line limit.
 */
@Controller('admin/test')
@SkipThrottle()
@UseGuards(AuthGuard('jwt'), AdminGuard, DemoModeGuard)
export class AiChatTestController {
  constructor(
    private readonly aiChatService: AiChatService,
    private readonly settingsService: SettingsService,
    private readonly plugins: PluginRegistryService,
  ) {}

  @Post('ai-chat-simulate')
  @HttpCode(HttpStatus.OK)
  async aiChatSimulate(@Body() body: unknown) {
    const parsed = this.parseBody(AiChatSimulateSchema, body);
    // Same gate as the live Discord path (AiChatListener, ROK-2354).
    if (!this.plugins.isActive(AI_MANIFEST.id)) return disabledResponse();
    const res = await this.aiChatService.handleInteraction(
      parsed.discordUserId,
      parsed.text,
      parsed.buttonId,
    );
    return res ?? disabledResponse();
  }

  @Post('expire-ai-chat-session')
  @HttpCode(HttpStatus.OK)
  expireAiChatSession(@Body() body: unknown) {
    const parsed = this.parseBody(ExpireAiChatSessionSchema, body);
    this.aiChatService.sessionStore.clear(parsed.discordUserId);
    return { success: true };
  }

  @Post('set-ai-chat-enabled')
  @HttpCode(HttpStatus.OK)
  async setAiChatEnabled(@Body() body: unknown) {
    const parsed = this.parseBody(SetAiChatEnabledSchema, body);
    await this.settingsService.set(
      SETTING_KEYS.AI_CHAT_ENABLED,
      String(parsed.enabled),
    );
    return { success: true };
  }

  private parseBody<T>(schema: z.ZodSchema<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) {
      const messages = result.error.issues
        .map((e) => `${e.path.join('.')}: ${e.message}`)
        .join('; ');
      throw new BadRequestException(`Validation failed: ${messages}`);
    }
    return result.data;
  }
}
