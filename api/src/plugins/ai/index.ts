/**
 * The AI plugin's public surface (ROK-2399). Code outside `plugins/ai/`
 * imports from here only (`rl-plugin-boundary/deep-import`, ROK-2366).
 * Leaf constants and helpers come first and Nest modules last, so a caller
 * that re-enters this barrel through an import cycle still sees the leaves.
 */
export { AI_MANIFEST } from './ai-manifest';
export { AI_SUGGESTIONS_PREGEN_QUEUE } from './ai-suggestions/pre-gen.queue';
export { AI_CHAT_DISABLED_COPY } from './ai-chat/ai-chat.constants';
export {
  AiSuggestionsCacheInvalidator,
  upsertSuggestion,
} from './ai-suggestions/cache.helpers';
export { resolveVoterScope } from './ai-suggestions/voter-scope.helpers';
export { loadApprovedDynamicRows } from './discovery-categories/discovery-categories.discover.helpers';
export { AiChatService } from './ai-chat/ai-chat.service';
export { AiModule } from './ai.module';
export { AiChatModule } from './ai-chat/ai-chat.module';
export { DiscoveryCategoriesModule } from './discovery-categories/discovery-categories.module';
export { AiSuggestionsModule } from './ai-suggestions/ai-suggestions.module';
