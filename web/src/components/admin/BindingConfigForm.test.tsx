import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BindingConfigForm } from "./BindingConfigForm";
import { QUICK_PLAY_ANNOUNCE_HELP } from "@raid-ledger/contract";
import type { ChannelBindingDto } from "@raid-ledger/contract";
import {
  AUTO_CLOSE_HELP,
  MIN_PLAYERS_CONSEQUENCE,
  MIN_PLAYERS_HELP,
  autoCloseLabel,
  minPlayersLabel,
} from "@raid-ledger/contract";

// ROK-1416: the edit form gains a game autocomplete (GameSearchInput), which
// calls useGameSearch. No MSW handler exists for /games/search, so mock the
// hook (NominateModal precedent). The current 3-field form never renders the
// picker, so this mock is inert until the dev wires it in.
vi.mock("../../hooks/use-game-search", () => ({ useGameSearch: vi.fn() }));
import { useGameSearch } from "../../hooks/use-game-search";
import { at } from "../../test/defined";
import { BINDING_PURPOSE_LABELS } from "@raid-ledger/contract";
import { PURPOSE_HINT } from "./BindingConfigFormFields";

function makeBinding(
  overrides: Partial<ChannelBindingDto> = {},
): ChannelBindingDto {
  return {
    id: "uuid-1",
    guildId: "guild-123",
    channelId: "channel-456",
    channelName: "general",
    channelType: "text",
    bindingPurpose: "game-announcements",
    gameId: null,
    config: null,
    createdAt: "2025-01-01T00:00:00Z",
    updatedAt: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

const onSave = vi.fn();
const onCancel = vi.fn();

function renderBindingForm(
  overrides: Partial<ChannelBindingDto> = {},
  isSaving = false,
) {
  return render(
    <BindingConfigForm
      binding={makeBinding(overrides)}
      onSave={onSave}
      onCancel={onCancel}
      isSaving={isSaving}
    />,
  );
}

function getSpinbuttonValues() {
  return screen
    .getAllByRole("spinbutton")
    .map((el) => (el as HTMLInputElement).value);
}

describe("BindingConfigForm — general rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the channel name in the form heading", () => {
    renderBindingForm({ channelName: "raid-announcements" });
    expect(
      screen.getByText(/Edit Config: #raid-announcements/),
    ).toBeInTheDocument();
  });

  it("falls back to channelId in heading when channelName is undefined", () => {
    renderBindingForm({ channelName: undefined, channelId: "ch-789" });
    expect(screen.getByText(/Edit Config: #ch-789/)).toBeInTheDocument();
  });

  it("renders Save and Cancel buttons", () => {
    renderBindingForm();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});

describe("BindingConfigForm — voice monitor fields", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows voice monitor fields when bindingPurpose is game-voice-monitor", () => {
    renderBindingForm({ bindingPurpose: "game-voice-monitor" });
    expect(screen.getByText(minPlayersLabel("game-voice-monitor"))).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: autoCloseLabel() }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Grace Period/)).toBeInTheDocument();
  });

  it("initializes minPlayers from binding config", () => {
    renderBindingForm({
      bindingPurpose: "game-voice-monitor",
      config: { minPlayers: 7, autoClose: true, gracePeriod: 120 },
    });
    expect(getSpinbuttonValues()).toContain("7");
  });

  it("initializes gracePeriod from binding config", () => {
    renderBindingForm({
      bindingPurpose: "game-voice-monitor",
      config: { minPlayers: 2, autoClose: true, gracePeriod: 180 },
    });
    expect(getSpinbuttonValues()).toContain("180");
  });

  it("initializes autoClose checkbox from binding config", () => {
    renderBindingForm({
      bindingPurpose: "game-voice-monitor",
      config: { minPlayers: 2, autoClose: false, gracePeriod: 5 },
    });
    const checkbox = screen.getByRole("checkbox", { name: autoCloseLabel() }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
  });
});

describe("BindingConfigForm — voice monitor defaults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses default minPlayers of 2 when config is null", () => {
    renderBindingForm({ bindingPurpose: "game-voice-monitor", config: null });
    expect(getSpinbuttonValues()).toContain("2");
  });

  it("uses default gracePeriod of 5 when config is null", () => {
    renderBindingForm({ bindingPurpose: "game-voice-monitor", config: null });
    expect(getSpinbuttonValues()).toContain("5");
  });

  it("defaults autoClose to true when config is null", () => {
    renderBindingForm({ bindingPurpose: "game-voice-monitor", config: null });
    const checkbox = screen.getByRole("checkbox", { name: autoCloseLabel() }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
  });

  it("displays grace period label with minutes unit", () => {
    renderBindingForm({
      bindingPurpose: "game-voice-monitor",
      config: { minPlayers: 2, autoClose: true, gracePeriod: 10 },
    });
    expect(screen.getByText(/minutes before closing/)).toBeInTheDocument();
  });
});

describe("BindingConfigForm — non-voice-monitor mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not show voice monitor config fields for game-announcements", () => {
    renderBindingForm({ bindingPurpose: "game-announcements" });
    expect(screen.queryByText(minPlayersLabel("game-voice-monitor"))).not.toBeInTheDocument();
    expect(screen.queryByText(/Grace Period/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: autoCloseLabel() }),
    ).not.toBeInTheDocument();
  });

  it('shows "no additional configuration" message for announcement channels', () => {
    renderBindingForm({ bindingPurpose: "game-announcements" });
    expect(
      screen.getByText(
        /No additional configuration needed for announcement channels/,
      ),
    ).toBeInTheDocument();
  });

  it("shows voice fields for general-lobby (ROK-515)", () => {
    renderBindingForm({ bindingPurpose: "general-lobby" });
    expect(screen.queryByText(minPlayersLabel("general-lobby"))).toBeInTheDocument();
  });
});

describe("BindingConfigForm — form submission", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls onSave with binding id and config on submit", () => {
    renderBindingForm({
      id: "uuid-1",
      bindingPurpose: "game-voice-monitor",
      config: { minPlayers: 3, autoClose: true, gracePeriod: 10 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith("uuid-1", {
      config: { minPlayers: 3, autoClose: true, gracePeriod: 10 },
    });
  });

  it("Codex P2 pin: saving as General Lobby clears the game explicitly (gameId: null)", () => {
    renderBindingForm({
      id: "uuid-1",
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: 42,
      config: { minPlayers: 3, autoClose: true, gracePeriod: 10 },
    });
    fireEvent.change(screen.getByRole("combobox", { name: /purpose/i }), {
      target: { value: "general-lobby" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const [, dto] = onSave.mock.calls[0] as [
      string,
      { bindingPurpose?: string; gameId?: number | null },
    ];
    expect(dto.bindingPurpose).toBe("general-lobby");
    expect(dto.gameId).toBeNull(); // omitted would silently keep an uneditable game
  });

  it("submits updated minPlayers value after user input", () => {
    renderBindingForm({
      id: "uuid-1",
      bindingPurpose: "game-voice-monitor",
      config: null,
    });
    const inputs = screen.getAllByRole("spinbutton");
    fireEvent.change(at(inputs, 0), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const callArg = at(onSave.mock.calls, 0)[1] as {
      config: { minPlayers: number };
    };
    expect(callArg.config.minPlayers).toBe(10);
  });

  it("submits toggled autoClose value", () => {
    renderBindingForm({
      id: "uuid-1",
      bindingPurpose: "game-voice-monitor",
      config: { minPlayers: 2, autoClose: true, gracePeriod: 5 },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: autoCloseLabel() }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const callArg = at(onSave.mock.calls, 0)[1] as {
      config: { autoClose: boolean };
    };
    expect(callArg.config.autoClose).toBe(false);
  });
});

describe("BindingConfigForm — cancel & saving state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls onCancel when Cancel button is clicked", () => {
    renderBindingForm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("does not call onSave when Cancel is clicked", () => {
    renderBindingForm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSave).not.toHaveBeenCalled();
  });

  // ROK-1652 ruling 7: a pending Save is Button `loading` — aria-disabled +
  // aria-busy (focus stays) and it swallows the click, so the form never
  // submits. Equivalent strength to the old native toBeDisabled(): the click
  // below proves onSave never fires.
  it("marks Save pending and swallows the click when isSaving is true", () => {
    renderBindingForm({}, true);
    const save = screen.getByRole("button", { name: "Saving..." });
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).toHaveAttribute("aria-busy", "true");
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows "Saving..." text when isSaving is true', () => {
    renderBindingForm({}, true);
    expect(screen.getByText("Saving...")).toBeInTheDocument();
  });

  it('shows "Save" text when isSaving is false', () => {
    renderBindingForm();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).not.toBeDisabled();
    expect(save).not.toHaveAttribute("aria-disabled");
    expect(save).not.toHaveAttribute("aria-busy");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// ROK-1416 (B5-1) — purpose selector, game picker, classifier gating, config
// prune, inline heal. All RED until the dev extends BindingConfigForm; the
// current 3-field form has no purpose <select>, no game field, no classifier
// message, no saveError prop, and keys config off the PROP (not local state).
// ─────────────────────────────────────────────────────────────────────────

/** Reset call state + give GameSearchInput's hook a stable empty result. */
function resetGameSearchMock() {
  vi.clearAllMocks();
  vi.mocked(useGameSearch).mockReturnValue({
    data: undefined,
    isLoading: false,
  } as unknown as ReturnType<typeof useGameSearch>);
}

function purposeSelect(): HTMLSelectElement {
  return screen.getByRole("combobox", {
    name: /purpose/i,
  }) as HTMLSelectElement;
}

describe("BindingConfigForm — ROK-1416 purpose selector (channelType-filtered)", () => {
  beforeEach(resetGameSearchMock);

  it("offers only voice purposes (Activity Monitor, General Lobby) for a voice channel", () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: 1,
      gameName: "World of Warcraft",
    });
    const select = purposeSelect();
    expect(
      within(select).getByRole("option", { name: /activity monitor/i }),
    ).toBeInTheDocument();
    expect(
      within(select).getByRole("option", { name: /general lobby/i }),
    ).toBeInTheDocument();
    expect(
      within(select).queryByRole("option", { name: /announcement/i }),
    ).not.toBeInTheDocument();
  });

  it("offers both text purposes (Announcements, Quick Play Announcements) for a text channel", () => {
    renderBindingForm({
      channelType: "text",
      bindingPurpose: "game-announcements",
    });
    const select = purposeSelect();
    expect(Array.from(select.options).map((o) => o.value)).toEqual([
      "game-announcements",
      "quick-play-announcements",
      "stream-announcements",
    ]);
    expect(
      within(select).queryByRole("option", { name: /activity monitor/i }),
    ).not.toBeInTheDocument();
    expect(
      within(select).queryByRole("option", { name: /general lobby/i }),
    ).not.toBeInTheDocument();
  });
});

describe("BindingConfigForm — ROK-1416 classifier gating", () => {
  beforeEach(resetGameSearchMock);

  it("ROK-1766: Quick Play with no game shows the help line and the violation, Save disabled", () => {
    renderBindingForm({
      channelType: "text",
      bindingPurpose: "quick-play-announcements",
      gameId: null,
      gameName: null,
    });
    expect(screen.getByText(QUICK_PLAY_ANNOUNCE_HELP)).toBeInTheDocument();
    expect(screen.getByText(/no additional configuration/i)).toBeInTheDocument();
    expect(screen.getByText(/must have a game/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("blocks an inert voice monitor (no game): shows the violation and disables Save", () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: null,
      gameName: null,
    });
    expect(screen.getByText(/must have a game/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("re-enables Save once the purpose is switched to General Lobby", async () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: null,
      gameName: null,
    });
    const select = purposeSelect();
    await userEvent.selectOptions(
      select,
      within(select).getByRole("option", { name: /general lobby/i }),
    );
    expect(screen.queryByText(/must have a game/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeEnabled();
  });
});

describe("BindingConfigForm — ROK-1416 local-state conditionals (AC6)", () => {
  beforeEach(resetGameSearchMock);

  it('reveals the "Just Chatting" toggle live when switching a monitor to General Lobby', async () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: 5,
      gameName: "Valheim",
    });
    // Monitor with a game: no allowJustChatting toggle yet.
    expect(screen.queryByRole("checkbox", { name: /just chatting/i })).not.toBeInTheDocument();
    const select = purposeSelect();
    await userEvent.selectOptions(
      select,
      within(select).getByRole("option", { name: /general lobby/i }),
    );
    // Driven off LOCAL purpose state — appears without any reload.
    expect(screen.getByRole("checkbox", { name: /just chatting/i })).toBeInTheDocument();
  });

  it("auto-derives the purpose to General Lobby when the selected game is cleared", async () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: 5,
      gameName: "Valheim",
    });
    await userEvent.click(
      screen.getByRole("button", { name: /clear selection/i }),
    );
    expect(purposeSelect().value).toBe("general-lobby");
  });

  it("ROK-1766: clearing a Quick Play binding's game keeps it Quick Play (Save disabled, game error)", async () => {
    renderBindingForm({
      channelType: "text",
      bindingPurpose: "quick-play-announcements",
      gameId: 5,
      gameName: "Valheim",
    });
    await userEvent.click(
      screen.getByRole("button", { name: /clear selection/i }),
    );
    expect(purposeSelect().value).toBe("quick-play-announcements");
    expect(screen.getByText(/must have a game/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it('focuses the game field for an inert binding (the "Fix →" repair target)', async () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: null,
      gameName: null,
    });
    await waitFor(
      () =>
        expect(screen.getByPlaceholderText(/search for a game/i)).toHaveFocus(),
      { timeout: 2000 },
    );
  });
});

describe("BindingConfigForm — ROK-1416 error surfacing + config prune", () => {
  beforeEach(resetGameSearchMock);

  it("renders the save error above the form actions", () => {
    render(
      <BindingConfigForm
        {...({
          binding: makeBinding({
            channelType: "voice",
            bindingPurpose: "general-lobby",
            gameId: null,
          }),
          onSave,
          onCancel,
          isSaving: false,
          saveError: "That channel already has a General Lobby binding.",
        } as Parameters<typeof BindingConfigForm>[0] & {
          saveError?: string | null;
        })}
      />,
    );
    expect(
      screen.getByText(/already has a General Lobby binding/i),
    ).toBeInTheDocument();
  });

  it("prunes allowJustChatting from the submitted config when leaving General Lobby", async () => {
    renderBindingForm({
      channelType: "voice",
      bindingPurpose: "general-lobby",
      gameId: 9,
      gameName: "Deep Rock Galactic",
      config: {
        allowJustChatting: true,
        minPlayers: 3,
        autoClose: true,
        gracePeriod: 5,
      },
    });
    const select = purposeSelect();
    await userEvent.selectOptions(
      select,
      within(select).getByRole("option", { name: /activity monitor/i }),
    );
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));
    const submitted = at(onSave.mock.calls, 0)[1] as {
      config: Record<string, unknown>;
    };
    expect(submitted.config).not.toHaveProperty("allowJustChatting");
    expect(submitted.config.minPlayers).toBe(3);
  });
});

describe("BindingConfigForm — ROK-1416 inline heal (Convert to General Lobby)", () => {
  beforeEach(resetGameSearchMock);

  it('offers "Convert to General Lobby" for an inert binding and PATCHes the lobby purpose', async () => {
    renderBindingForm({
      id: "inert-1",
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: null,
      gameName: null,
    });
    await userEvent.click(
      screen.getByRole("button", { name: /convert to general lobby/i }),
    );
    expect(onSave).toHaveBeenCalledWith(
      "inert-1",
      expect.objectContaining({ bindingPurpose: "general-lobby" }),
    );
  });
});

/**
 * ROK-1462 / ROK-1448 (AC4) — the voice-tuning copy is purpose-aware and the
 * words come from `@raid-ledger/contract` so the `/bind` slash-command reply
 * and this form cannot drift apart (AC5). Asserting against the imported
 * constants rather than string literals is deliberate: a literal here would
 * re-create the second copy the shared constant exists to eliminate.
 */
describe("BindingConfigForm — ROK-1448 purpose-aware settings copy", () => {
  beforeEach(resetGameSearchMock);

  function renderLobby() {
    return renderBindingForm({
      channelType: "voice",
      bindingPurpose: "general-lobby",
      config: {
        allowJustChatting: false,
        minPlayers: 2,
        autoClose: true,
        gracePeriod: 5,
      },
    });
  }

  function renderMonitor() {
    return renderBindingForm({
      channelType: "voice",
      bindingPurpose: "game-voice-monitor",
      gameId: 7,
      gameName: "Deep Rock Galactic",
      config: { minPlayers: 2, autoClose: true, gracePeriod: 5 },
    });
  }

  it("labels the general-lobby threshold per detected game", () => {
    renderLobby();
    expect(
      screen.getByLabelText(minPlayersLabel("general-lobby")),
    ).toBeInTheDocument();
    expect(
      screen.getByText(MIN_PLAYERS_HELP["general-lobby"]),
    ).toBeInTheDocument();
  });

  it("labels the activity-monitor threshold in channel and keeps ROK-697 null-counting", () => {
    renderMonitor();
    expect(
      screen.getByLabelText(minPlayersLabel("game-voice-monitor")),
    ).toBeInTheDocument();
    expect(
      screen.getByText(MIN_PLAYERS_HELP["game-voice-monitor"]),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(minPlayersLabel("general-lobby")),
    ).not.toBeInTheDocument();
  });

  it("explains the different-games consequence on a general lobby only", () => {
    const { unmount } = renderLobby();
    expect(screen.getByText(MIN_PLAYERS_CONSEQUENCE)).toBeInTheDocument();
    unmount();
    renderMonitor();
    expect(screen.queryByText(MIN_PLAYERS_CONSEQUENCE)).not.toBeInTheDocument();
  });

  it("keeps the auto-close toggle and says closing is per event group", async () => {
    renderLobby();
    const toggle = screen.getByRole("checkbox", { name: autoCloseLabel() });
    expect(toggle).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(screen.getByText(AUTO_CLOSE_HELP)).toBeInTheDocument();
    expect(
      screen.queryByText(/auto-close event when voice empties/i),
    ).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();
  });
});

/**
 * ROK-1652 (AC3) — the binding fields sit on the shared Field / Input /
 * Checkbox / Select / Button primitives: every control is named by its label
 * and described by its help text, ids survive, and the inert-heal banner and
 * save error use the danger token instead of raw red.
 */
describe("BindingConfigForm — ROK-1652 shared form primitives", () => {
  beforeEach(resetGameSearchMock);

  function renderInert(saveError?: string) {
    return render(
      <BindingConfigForm
        binding={makeBinding({
          id: "inert-9",
          channelType: "voice",
          bindingPurpose: "game-voice-monitor",
          gameId: null,
          gameName: null,
        })}
        onSave={onSave}
        onCancel={onCancel}
        isSaving={false}
        saveError={saveError}
      />,
    );
  }

  it("describes the monitor threshold and auto-close controls by their help text", () => {
    renderBindingForm({ channelType: "voice", bindingPurpose: "game-voice-monitor", gameId: 3 });
    const min = screen.getByRole("spinbutton", { name: minPlayersLabel("game-voice-monitor") });
    expect(min).toHaveAttribute("id", "minPlayers");
    expect(min).toHaveAccessibleDescription(MIN_PLAYERS_HELP["game-voice-monitor"]);
    const autoClose = screen.getByRole("checkbox", { name: autoCloseLabel() });
    expect(autoClose).toHaveAttribute("id", "autoClose");
    expect(autoClose).toHaveAccessibleDescription(AUTO_CLOSE_HELP);
    const grace = screen.getByRole("spinbutton", { name: /minutes before closing/i });
    expect(grace).toHaveAttribute("id", "gracePeriod");
  });

  it("adds the different-games consequence to the lobby threshold's description", () => {
    renderBindingForm({ channelType: "voice", bindingPurpose: "general-lobby" });
    const min = screen.getByRole("spinbutton", { name: minPlayersLabel("general-lobby") });
    expect(min).toHaveAccessibleDescription(expect.stringContaining(MIN_PLAYERS_CONSEQUENCE));
    const chat = screen.getByRole("checkbox", { name: /just chatting/i });
    expect(chat).toHaveAttribute("id", "allowJustChatting");
  });

  it("describes the Purpose select by its save-rule hint", () => {
    renderBindingForm({ channelType: "voice", bindingPurpose: "general-lobby" });
    expect(purposeSelect()).toHaveAccessibleDescription(/won't let you save an invalid combination/);
  });

  it("paints the inert-heal banner with the danger token and a 44px Convert button", () => {
    renderInert();
    const title = screen.getByText(/This voice monitor has no game/);
    expect(title).toHaveClass("text-danger");
    expect(title.parentElement).toHaveClass("border-danger/40", "bg-danger/10");
    expect(screen.getByRole("button", { name: "Convert to General Lobby" })).toHaveClass("min-h-[44px]");
  });

  it("uses no raw red hue or emerald focus ring anywhere in the form", () => {
    const { container } = renderInert("Binding rejected");
    expect(screen.getByText("Binding rejected")).toHaveClass("text-danger");
    const raw = Array.from(container.querySelectorAll("[class]"))
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => /\b(?:text|bg|border)-red-\d|focus:ring-emerald/.test(c));
    expect(raw).toEqual([]);
  });
});

/**
 * TDB:1970 — while another row's PATCH is in flight the form is locked: Save
 * and the inert banner's Convert are native-disabled, never loading. Button
 * `loading` stays reserved for the row whose own save is pending.
 */
describe("BindingConfigForm — TDB:1970 cross-row save lock", () => {
  beforeEach(() => {
    resetGameSearchMock();
    onSave.mockClear();
  });

  const LOBBY = { channelType: "voice", bindingPurpose: "general-lobby" } as const;
  const INERT = {
    id: "inert-9",
    channelType: "voice",
    bindingPurpose: "game-voice-monitor",
    gameId: null,
    gameName: null,
  } as const;

  function renderLockable(
    overrides: Partial<ChannelBindingDto>,
    state: { isSaving?: boolean; saveLocked?: boolean },
  ) {
    return render(
      <BindingConfigForm
        binding={makeBinding(overrides)}
        onSave={onSave}
        onCancel={onCancel}
        isSaving={state.isSaving ?? false}
        saveLocked={state.saveLocked}
      />,
    );
  }

  it("saveLocked native-disables Save without the loading state", () => {
    renderLockable(LOBBY, { saveLocked: true });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(save).not.toHaveAttribute("aria-busy");
  });

  it("saveLocked native-disables the inert banner's Convert button", () => {
    renderLockable(INERT, { saveLocked: true });
    const convert = screen.getByRole("button", { name: "Convert to General Lobby" });
    expect(convert).toBeDisabled();
    expect(convert).not.toHaveAttribute("aria-busy");
  });

  it("this row's pending save puts Convert in loading, which swallows the click", async () => {
    const user = userEvent.setup();
    renderLockable(INERT, { isSaving: true });
    const convert = screen.getByRole("button", { name: "Convert to General Lobby" });
    expect(convert).toHaveAttribute("aria-busy", "true");
    expect(convert).not.toBeDisabled();
    await user.click(convert);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("ROK-1766: Purpose help names Quick Play Announcements", () => {
  it("renders a hint built from the contract labels, Quick Play included", () => {
    renderBindingForm({});
    expect(screen.getByText(PURPOSE_HINT)).toBeInTheDocument();
    expect(PURPOSE_HINT).toContain(
      `${BINDING_PURPOSE_LABELS["quick-play-announcements"]} (one channel per game)`,
    );
  });
});

