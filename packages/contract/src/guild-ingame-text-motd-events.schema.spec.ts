import { describe, expect, it } from "vitest";
import { PutGuildIngameTextSchema } from "./index.js";

/** ROK-2458 (D1 revised) — the optional `motdEvents` block of the hub text PUT. */
const AT = "2026-12-14T12:00:00.000Z";
const motdEvents = { enabled: true, opener: "Raids need you!", timezone: "UTC" };

describe("PutGuildIngameTextSchema — motdEvents block", () => {
  it("parses a body without the block exactly as before (no motdEvents key added)", () => {
    const body = { motd: "Raid at 8", baseMotdUpdatedAt: AT };
    const parsed = PutGuildIngameTextSchema.parse(body);
    expect(parsed).toEqual(body);
    expect("motdEvents" in parsed).toBe(false);
  });

  it("accepts a body carrying only motdEvents", () => {
    expect(PutGuildIngameTextSchema.parse({ motdEvents })).toEqual({ motdEvents });
  });

  it("accepts motdEvents alongside info", () => {
    const body = { info: "Guild info", baseInfoUpdatedAt: null, motdEvents };
    expect(PutGuildIngameTextSchema.parse(body)).toEqual(body);
  });

  it("returns the normalised, trimmed opener", () => {
    const parsed = PutGuildIngameTextSchema.parse({
      motdEvents: { ...motdEvents, opener: "  Come raid!  " },
    });
    expect(parsed.motdEvents?.opener).toBe("Come raid!");
  });

  it("rejects a | in the opener, keyed under motdEvents", () => {
    const res = PutGuildIngameTextSchema.safeParse({
      motdEvents: { ...motdEvents, opener: "Raid |cff" },
    });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["motdEvents", "opener"]);
  });

  it("rejects an unknown timezone", () => {
    const res = PutGuildIngameTextSchema.safeParse({
      motdEvents: { ...motdEvents, timezone: "Mars/Olympus" },
    });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["motdEvents", "timezone"]);
  });

  it("rejects an extra key inside the block (strict)", () => {
    const res = PutGuildIngameTextSchema.safeParse({
      motdEvents: { ...motdEvents, preview: "x" },
    });
    expect(res.success).toBe(false);
  });

  it("still requires the motd base token when motd rides along", () => {
    const res = PutGuildIngameTextSchema.safeParse({ motd: "x", motdEvents });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["baseMotdUpdatedAt"]);
  });
});
