/**
 * ROK-2415 — `GET/PUT /plugins/twitch/admin/stream-announce-channel`: the
 * admin's Stream Announcements Channel (Admin → Discord → Channels). Admin
 * only, behind the twitch plugin (403 while it is off). PUT `{ channelId:
 * null }` turns go-live posts off. The id is not checked against the guild
 * (lineup precedent): a stale id fails at send time and is logged.
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  StreamAnnounceChannelUpdateSchema,
  type StreamAnnounceChannelResponseDto,
} from '@raid-ledger/contract';
import { AdminGuard } from '../../../auth/admin.guard';
import { handleValidationError } from '../../../common/validation.util';
import { SettingsService } from '../../../settings/settings.service';
import {
  PluginActiveGuard,
  RequirePlugin,
} from '../../plugin-host/plugin-active.guard';
import { TWITCH_PLUGIN_ID } from '../twitch.constants';
import {
  getStreamAnnounceChannel,
  setStreamAnnounceChannel,
} from './stream-announce-channel.helpers';

@Controller('plugins/twitch/admin')
@UseGuards(AuthGuard('jwt'), AdminGuard, PluginActiveGuard)
@RequirePlugin(TWITCH_PLUGIN_ID)
export class StreamAnnounceChannelController {
  private readonly logger = new Logger(StreamAnnounceChannelController.name);

  constructor(private readonly settings: SettingsService) {}

  @Get('stream-announce-channel')
  async getChannel(): Promise<StreamAnnounceChannelResponseDto> {
    return { channelId: await getStreamAnnounceChannel(this.settings) };
  }

  @Put('stream-announce-channel')
  @HttpCode(HttpStatus.OK)
  async setChannel(
    @Body() body: unknown,
  ): Promise<{ success: true; channelId: string | null }> {
    try {
      const { channelId } = StreamAnnounceChannelUpdateSchema.parse(body);
      await setStreamAnnounceChannel(this.settings, channelId);
      this.logger.log(
        channelId === null
          ? 'Stream announcements channel cleared via admin UI'
          : 'Stream announcements channel updated via admin UI',
      );
      return { success: true, channelId };
    } catch (error) {
      handleValidationError(error);
    }
  }
}
