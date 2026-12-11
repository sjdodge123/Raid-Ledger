import { Module } from '@nestjs/common';
import { DiscordAvatarProxyController } from './discord-avatar-proxy.controller';
import { DiscordAvatarRefStore } from './discord-avatar-ref.store';
import { DiscordAvatarSourceService } from './discord-avatar-source.service';
import {
  DISCORD_AVATAR_IMAGE_LOADER,
  UnavailableDiscordAvatarImageLoader,
} from './discord-avatar-image.loader';

/**
 * ROK-2420 S1 — Discord avatar proxy. Exports the ref store so producers
 * (S6a channel mirror) can mint `r/` URLs; `u/` URLs are minted by the pure
 * `memberDiscordAvatarUrl` helper and need no injection.
 */
@Module({
  controllers: [DiscordAvatarProxyController],
  providers: [
    DiscordAvatarRefStore,
    DiscordAvatarSourceService,
    {
      provide: DISCORD_AVATAR_IMAGE_LOADER,
      useClass: UnavailableDiscordAvatarImageLoader,
    },
  ],
  exports: [DiscordAvatarRefStore],
})
export class DiscordAvatarModule {}
