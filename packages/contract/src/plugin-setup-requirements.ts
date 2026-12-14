/**
 * ROK-1969 §3.5 — the setup each plugin needs today, as declared on main.
 * Spread into `HUB_PLUGIN_MANIFESTS` (`plugin-hub-manifests.ts`). Names what
 * is needed and where it goes; never a secret value. A `check` id is what the
 * api reports met/unmet for on `PluginInfo.setupStatus`.
 */
import type { PluginSetup } from './plugin-setup.schema.js';

const VALHEIM_MOD_REPO = 'https://github.com/Raid-Ledger-Plugins/rl-valheim-link';
const VALHEIM_MOD_CFG = 'BepInEx/config/RaidLedger.ValheimLink.cfg';

/**
 * ROK-1953 D7 — Core works without either; the shared Steam cards
 * (Achievement race, Playtime) on game hubs need both.
 */
export const CORE_SETUP = {
  requirements: [
    {
      id: 'steam-api-key',
      kind: 'admin_setting',
      title: 'Steam Web API key',
      instructions:
        '1. Get a key at https://steamcommunity.com/dev/apikey.\n2. Enter it in Admin → Integrations → Steam. The Achievement race and Playtime cards on game hubs use it.',
      required: false,
      links: [{ label: 'Steam Web API key page', url: 'https://steamcommunity.com/dev/apikey' }],
      check: 'core.steam_api_key',
    },
    {
      id: 'player-steam-link',
      kind: 'steam_link',
      title: 'Players link Steam',
      instructions:
        "Each player links Steam on their Raid Ledger profile and sets Game Details to Public in Steam's privacy settings. Unlinked players are left off the Achievement race and Playtime cards.",
      required: false,
    },
    {
      id: 'discord-forum-sync',
      kind: 'discord_channel',
      title: 'Discord forum for events, polls and lineups',
      instructions:
        "1. In Discord, give the Raid Ledger bot Manage Channels, Manage Webhooks, Manage Threads, Manage Messages, Create Public Threads, Send Messages in Threads, Send Messages, View Channels and Read Message History in the forum (or server-wide so it can create one).\n2. In the hub's Settings → Discord forum, create the shared #event-planning forum or pick an existing forum, and confirm that everyone who can see that channel can read and post in the hub forum. Non-hub events, scheduling polls and lineups post here too. With more than one forum bound, pick which one in Admin → Discord.",
      required: false,
    },
    // ROK-2393 — the empty role that makes `@event` autocomplete in Discord.
    {
      id: 'discord-event-role',
      kind: 'other',
      title: 'Discord @event role',
      instructions:
        'Bot needs Manage Roles to create the empty @event role — or create a mentionable role named `event` yourself. Leave it with no members: typing @event in an event post then autocompletes and pings everyone signed up, and the role itself pings nobody. After granting Manage Roles, reconnect the bot (the app also retries on its next connect). If a role named `event` already has members, the bot will not use it: rename or remove that role, then reconnect. Keep the bot\'s own role above the `event` role so it can keep it empty. Without it, typing @event as plain text still works.',
      required: false,
    },
  ],
} satisfies PluginSetup;

export const VALHEIM_SETUP = {
  requirements: [
    {
      id: 'pelican-server',
      kind: 'pelican_egg',
      title: 'A Valheim server on Pelican, mapped to Valheim',
      instructions:
        '1. Run the server on your Pelican panel from a Valheim egg that loads BepInEx.\n2. Install and connect the Pelican plugin.\n3. In Admin → Integrations → Pelican Panel, map the server to the game Valheim and bind it to a game-server hub.',
      required: true,
      appliesTo: ['game_server'],
      check: 'valheim.server_bound',
      pelican: { eggHint: 'A Valheim egg with BepInEx (mods) enabled' },
    },
    {
      id: 'link-mod',
      kind: 'server_mod',
      title: 'Install the RL Valheim Link mod',
      instructions:
        '1. Download the latest RL Valheim Link release.\n2. Put it in the game server\'s `BepInEx/plugins/` folder.\n3. Restart the server. Characters, the map and the item catalogue start uploading once the token below is set.',
      required: true,
      appliesTo: ['game_server'],
      links: [{ label: 'RL Valheim Link', url: VALHEIM_MOD_REPO }],
      check: 'valheim.mod_heartbeat',
      pelican: { files: ['BepInEx/plugins/'] },
    },
    {
      id: 'link-token',
      kind: 'server_secret',
      title: 'The server\'s mod token',
      instructions:
        `1. In Admin → Integrations → Pelican Panel, choose Generate token on the Valheim server's row. The token is shown once.\n2. Copy the config block it shows (BaseUrl, ServerId, ServerToken) into \`${VALHEIM_MOD_CFG}\` under \`[RaidLedger]\`, then restart the server.\n3. Rotate the token if it leaks; the mod picks up the new one within 10 minutes.`,
      required: true,
      appliesTo: ['game_server'],
      check: 'valheim.link_token_active',
      pelican: { files: [VALHEIM_MOD_CFG] },
    },
    {
      id: 'item-catalogue-admin',
      kind: 'other',
      title: 'A server admin joins after each game update',
      instructions:
        '1. Add a player\'s SteamID64 to the game server\'s `adminlist.txt` (`Steam_7656…`).\n2. After every Valheim update, have that player join once so the mod exports item names and icons.',
      required: false,
      appliesTo: ['game_server'],
    },
    {
      id: 'player-steam-link',
      kind: 'steam_link',
      title: 'Players link Steam',
      instructions:
        'Each player links Steam on their Raid Ledger profile so their Valheim characters are matched to them. Unlinked characters are suggested for claiming instead.',
      required: false,
      appliesTo: ['game_server'],
    },
  ],
} satisfies PluginSetup;

/**
 * ROK-2234 — Minecraft (PLAN-minecraft-hub §5 S1). A Pelican server of either
 * edition, mapped to its game; no server mod, no server secret, and no
 * companion app yet (S15).
 */
export const MINECRAFT_SETUP = {
  requirements: [
    {
      id: 'pelican-server',
      kind: 'pelican_egg',
      title: 'A Minecraft server on Pelican, mapped to its edition',
      instructions:
        '1. Run the server on your Pelican panel: the Paper or Vanilla Minecraft egg for Java Edition, the Vanilla Bedrock egg for Bedrock Edition.\n2. Install and connect the Pelican plugin.\n3. In Admin → Integrations → Pelican Panel, map a Java server to the game Minecraft and a Bedrock server to Minecraft: Bedrock Edition, then bind it to a game-server hub.',
      required: true,
      appliesTo: ['game_server'],
      pelican: { eggHint: 'Paper or Vanilla Minecraft (Java), or Vanilla Bedrock' },
    },
    {
      id: 'server-port',
      kind: 'pelican_variable',
      title: 'The server port',
      instructions:
        "Raid Ledger reads the server's port from its primary allocation on Pelican. Keep the game listening on that port (25565 by default for Java, 19132 for Bedrock).",
      required: true,
      appliesTo: ['game_server'],
      pelican: { variable: 'SERVER_PORT' },
    },
    {
      id: 'enable-query',
      kind: 'pelican_variable',
      title: 'Turn on the query port (Java, optional)',
      instructions:
        "Optional: lets Raid Ledger read the full player list of a Java server (a status ping only returns a sample of names).\n1. In the Java server's `server.properties`, set `enable-query=true` (and `query.port`, if it should differ from the server port).\n2. Restart the server. Bedrock servers answer status pings without it.",
      required: false,
      appliesTo: ['game_server'],
      pelican: { files: ['server.properties'] },
    },
  ],
} satisfies PluginSetup;

export const PELICAN_SETUP = {
  requirements: [
    {
      id: 'panel-connection',
      kind: 'admin_setting',
      title: 'Connect your Pelican panel',
      instructions:
        '1. In the Pelican panel, create a client API key (Account → API Keys — a client key, not an application key) on a user that can see your game servers, and set its Allowed IPs to the address of the Raid Ledger server.\n2. In Admin → Integrations → Pelican Panel, enter the panel URL and the key, then choose Test Connection. The key is write-only and never shown again.',
      required: true,
      check: 'pelican.panel_configured',
    },
    {
      id: 'server-hub',
      kind: 'admin_setting',
      title: 'Bind a server to a hub',
      instructions:
        'After the first sync, open Admin → Integrations → Pelican Panel and bind each server to a game-server hub. Unbound servers stay off every hub.',
      required: true,
      appliesTo: ['game_server'],
      check: 'pelican.server_bound',
    },
  ],
} satisfies PluginSetup;

export const BLIZZARD_SETUP = {
  requirements: [
    {
      id: 'battle-net-api',
      kind: 'admin_setting',
      title: 'Battle.net API client',
      instructions:
        '1. Create a client at the Blizzard developer portal.\n2. Enter its client ID and secret in Admin → Integrations → Blizzard API. Character sync, raid data refresh and Classic guild roster sync use it.',
      required: true,
      links: [{ label: 'Blizzard developer portal', url: 'https://develop.battle.net/access/clients' }],
      check: 'blizzard.api_credentials',
    },
    {
      id: 'ledgerlink-addon',
      kind: 'companion_app',
      title: 'LedgerLink addon (players)',
      instructions:
        '1. Install LedgerLink from CurseForge or GitHub.\n2. In game, open LedgerLink and copy your guild export.\n3. Paste it under Guilds → Import guild. Roster, ranks and raid schedule come with it. Each player’s character export adds gear, quests and lockouts; a raider’s raid export adds boss kills and wipes.',
      required: false,
      appliesTo: ['wow_guild'],
      links: [
        { label: 'LedgerLink on CurseForge', url: 'https://www.curseforge.com/wow/addons/ledger-link' },
        { label: 'LedgerLink on GitHub', url: 'https://github.com/sjdodge123/ledger-link' },
      ],
    },
    {
      // ROK-1964: optional auto-upload; paste keeps working without it.
      id: 'ledgerlink-companion',
      kind: 'companion_app',
      title: 'Raid Ledger Companion (optional auto-upload)',
      instructions:
        '1. Install the Raid Ledger Companion on the PC you play WoW on and link it to your account.\n2. Turn on LedgerLink in the Companion and point it at your World of Warcraft folder.\n3. LedgerLink saves an export when you log out; the Companion uploads it and Raid Ledger applies it. Pasting still works.\n4. Officers: when the game\'s Message of the Day is behind the hub\'s, the Companion drops the hub text into LedgerLink for your next login.',
      required: false,
      appliesTo: ['wow_guild'],
      rlCompanion: { collector: 'wow-ledgerlink' },
    },
    {
      // ROK-2148: feeds the Guild contributions card; link pending (spec U5).
      id: 'mailworthy-addon',
      kind: 'companion_app',
      title: 'Mailworthy addon (players, optional)',
      instructions:
        '1. Install Mailworthy.\n2. An officer (guild master or the rank below) publishes the guild template in Mailworthy.\n3. Players export with LedgerLink as usual — LedgerLink adds the Mailworthy summary. The Guild contributions card fills in from those exports.',
      required: false,
      appliesTo: ['wow_guild'],
    },
    {
      // ROK-2458: the event-following Message of the Day ends with this address.
      // A server environment variable, not an admin-UI setting (none exists).
      id: 'site-address',
      kind: 'other',
      title: 'Site address (for the guild Message of the Day)',
      instructions:
        '1. Set CLIENT_URL in the server environment to the public address members use to reach Raid Ledger (otherwise the Discord sign-in address is used).\n2. A guild whose Message of the Day follows its events ends it with "Sign up: <that address>".',
      required: false,
      appliesTo: ['wow_guild'],
    },
    {
      // ROK-2099: optional; admins read the uploaded errors, nobody else.
      id: 'addon-errors-companion',
      kind: 'companion_app',
      title: 'Share addon errors (players, optional)',
      instructions:
        '1. In the Raid Ledger Companion, turn on "Share addon errors".\n2. The Companion reads BugGrabber errors, removes your folder paths and character names, and uploads them. Only admins can see them; they are deleted 90 days after they were last seen.\n3. Turning it off stops new uploads.',
      required: false,
    },
  ],
} satisfies PluginSetup;

/**
 * ROK-1957 D-17 — both per hub, so no `check` (setupStatus is plugin-wide).
 * Companion / drag-and-drop links are added when ROK-1960/1961 ship (Q-7:
 * `required: true` stays meanwhile).
 */
export const BG3_SETUP = {
  requirements: [
    {
      id: 'upload-saves',
      kind: 'companion_app',
      title: 'Players upload their BG3 saves',
      instructions:
        'Each player installs the Raid Ledger Companion on the PC they play on, or drags a save file onto the hub. Saves upload as they are made.',
      required: true,
      appliesTo: ['game_community'],
      rlCompanion: { collector: 'bg3-save' },
    },
    {
      id: 'bind-campaign',
      kind: 'other',
      title: 'Bind a campaign to the hub',
      instructions:
        "1. A member creates a campaign on the Baldur's Gate 3 hub.\n2. Each player binds their saves to it, or sets it as their default campaign. Saves that are not bound stay private to their uploader.",
      required: true,
      appliesTo: ['game_community'],
    },
    {
      id: 'gallery-saves',
      kind: 'other',
      title: 'Save pictures in the hub Gallery',
      instructions:
        "Nothing to install. About 4 hours after a play session ends, the picture of its last save appears in the hub Gallery under Saves. While the hub's spoiler setting hides location and screenshots, save pictures stay hidden for everyone.",
      required: false,
      appliesTo: ['game_community'],
    },
    {
      id: 'companion-screenshots',
      kind: 'companion_app',
      title: 'Screenshots from the Companion',
      instructions:
        "1. In the Raid Ledger Companion, turn on \"BG3 screenshots\".\n2. Pick the Baldur's Gate 3 hub they go to. The first screenshot waits for you to confirm it; after that, new screenshots you take with Steam's screenshot key appear in that hub's Gallery under Screenshots. While the hub's spoiler setting hides location and screenshots, they stay hidden for everyone.",
      required: false,
      appliesTo: ['game_community'],
      rlCompanion: { collector: 'bg3-screenshot' },
    },
  ],
} satisfies PluginSetup;

/**
 * ROK-2399 — AI Features. One provider is needed: a cloud key OR a local
 * Ollama. Neither is required on its own, so both are marked optional.
 */
export const AI_SETUP = {
  requirements: [
    {
      id: 'cloud-provider-key',
      kind: 'admin_setting',
      title: 'A cloud AI provider key (or a local Ollama)',
      instructions:
        "1. Get an API key from OpenAI, Anthropic (Claude) or Google (Gemini).\n2. In Admin → Integrations → AI Features, paste it into that provider's card, choose Save, then Set as Active.\nSkip this if you use a local Ollama instead.",
      required: false,
    },
    {
      id: 'local-ollama',
      kind: 'admin_setting',
      title: 'A local Ollama (or a cloud provider key)',
      instructions:
        '1. In Admin → Integrations → AI Features, choose Setup Ollama on the Ollama card. Raid Ledger starts Ollama in Docker (or installs it inside the all-in-one container) and downloads the default model.\n2. When it shows as available, choose Set as Active.\nOllama needs a host with enough memory and CPU for the model: it cannot run on the Synology NAS, so a NAS install uses a cloud provider key instead.',
      required: false,
    },
  ],
} satisfies PluginSetup;
