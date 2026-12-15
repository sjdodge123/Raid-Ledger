// Regenerates packages/contract/companion/envelope/v1/schema.json,
// companion/bg3-save/v1/schema.json, companion/bg3-screenshot/v1/schema.json,
// companion/wow-ledgerlink/v1/schema.json, companion/wow-addon-errors/v1/schema.json and
// companion/device-link/v1/schema.json, companion/dev-bridge/v1/schema.json and
// companion/dev-bridge/v1/allowlist.json and companion/ledgerlink-inbox/v1/schema.json
// from the Zod source of truth (ROK-1954, ROK-1955, ROK-1964, ROK-2055, ROK-2099,
// ROK-2460).
// Build dist first:
//   npm run build -w packages/contract && node packages/contract/scripts/gen-companion-schemas.mjs
// The api jest drift guard (api/src/companion/companion-contract.spec.ts) and,
// for dev-bridge and ledgerlink-inbox, src/__tests__/companion-dev-bridge-contract.spec.ts
// and src/__tests__/companion-ledgerlink-inbox-contract.spec.ts fail on
// any difference.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    BG3_SAVE_CONTRACT_VERSION,
    BG3_SCREENSHOT_CONTRACT_VERSION,
    COMPANION_DEVICE_LINK_CONTRACT_VERSION,
    COMPANION_ENVELOPE_VERSION,
    DEV_BRIDGE_CONTRACT_VERSION,
    LEDGERLINK_INBOX_CONTRACT_ID,
    LEDGERLINK_INBOX_CONTRACT_VERSION,
    serializeLedgerlinkInboxJsonSchema,
    serializeDevBridgeAllowlist,
    serializeDevBridgeJsonSchema,
    serializeBg3SaveJsonSchema,
    serializeBg3ScreenshotJsonSchema,
    serializeCompanionDeviceLinkJsonSchema,
    serializeCompanionEnvelopeJsonSchema,
    serializeWowAddonErrorsJsonSchema,
    serializeWowLedgerlinkJsonSchema,
    WOW_ADDON_ERRORS_CONTRACT_VERSION,
    WOW_LEDGERLINK_CONTRACT_VERSION,
} from '../dist/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'companion');
const outputs = [
    [join(root, 'envelope', `v${COMPANION_ENVELOPE_VERSION}`, 'schema.json'), serializeCompanionEnvelopeJsonSchema()],
    [join(root, 'bg3-save', `v${BG3_SAVE_CONTRACT_VERSION}`, 'schema.json'), serializeBg3SaveJsonSchema()],
    [join(root, 'bg3-screenshot', `v${BG3_SCREENSHOT_CONTRACT_VERSION}`, 'schema.json'), serializeBg3ScreenshotJsonSchema()],
    [join(root, 'wow-ledgerlink', `v${WOW_LEDGERLINK_CONTRACT_VERSION}`, 'schema.json'), serializeWowLedgerlinkJsonSchema()],
    [join(root, 'wow-addon-errors', `v${WOW_ADDON_ERRORS_CONTRACT_VERSION}`, 'schema.json'), serializeWowAddonErrorsJsonSchema()],
    [
        join(root, 'device-link', `v${COMPANION_DEVICE_LINK_CONTRACT_VERSION}`, 'schema.json'),
        serializeCompanionDeviceLinkJsonSchema(),
    ],
    [join(root, 'dev-bridge', `v${DEV_BRIDGE_CONTRACT_VERSION}`, 'schema.json'), serializeDevBridgeJsonSchema()],
    [join(root, 'dev-bridge', `v${DEV_BRIDGE_CONTRACT_VERSION}`, 'allowlist.json'), serializeDevBridgeAllowlist()],
    [
        join(root, LEDGERLINK_INBOX_CONTRACT_ID, `v${LEDGERLINK_INBOX_CONTRACT_VERSION}`, 'schema.json'),
        serializeLedgerlinkInboxJsonSchema(),
    ],
];
for (const [out, body] of outputs) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, body);
    console.log(`wrote ${out}`);
}
