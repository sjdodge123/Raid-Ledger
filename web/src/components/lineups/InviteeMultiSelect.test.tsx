/**
 * Tests for InviteeMultiSelect (ROK-1065).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InviteeMultiSelect } from './InviteeMultiSelect';

vi.mock('../../lib/api-client', () => ({
  getPlayers: vi.fn(),
}));

import { getPlayers } from '../../lib/api-client';

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

const makeResponse = (
  members: Array<{
    id: number;
    username: string;
    discordId: string | null;
    steamLinked?: boolean;
    discordLinked?: boolean;
  }>,
) => ({
  data: members.map((m) => ({
    id: m.id,
    username: m.username,
    avatar: null,
    discordId: m.discordId,
    steamLinked: m.steamLinked ?? true,
    ...(m.discordLinked === undefined ? {} : { discordLinked: m.discordLinked }),
  })),
  meta: { total: members.length, page: 1, limit: 20, hasMore: false },
});

describe('InviteeMultiSelect', () => {
  beforeEach(() => {
    vi.mocked(getPlayers).mockReset();
  });

  it('renders every guild member and flags non-Discord-linked rows', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      makeResponse([
        { id: 1, username: 'alice', discordId: 'd-1' },
        { id: 2, username: 'bob', discordId: null },
        { id: 3, username: 'carol', discordId: 'd-3' },
      ]),
    );

    renderWithClient(<InviteeMultiSelect value={[]} onChange={() => {}} />);

    expect(await screen.findByTestId('invitee-option-1')).toBeInTheDocument();
    expect(screen.getByTestId('invitee-option-2')).toBeInTheDocument();
    expect(screen.getByTestId('invitee-option-3')).toBeInTheDocument();
    expect(
      screen.getByTestId('invitee-option-2').textContent,
    ).toMatch(/No Discord/i);
  });

  it('toggles selection via checkbox and invokes onChange with the new id array', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      makeResponse([
        { id: 11, username: 'dan', discordId: 'd-11' },
        { id: 12, username: 'eve', discordId: 'd-12' },
      ]),
    );
    const onChange = vi.fn();

    renderWithClient(
      <InviteeMultiSelect value={[11]} onChange={onChange} />,
    );

    const row12 = await screen.findByTestId('invitee-option-12');
    fireEvent.click(row12.querySelector('input[type="checkbox"]')!);
    expect(onChange).toHaveBeenCalledWith([11, 12]);

    const row11 = screen.getByTestId('invitee-option-11');
    fireEvent.click(row11.querySelector('input[type="checkbox"]')!);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('renders the selection count hint when at least one invitee is picked', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      makeResponse([{ id: 7, username: 'frank', discordId: 'd-7' }]),
    );

    renderWithClient(<InviteeMultiSelect value={[7]} onChange={() => {}} />);

    expect(await screen.findByText(/1 invitee selected/i)).toBeInTheDocument();
  });
});

describe('InviteeMultiSelect — Steam link badge (ROK-1530 TD-2)', () => {
  beforeEach(() => {
    vi.mocked(getPlayers).mockReset();
  });

  it('flags members with no linked Steam account and leaves linked ones unflagged', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      makeResponse([
        { id: 21, username: 'grace', discordId: 'd-21', steamLinked: true },
        { id: 22, username: 'heidi', discordId: 'd-22', steamLinked: false },
      ]),
    );

    renderWithClient(<InviteeMultiSelect value={[]} onChange={() => {}} />);

    expect(
      (await screen.findByTestId('invitee-option-22')).textContent,
    ).toMatch(/No Steam linked — limited data/i);
    expect(screen.getByTestId('invitee-option-21').textContent).not.toMatch(
      /No Steam linked/i,
    );
  });
});

describe('InviteeMultiSelect — discordLinked flag (ROK-2420)', () => {
  beforeEach(() => {
    vi.mocked(getPlayers).mockReset();
  });

  it('prefers the server discordLinked flag over the raw id', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      makeResponse([
        { id: 31, username: 'ivan', discordId: null, discordLinked: true },
        { id: 32, username: 'judy', discordId: 'd-32', discordLinked: false },
      ]),
    );

    renderWithClient(<InviteeMultiSelect value={[]} onChange={() => {}} />);

    expect((await screen.findByTestId('invitee-option-31')).textContent).not.toMatch(/No Discord/i);
    expect(screen.getByTestId('invitee-option-32').textContent).toMatch(/No Discord/i);
  });

  it('falls back to the raw id when a legacy payload has no discordLinked', async () => {
    vi.mocked(getPlayers).mockResolvedValue(
      makeResponse([
        { id: 41, username: 'kim', discordId: 'd-41' },
        { id: 42, username: 'lee', discordId: null },
      ]),
    );

    renderWithClient(<InviteeMultiSelect value={[]} onChange={() => {}} />);

    expect((await screen.findByTestId('invitee-option-41')).textContent).not.toMatch(/No Discord/i);
    expect(screen.getByTestId('invitee-option-42').textContent).toMatch(/No Discord/i);
  });
});
