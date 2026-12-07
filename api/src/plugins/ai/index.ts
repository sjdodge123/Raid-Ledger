/**
 * Public entry of the AI plugin for code outside `plugins/ai/` (ROK-2366
 * boundary rule). Core gates AI-owned behaviour on `AI_MANIFEST.id` rather
 * than a copied `'ai'` literal, so a re-slug cannot silently orphan a gate.
 */
export { AI_MANIFEST } from './ai-manifest';
