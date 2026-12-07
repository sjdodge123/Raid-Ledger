/**
 * ROK-2415 (AC7) — the twitch plugin's setup checklist points at the copyable
 * redirect URL on the IGDB / Twitch panel and at the single Stream
 * Announcements Channel dropdown on Admin → Discord → Channels. No `/bind`,
 * no Channel Bindings (the purpose was removed).
 * Runs under the contract workspace's vitest.
 */
import { describe, it, expect } from "vitest";
import { TWITCH_SETUP } from "../plugin-setup-twitch.js";

function requirement(id: string) {
  const found = TWITCH_SETUP.requirements.find((r) => r.id === id);
  if (!found) throw new Error(`missing twitch setup requirement ${id}`);
  return found;
}

describe("TWITCH_SETUP (ROK-2415)", () => {
  it("no instruction mentions /bind or Channel Bindings", () => {
    for (const r of TWITCH_SETUP.requirements) {
      expect(r.instructions).not.toContain("/bind");
      expect(r.instructions).not.toContain("Channel Bindings");
    }
  });

  it("the channel step names Admin → Discord → Channels and the dropdown", () => {
    const step = requirement("twitch-stream-announcements-channel");
    expect(step.instructions).toContain("Admin → Discord → Channels");
    expect(step.instructions).toContain("Stream Announcements Channel");
  });

  it("the redirect step points at the IGDB / Twitch panel copy field", () => {
    const step = requirement("twitch-oauth-redirect");
    expect(step.instructions).toContain("IGDB / Twitch");
    expect(step.instructions).toContain("OAuth Redirect URL");
    expect(step.instructions).not.toContain("<your Raid Ledger address>");
  });
});
