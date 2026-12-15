import { describe, expect, it } from "vitest";
import {
  GuildIngameTextFieldSchema,
  GuildIngameTextSchema,
  GuildMotdEventsSchema,
  MOTD_EVENTS_DEFAULT_OPENER,
  MOTD_FOLLOWS_EVENTS,
  PutGuildMotdEventsSchema,
  WOW_GUILD_MOTD_OPENER_MAX,
} from "./index.js";

/** ROK-2458 — the hub MOTD follows this week's events (contract, L1). */
const AT = "2026-12-14T12:00:00.000Z";

const put = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  opener: "Raids need you!",
  timezone: "America/New_York",
  ...over,
});

const block = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  opener: MOTD_EVENTS_DEFAULT_OPENER,
  timezone: null,
  effectiveTimezone: "UTC",
  timezoneAbbr: "UTC",
  defaultTimezoneAbbr: "UTC",
  preview: "Raids need you!",
  inGameBehind: false,
  ...over,
});

describe("ROK-2458 constants", () => {
  it("pins the opener cap, default opener and 409 code", () => {
    expect(WOW_GUILD_MOTD_OPENER_MAX).toBe(60);
    expect(MOTD_EVENTS_DEFAULT_OPENER).toBe("Raids need you!");
    expect(MOTD_FOLLOWS_EVENTS).toBe("MOTD_FOLLOWS_EVENTS");
  });
});

describe("PutGuildMotdEventsSchema", () => {
  it("accepts a valid body and a null timezone", () => {
    expect(PutGuildMotdEventsSchema.parse(put())).toEqual(put());
    expect(PutGuildMotdEventsSchema.parse(put({ timezone: null })).timezone).toBeNull();
  });

  it("normalises and trims the opener", () => {
    expect(PutGuildMotdEventsSchema.parse(put({ opener: "  Come raid!  " })).opener).toBe(
      "Come raid!",
    );
  });

  it("accepts 60 characters after trimming and rejects 61", () => {
    const sixty = "a".repeat(60);
    expect(PutGuildMotdEventsSchema.parse(put({ opener: `  ${sixty} ` })).opener).toBe(sixty);
    expect(PutGuildMotdEventsSchema.safeParse(put({ opener: "a".repeat(61) })).success).toBe(
      false,
    );
  });

  it.each([
    ["empty", ""],
    ["whitespace only", "   "],
    ["a pipe", "Raid |cffff0000now"],
    ["a newline", "Raid\nnow"],
    ["a carriage return", "Raid\rnow"],
    ["a trailing newline", "Raid now\n"],
    ["a tab", "Raid\tnow"],
    ["a bell", "Raid\u0007now"],
    ["a C1 control", "Raid\u0085now"],
    ["an emoji", "Raid \u{1F525}"],
  ])("rejects an opener with %s, keyed on opener", (_label, opener) => {
    const result = PutGuildMotdEventsSchema.safeParse(put({ opener }));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["opener"]);
  });

  it("rejects an unknown timezone, an empty one and an unknown key", () => {
    const bad = PutGuildMotdEventsSchema.safeParse(put({ timezone: "Mars/Olympus" }));
    expect(bad.error?.issues[0]?.path).toEqual(["timezone"]);
    expect(PutGuildMotdEventsSchema.safeParse(put({ timezone: "" })).success).toBe(false);
    expect(PutGuildMotdEventsSchema.safeParse({ ...put(), extra: 1 }).success).toBe(false);
  });

  it("requires every key", () => {
    for (const key of ["enabled", "opener", "timezone"]) {
      const body: Record<string, unknown> = put();
      delete body[key];
      expect(PutGuildMotdEventsSchema.safeParse(body).success).toBe(false);
    }
  });
});

describe("GuildMotdEventsSchema", () => {
  it("accepts a valid block", () => {
    expect(GuildMotdEventsSchema.parse(block())).toEqual(block());
  });

  it("rejects a 256-character preview, an empty or 61-character opener, and extra keys", () => {
    expect(GuildMotdEventsSchema.safeParse(block({ preview: "p".repeat(256) })).success).toBe(
      false,
    );
    expect(GuildMotdEventsSchema.safeParse(block({ preview: "p".repeat(255) })).success).toBe(
      true,
    );
    expect(GuildMotdEventsSchema.safeParse(block({ opener: "" })).success).toBe(false);
    expect(GuildMotdEventsSchema.safeParse(block({ opener: "o".repeat(61) })).success).toBe(
      false,
    );
    expect(GuildMotdEventsSchema.safeParse({ ...block(), extra: 1 }).success).toBe(false);
  });
});

describe("composed flag and motdEvents on the hub DTO", () => {
  const field = { text: "Raids need you!", updatedAt: AT, updatedBy: null };

  it("accepts composed: true, omitted, and rejects composed: false", () => {
    expect(GuildIngameTextFieldSchema.parse({ ...field, composed: true }).composed).toBe(true);
    expect(GuildIngameTextFieldSchema.parse(field)).not.toHaveProperty("composed");
    expect(GuildIngameTextFieldSchema.safeParse({ ...field, composed: false }).success).toBe(
      false,
    );
  });

  it("accepts motdEvents and a composed motd, and stays valid without them", () => {
    const dto = {
      guildId: 7,
      motd: { ...field, composed: true },
      info: null,
      viewer: { canEdit: true },
      motdEvents: block(),
    };
    expect(GuildIngameTextSchema.parse(dto)).toEqual(dto);
    const { motdEvents: _omit, ...plain } = dto;
    expect(GuildIngameTextSchema.safeParse({ ...plain, motd: field }).success).toBe(true);
    expect(
      GuildIngameTextSchema.safeParse({ ...dto, motdEvents: block({ enabled: "yes" }) }).success,
    ).toBe(false);
  });
});
