/**
 * ROK-2412 — the edit form for a Stream Announcements binding: offered for a
 * text channel only, no game picker, no voice tuning, its help line, and a game
 * carried over from another purpose is cleared on Save.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChannelBindingDto } from "@raid-ledger/contract";
import { BINDING_PURPOSE_LABELS, STREAM_ANNOUNCE_HELP } from "@raid-ledger/contract";
import { BindingConfigForm } from "./BindingConfigForm";
import { PURPOSE_HINT } from "./BindingConfigFormFields";

vi.mock("../../hooks/use-game-search", () => ({ useGameSearch: vi.fn() }));
import { useGameSearch } from "../../hooks/use-game-search";

function makeBinding(overrides: Partial<ChannelBindingDto> = {}): ChannelBindingDto {
  return {
    id: "uuid-s", guildId: "guild-1", channelId: "chan-1", channelName: "go-live",
    channelType: "text", bindingPurpose: "stream-announcements", gameId: null, config: null,
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...overrides,
  };
}

const onSave = vi.fn();

function renderForm(overrides: Partial<ChannelBindingDto> = {}) {
  return render(
    <BindingConfigForm binding={makeBinding(overrides)} onSave={onSave} onCancel={vi.fn()} isSaving={false} />,
  );
}

function purposeSelect(): HTMLSelectElement {
  return screen.getByRole("combobox", { name: "Purpose" }) as HTMLSelectElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useGameSearch).mockReturnValue({
    data: undefined, isLoading: false,
  } as unknown as ReturnType<typeof useGameSearch>);
});

describe("BindingConfigForm — Stream Announcements (ROK-2412)", () => {
  it("offers it last for a text channel and never for a voice channel", () => {
    const { unmount } = renderForm();
    const values = Array.from(purposeSelect().options).map((o) => o.value);
    expect(values.at(-1)).toBe("stream-announcements");
    unmount();
    renderForm({ channelType: "voice", bindingPurpose: "general-lobby" });
    expect(Array.from(purposeSelect().options).map((o) => o.value)).not.toContain("stream-announcements");
  });

  it("shows its help line, no game picker and no voice tuning fields", () => {
    renderForm();
    expect(purposeSelect()).toHaveValue("stream-announcements");
    expect(screen.getByText(STREAM_ANNOUNCE_HELP)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Game" })).not.toBeInTheDocument();
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
  });

  it("switching a Quick Play binding to it hides the game and saves with the game cleared", async () => {
    renderForm({ bindingPurpose: "quick-play-announcements", gameId: 5, gameName: "Valheim" });
    expect(screen.getByRole("combobox", { name: "Game" })).toBeInTheDocument();
    fireEvent.change(purposeSelect(), { target: { value: "stream-announcements" } });
    expect(screen.queryByRole("combobox", { name: "Game" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(onSave).toHaveBeenCalledWith("uuid-s", expect.objectContaining({
      bindingPurpose: "stream-announcements", gameId: null,
    }));
  });

  it("names the new purpose in the Purpose hint", () => {
    renderForm();
    expect(screen.getByText(PURPOSE_HINT)).toBeInTheDocument();
    expect(PURPOSE_HINT).toContain(`${BINDING_PURPOSE_LABELS["stream-announcements"]} (no game)`);
  });
});

describe("BindingConfigForm — a series binding never becomes Stream Announcements (Codex P2-2)", () => {
  it("choosing it on a series binding blocks Save with a series message", async () => {
    renderForm({ bindingPurpose: "game-announcements", gameId: 5, gameName: "Valheim", recurrenceGroupId: "6f1c1f5e-0000-4000-8000-000000000001" });
    fireEvent.change(purposeSelect(), { target: { value: "stream-announcements" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/series/i);
    const save = screen.getByRole("button", { name: /save/i });
    expect(save).toBeDisabled();
    await userEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("a non-series binding still switches to it and saves", async () => {
    renderForm({ bindingPurpose: "game-announcements", gameId: null, recurrenceGroupId: null });
    fireEvent.change(purposeSelect(), { target: { value: "stream-announcements" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(onSave).toHaveBeenCalledWith("uuid-s", expect.objectContaining({ bindingPurpose: "stream-announcements" }));
  });
});

describe("BindingConfigForm — trying Stream Announcements keeps the binding's game (ROK-2412 review r4)", () => {
  it.each([
    ["a plain binding", null],
    ["a series binding", "6f1c1f5e-0000-4000-8000-000000000002"],
  ])("%s: Stream Announcements then back to Announcements saves without clearing the game", async (_label, recurrenceGroupId) => {
    renderForm({ bindingPurpose: "game-announcements", gameId: 5, gameName: "Valheim", recurrenceGroupId });
    fireEvent.change(purposeSelect(), { target: { value: "stream-announcements" } });
    fireEvent.change(purposeSelect(), { target: { value: "game-announcements" } });
    expect(screen.getByRole("combobox", { name: "Game" })).toHaveValue("Valheim");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[1]).not.toHaveProperty("gameId");
  });

  it("saving AS Stream Announcements still sends gameId: null", async () => {
    renderForm({ bindingPurpose: "game-announcements", gameId: 5, gameName: "Valheim", recurrenceGroupId: null });
    fireEvent.change(purposeSelect(), { target: { value: "quick-play-announcements" } });
    fireEvent.change(purposeSelect(), { target: { value: "stream-announcements" } });
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(onSave).toHaveBeenCalledWith("uuid-s", expect.objectContaining({
      bindingPurpose: "stream-announcements", gameId: null,
    }));
  });
});
