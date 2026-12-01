import { Global, Module, forwardRef } from '@nestjs/common';
import { DiscordBotModule } from '../discord-bot.module';
import { OwnerDiscordNamesService } from './owner-discord-names.service';

/**
 * ROK-2387 — global so every plugin's hub service can inject
 * `OwnerDiscordNamesService` without importing the whole bot module.
 */
@Global()
@Module({
  imports: [forwardRef(() => DiscordBotModule)],
  providers: [OwnerDiscordNamesService],
  exports: [OwnerDiscordNamesService],
})
export class OwnerDiscordNamesModule {}
