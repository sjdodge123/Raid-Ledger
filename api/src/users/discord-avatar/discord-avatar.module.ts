import { Module } from '@nestjs/common';
import { DiscordAvatarProxyController } from './discord-avatar-proxy.controller';
import { DiscordAvatarRefStore } from './discord-avatar-ref.store';
import { DiscordAvatarSourceService } from './discord-avatar-source.service';
import { DISCORD_AVATAR_IMAGE_LOADER } from './discord-avatar-image.loader';
import { CachedDiscordAvatarImageLoader } from './discord-avatar-image.cache-loader';
import {
  DISCORD_AVATAR_HTTP,
  platformDiscordAvatarHttp,
} from './discord-avatar-fetch';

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
      useClass: CachedDiscordAvatarImageLoader,
    },
    { provide: DISCORD_AVATAR_HTTP, useValue: platformDiscordAvatarHttp },
  ],
  exports: [DiscordAvatarRefStore],
})
export class DiscordAvatarModule {}
