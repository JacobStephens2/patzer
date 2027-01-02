// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import i18n from '../i18n';
import type { HabitData } from '../lib/habit';
import { habitBars } from '../lib/habit';

const { get, boards } = vi.hoisted(() => ({ get: vi.fn(), boards: [] as { fen: string; orientation: string; arrows: { orig: string; dest: string }[] }[] }));
vi.mock('../api', () => ({ api: { get, post: vi.fn() } }));
vi.mock('../state/auth', () => ({ useAuth: () => ({ user: { profile: { board_theme: 'green' } } }) }));
vi.mock('./ChessBoard', () => ({ default: (p: (typeof boards)[number]) => { boards.push(p); return <div data-testid="board" />; } }));

import HabitCard from './HabitCard';

const FEN = 'r3k3/8/8/3N4/8/8/P7/4K3 w - - 0 20';
const active: HabitData = {
  status: 'active', pending: 0, games: 40, needed: 15,
  habit: { kind: 'loose_piece', name: 'Leaving pieces unprotected', what: 'You leave pieces where they can be taken.', tip: 'Before you move, look at every piece.' },
  progress: {
    games: 12, of: 30, goal_per_10: 3.4,
    before: { times: 31, in_games: 22, games: 40, per_10: 7.6 },
    after: { times: 5, in_games: 4, games: 12, per_10: 4.1 },
  },
  example: { game_id: 7, ply: 31, fen: FEN, side: 'white', played_san: 'Kd2', played_uci: 'e1d2', opponent: 'Bob', end_time: null, text: 'Nc7+ hits the king and the rook.' },
  drill: { done: 0, size: 5 },
  last: null,
};

function show(data: HabitData) {
  get.mockResolvedValue(data);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><HabitCard /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { boards.length = 0; get.mockReset(); });
afterEach(cleanup);

describe('the habit card', () => {
  it('shows the habit, the example with the move that was played, and one button', async () => {
    show(active);
    expect(await screen.findByRole('heading', { name: 'Leaving pieces unprotected' })).toBeTruthy();
    expect(boards[0]).toMatchObject({ fen: FEN, orientation: 'white', arrows: [{ orig: 'e1', dest: 'd2' }] });
    expect(screen.getByText('You played Kd2.')).toBeTruthy();
    expect(screen.getByText('Nc7+ hits the king and the rook.')).toBeTruthy();
    expect(screen.getByText('7.6 in 10 games')).toBeTruthy();
    expect(screen.getByText('4.1 in 10 games')).toBeTruthy();
    expect(screen.getByText('12 of 30 games')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    const start = screen.getByRole('link', { name: /Start today's drill/ });
    expect(start.getAttribute('href')).toBe('/train?drill=habit');
    // The example opens the game at that move.
    expect(screen.getByRole('link', { name: /See it in the game/ }).getAttribute('href')).toBe('/review/7?ply=31');
  });

  it('keeps the move readable in a right-to-left sentence', async () => {
    await i18n.changeLanguage('ar');
    try {
      show({ ...active, example: { ...active.example!, played_san: 'Nc7+' } });
      // Without the isolate the browser puts the "+" in front: "+Nc7".
      expect((await screen.findByText(/Nc7\+/, { selector: '.font-semibold' })).textContent).toContain('\u2066Nc7+\u2069');
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('says what was counted lately, and does not call it a trait', async () => {
    show({ ...active, progress: { ...active.progress!, games: 0, after: { times: 0, in_games: 0, games: 0, per_10: 0 } } });
    expect(await screen.findByText('Among your costliest mistakes lately')).toBeTruthy();
    expect(screen.getByText('Counted: 31 (games: 40).')).toBeTruthy();
  });

  it('claims nothing from the first few games', async () => {
    show({ ...active, progress: { ...active.progress!, games: 2, after: { times: 0, in_games: 0, games: 2, per_10: 0 } } });
    expect(await screen.findByText('too early to tell')).toBeTruthy();
  });

  it('says where today\'s drill stands', async () => {
    show({ ...active, drill: { done: 2, size: 5 } });
    expect(await screen.findByRole('link', { name: /Go on with the drill \(2 of 5\)/ })).toBeTruthy();
    cleanup();
    show({ ...active, drill: { done: 5, size: 5 } });
    expect(await screen.findByRole('link', { name: /Done for today/ })).toBeTruthy();
  });

  it('asks for more games before naming a habit, and links to where to analyze them', async () => {
    show({ ...active, status: 'collecting', games: 6, habit: null, progress: null, example: null, drill: null });
    expect(await screen.findByText('6 of 15 analyzed games')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Analyze games/ }).getAttribute('href')).toBe('/review');
    expect(screen.queryByTestId('board')).toBeNull();
  });

  it('tells honestly how the last habit ended', async () => {
    const last = { name: 'Weak back rank', before_per_10: 5, after_per_10: 4.8, before: { times: 20, games: 40 }, after: { times: 14, games: 30 } };
    show({ ...active, last: { ...last, verdict: 'open' } });
    // Counts, and no claim.
    expect(await screen.findByText('Last time you worked on “Weak back rank”: 5 in 10 games before, 4.8 after that. Counted: 20 (games: 40), then 14 (games: 30).')).toBeTruthy();
    cleanup();
    show({ ...active, last: { ...last, after_per_10: 1.2, verdict: 'fixed' } });
    expect(await screen.findByText(/Weak back rank, is fixed: from 5 down to 1.2/)).toBeTruthy();
  });
});

describe('the bars', () => {
  const p = active.progress!;
  it('share one scale with the goal mark', () => {
    expect(habitBars(p)).toEqual({ before: 100, after: 53.9, goal: 44.7, early: false });
  });
  it('grow past the old rate when it got worse', () => {
    const b = habitBars({ ...p, after: { ...p.after, per_10: 15.2 } });
    expect(b).toMatchObject({ before: 50, after: 100 });
  });
});
