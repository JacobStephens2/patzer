// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import i18n from '../i18n';
import type { DrillData } from '../lib/habit';

interface BoardProps { fen: string; movable: boolean; onMove: (uci: string) => void }
const { get, post, board } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), board: { current: null as null | BoardProps } }));
vi.mock('../api', () => ({ api: { get, post } }));
vi.mock('../state/auth', () => ({ useAuth: () => ({ user: { profile: { board_theme: 'green' } } }) }));
vi.mock('../components/ChessBoard', () => ({ default: (p: BoardProps) => { board.current = p; return <div data-testid="board" />; } }));
vi.mock('../components/CoachPanel', () => ({ default: () => null }));

import Train from './Train';

const habit = { kind: 'missed_fork', name: 'Missed chances', what: 'You miss them.', tip: 'Look at every check first.' };
const own = {
  game_id: 3, ply: 1, fen: 'r3k3/8/8/3N4/8/8/P7/4K3 w - - 0 20', side_to_move: 'white' as const, played_san: 'Kd2', played_uci: 'e1d2',
  best_san: 'Nc7+', best_uci: 'd5c7', best_pv: ['Nc7+'], line: ['d5c7'], line_san: ['Nc7+'], classification: 'blunder', centipawn_loss: 500,
  eval_before_cp: 450, eval_after_cp: 0, end_time: null, white: 'me', black: 'Bob', review: false,
};
const step = (over: Partial<DrillData>): DrillData => ({ habit, done: 0, size: 5, own: null, extra: null, on_theme: true, ...over });

let steps: DrillData[];
function show() {
  get.mockImplementation((path: string) => {
    if (path.startsWith('/api/habits/drill')) return Promise.resolve(steps.length > 1 ? steps.shift() : steps[0]);
    if (path.startsWith('/api/coach/status')) return Promise.resolve({ configured: false });
    return Promise.resolve({ solved: 0, attempted: 0, due: 0, rating: 1200, played: 0 });
  });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/train?drill=habit']}><Train /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { get.mockReset(); post.mockReset(); });
afterEach(cleanup);

describe('the habit drill', () => {
  it('shows an own position without its answer, records the solve and says when it is back', async () => {
    const due = new Date(); due.setDate(due.getDate() + 3);
    const day = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
    post.mockResolvedValue({ counted: true, done: false, due_on: day });
    steps = [step({ own }), step({ done: 1, own: { ...own, game_id: 4 } })];
    const { container } = show();
    expect(await screen.findByRole('heading', { name: 'Missed chances' })).toBeTruthy();
    expect(screen.getByText('0 of 5 today')).toBeTruthy();
    expect(container.textContent).not.toContain('Nc7');

    act(() => board.current!.onMove('d5c7'));
    await waitFor(() => expect(screen.getByText(/comes back in 3 days/)).toBeTruthy());
    expect(post).toHaveBeenCalledWith('/api/train/attempt', expect.objectContaining({ game_id: 3, ply: 1, solved: true }));

    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByText('1 of 5 today')).toBeTruthy();
  });

  it('tops up with the puzzle set and counts that try for the drill', async () => {
    post.mockResolvedValue({ rating: 1210, delta: 10 });
    steps = [step({ extra: { id: 'abc', fen: 'r3k3/8/8/3N4/8/8/P7/4K3 b - - 0 20', moves: ['e8f8', 'd5c7'], rating: 1200, themes: ['fork'] } })];
    show();
    expect(await screen.findByText(/here is a puzzle on the same idea/)).toBeTruthy();
    await waitFor(() => expect(board.current!.movable).toBe(true), { timeout: 3000 });
    act(() => board.current!.onMove('d5c7'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tactics/attempt', expect.objectContaining({ id: 'abc', solved: true, drill: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })));
  });

  it('stops after today\'s set and offers one more', async () => {
    steps = [step({ done: 5, own })];
    show();
    expect(await screen.findByRole('heading', { name: 'Done for today!' })).toBeTruthy();
    expect(screen.queryByTestId('board')).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to the plan' }).getAttribute('href')).toBe('/plan');
    fireEvent.click(screen.getByRole('button', { name: 'One more' }));
    expect(await screen.findByTestId('board')).toBeTruthy();
  });

  it('without a habit leads back instead of showing an empty board', async () => {
    steps = [step({ habit: null })];
    show();
    expect(await screen.findByText('There is no habit to drill yet.')).toBeTruthy();
  });
});
