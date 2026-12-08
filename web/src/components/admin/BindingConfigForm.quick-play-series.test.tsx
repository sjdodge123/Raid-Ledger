/**
 * ROK-2413 — a binding that belongs to a recurring series never becomes Quick
 * Play Announcements: the edit form says why and holds Save. Every other row
 * and purpose saves as before. The API refuses the same edit (400
 * BINDING_QUICK_PLAY_FORBIDS_SERIES); a stale form shows that rule sentence.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChannelBindingDto } from "@raid-ledger/contract";
import {
  QUICK_PLAY_FORBIDS_SERIES_CODE,
  QUICK_PLAY_SERIES_EDIT_ERROR,
} from "@raid-ledger/contract";
import { withErrorBody, withHttpStatus } from "../../lib/api/api-error";
import { bindingErrorMessage } from "./binding-error.helpers";
import { BindingConfigForm } from "./BindingConfigForm";

// The game picker calls useGameSearch; no MSW handler serves /games/search.
vi.mock("../../hooks/use-game-search", () => ({
  useGameSearch: () => ({ data: undefined, isLoading: false }),
}));

const SERIES_ID = "6f1c1f5e-0000-4000-8000-000000002413";

function makeBinding(
  overrides: Partial<ChannelBindingDto> = {},
): ChannelBindingDto {
  return {
    id: "uuid-qs",
    guildId: "guild-1",
    channelId: "chan-1",
    channelName: "raid-night",
    channelType: "text",
    bindingPurpose: "game-announcements",
    gameId: 5,
    gameName: "Valheim",
    config: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const onSave = vi.fn();

function renderForm(overrides: Partial<ChannelBindingDto> = {}) {
  return render(
    <BindingConfigForm
      binding={makeBinding(overrides)}
      onSave={onSave}
      onCancel={vi.fn()}
      isSaving={false}
    />,
  );
}

function choosePurpose(value: string): void {
  fireEvent.change(screen.getByRole("combobox", { name: "Purpose" }), {
    target: { value },
  });
}

function saveButton(): HTMLElement {
  return screen.getByRole("button", { name: /save/i });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("BindingConfigForm — a series binding never becomes Quick Play (ROK-2413)", () => {
  it("series row + Quick Play: shows the series message and disables Save", async () => {
    renderForm({ recurrenceGroupId: SERIES_ID });
    choosePurpose("quick-play-announcements");
    expect(screen.getByRole("alert")).toHaveTextContent(
      QUICK_PLAY_SERIES_EDIT_ERROR,
    );
    expect(saveButton()).toBeDisabled();
    await userEvent.click(saveButton());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("series row + another purpose: no message and Save works", async () => {
    renderForm({ recurrenceGroupId: SERIES_ID });
    choosePurpose("quick-play-announcements");
    choosePurpose("game-announcements");
    expect(
      screen.queryByText(QUICK_PLAY_SERIES_EDIT_ERROR),
    ).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
    await userEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("non-series row + Quick Play: no message and Save sends the purpose", async () => {
    renderForm({ recurrenceGroupId: null });
    choosePurpose("quick-play-announcements");
    expect(
      screen.queryByText(QUICK_PLAY_SERIES_EDIT_ERROR),
    ).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
    await userEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith(
      "uuid-qs",
      expect.objectContaining({ bindingPurpose: "quick-play-announcements" }),
    );
  });

  it("a row with no recurrenceGroupId at all behaves as non-series", () => {
    renderForm();
    choosePurpose("quick-play-announcements");
    expect(
      screen.queryByText(QUICK_PLAY_SERIES_EDIT_ERROR),
    ).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it("a legacy Quick Play + series row opens refused; Save waits for another purpose", async () => {
    renderForm({
      bindingPurpose: "quick-play-announcements",
      recurrenceGroupId: SERIES_ID,
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      QUICK_PLAY_SERIES_EDIT_ERROR,
    );
    expect(saveButton()).toBeDisabled();
    await userEvent.click(saveButton());
    expect(onSave).not.toHaveBeenCalled();

    choosePurpose("game-announcements");
    expect(
      screen.queryByText(QUICK_PLAY_SERIES_EDIT_ERROR),
    ).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
    await userEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith(
      "uuid-qs",
      expect.objectContaining({ bindingPurpose: "game-announcements" }),
    );
  });

  it("a stale form's API refusal shows the rule sentence once", () => {
    const body = {
      message: "Invalid channel binding",
      code: QUICK_PLAY_FORBIDS_SERIES_CODE,
      field: "bindingPurpose",
      errors: [`bindingPurpose: ${QUICK_PLAY_SERIES_EDIT_ERROR}`],
    };
    const error = withErrorBody(
      withHttpStatus(
        new Error(`Invalid channel binding: ${body.errors.join(", ")}`),
        400,
      ),
      body,
    );
    const shown = bindingErrorMessage(error, []) ?? "";
    expect(shown).toContain(QUICK_PLAY_SERIES_EDIT_ERROR);
    expect(shown.split(QUICK_PLAY_SERIES_EDIT_ERROR)).toHaveLength(2);
  });
});
