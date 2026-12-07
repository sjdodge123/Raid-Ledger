/**
 * ROK-2415 — the admin "Stream Announcements Channel" PUT body. `null` clears
 * the setting (ruling 2: unset ⇒ no go-live posts); anything else must be a
 * Discord snowflake (17-20 digits).
 * Runs under the contract workspace's vitest.
 */
import { describe, it, expect } from "vitest";
import { StreamAnnounceChannelUpdateSchema } from "../stream-announce.schema.js";

const parses = (channelId: unknown) =>
  StreamAnnounceChannelUpdateSchema.safeParse({ channelId }).success;

describe("StreamAnnounceChannelUpdateSchema (ROK-2415)", () => {
  it("accepts null (turns go-live posts off)", () => {
    expect(parses(null)).toBe(true);
  });

  it.each([
    ["17 digits", "12345678901234567"],
    ["20 digits", "12345678901234567890"],
  ])("accepts a %s snowflake", (_label, id) => {
    expect(parses(id)).toBe(true);
  });

  it.each([
    ["empty string", ""],
    ["non-digits", "abc"],
    ["16 digits", "1234567890123456"],
    ["21 digits", "123456789012345678901"],
  ])("rejects %s", (_label, id) => {
    expect(parses(id)).toBe(false);
  });

  it("rejects a missing channelId", () => {
    expect(StreamAnnounceChannelUpdateSchema.safeParse({}).success).toBe(false);
  });
});
