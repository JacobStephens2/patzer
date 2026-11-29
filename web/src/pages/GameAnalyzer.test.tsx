// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';

const { get, post } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../api', () => ({
  api: { get, post, put: vi.fn(), patch: vi.fn(), del: vi.fn() },
}));

vi.mock('../components/ChessBoard', () => ({
  default: () => <div data-testid="chess-board" />,
}));

import i18n from '../i18n';
import { useAuth } from '../state/auth';
import GameAnalyzer from './GameAnalyzer';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useAuth.setState({
    loading: false,
    setupRequired: false,
    user: {
      id: 1,
      username: 'dad',
      role: 'user',
      created_at: '2026-11-29 12:00:00',
      profile: {
        user_id: 1,
        display_name: 'Dad',
        avatar_emoji: '♟',
        language: 'en',
        audience: 'intermediate',
        chesscom_username: 'mrs97',
        lichess_username: null,
        coach_behavior: 'on_demand',
        hint_mode: 'depth',
        hint_depth: 12,
        hint_duration_ms: 2_500,
        tts_enabled: 0,
        tts_voice: null,
        tts_rate: 1,
        tts_pitch: 1,
        board_theme: 'wood',
        piece_set: 'cburnett',
        site_theme: 'auto',
        blunder_warning: 1,
        sound_enabled: 0,
        sound_set: 'classic',
        move_sound_set: 'classic',
        kid_piece_emotions: 0,
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAuth.setState({ user: null });
});

function renderAnalyzer() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/review/1']}>
        <Routes>
          <Route path="/review/:id" element={<GameAnalyzer />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('GameAnalyzer live hints on the move card', () => {
  async function showRookMove({ played, best, hint, hasAnalysis = true }: {
    played: 'Rb5' | 'Rb2'; best?: 'Rb5' | 'Rb2'; hint?: 'Rb5' | 'Rb2'; hasAnalysis?: boolean;
  }) {
    const chess = new Chess('8/7k/8/8/8/8/8/1R5K w - - 0 1');
    const move = chess.move(played);
    chess.move('Kg6');
    const rookUci = (san: string) => `b1b${san.at(-1)}`;
    const moves = [{
      ply: 1, san: played, uci: rookUci(played), fen_before: move.before, fen_after: move.after,
      best_move_san: best, best_move_uci: best && rookUci(best), best_pv: best ? [best, 'Kg6'] : [],
      eval_before_cp: -120, eval_after_cp: -240, centipawn_loss: 120, classification: 'mistake',
    }];
    const analysis = { depth: 16, accuracy_white: 90, accuracy_black: 85 };
    let analyzed = hasAnalysis;
    get.mockImplementation(async (path: string) => {
      if (path === '/api/games/1') return {
        game: { id: 1, pgn: chess.pgn(), white: 'Player', black: 'Stockfish', user_color: 'white' },
        live_hints: hint ? { 1: { san: hint, uci: rookUci(hint) } } : undefined,
        analysis: analyzed ? { ...analysis, moves_json: JSON.stringify(moves) } : null,
      };
      return {};
    });
    post.mockImplementation(async (path: string) => {
      if (path !== '/api/analyze') return {};
      analyzed = true;
      return { analysis: { ...analysis, moves, key_moments: [] }, cached: false };
    });
    renderAnalyzer();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  }

  it('names the latest hint without saying the earlier move followed it', async () => {
    await showRookMove({ played: 'Rb5', hint: 'Rb2', best: 'Rb2' });
    expect(screen.getByText('The live hint was Rb2.')).toBeDefined();
    expect(screen.getByText('Game Review also suggests Rb2.')).toBeDefined();
    expect(screen.queryByText(/You followed the live hint/)).toBeNull();
  });

  it('explains the review alternative with its line and the followed move’s evaluation', async () => {
    await showRookMove({ played: 'Rb2', hint: 'Rb2', best: 'Rb5' });
    expect(screen.getByText('You followed the live hint Rb2.')).toBeDefined();
    expect(screen.getByText('Game Review suggests Rb5 here.')).toBeDefined();
    expect(screen.getByText('Review line · Rb5 Kg6')).toBeDefined();
    expect(screen.getByText('From White’s perspective, Rb5 scores −1.20 versus −2.40 after Rb2.')).toBeDefined();
    expect(screen.queryByText(/deeper/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.queryByText(/live hint/i)).toBeNull();
  });

  it('confirms agreement and explains the disadvantage still present', async () => {
    await showRookMove({ played: 'Rb2', hint: 'Rb2', best: 'Rb2' });
    expect(screen.getByText('You followed the live hint Rb2.')).toBeDefined();
    expect(screen.getByText('Game Review also suggests Rb2.')).toBeDefined();
    expect(screen.getByText('Game Review still favors Black (−1.20 from White’s perspective).')).toBeDefined();
  });

  it('does not attribute the played move’s evaluation to the unplayed hint', async () => {
    await showRookMove({ played: 'Rb5', hint: 'Rb2', best: 'Rb5' });
    expect(screen.getByText('The live hint was Rb2.')).toBeDefined();
    expect(screen.getByText('Game Review suggests Rb5 here.')).toBeDefined();
    expect(screen.getByText('Game Review evaluates Rb5 at −1.20 from White’s perspective.')).toBeDefined();
    expect(screen.queryByText(/versus/)).toBeNull();
  });

  it('shows a saved hint before analysis is available', async () => {
    await showRookMove({ played: 'Rb2', hint: 'Rb2', hasAnalysis: false });
    expect(screen.getByText('You followed the live hint Rb2.')).toBeDefined();
    expect(screen.queryByText(/Game Review suggests/)).toBeNull();
  });

  it('keeps the usual review after analyzing an old game with no saved hint', async () => {
    await showRookMove({ played: 'Rb5', best: 'Rb2', hasAnalysis: false });
    fireEvent.click(screen.getByRole('button', { name: 'Run engine analysis' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('best: Rb2')).toBeDefined();
    expect(screen.queryByText(/live hint/i)).toBeNull();
  });
});

describe('GameAnalyzer → live analysis progress', () => {
  it('polls /api/analyze/status while analyzing, updates % and progress bar, and stops on completion', async () => {
    let resolveAnalyze!: (value: unknown) => void;
    const analyzePromise = new Promise((resolve) => {
      resolveAnalyze = resolve;
    });

    const statusReplies = [
      { analyzing: true, game_id: 1, done: 2, total: 4, percent: 50 },
      { analyzing: true, game_id: 1, done: 3, total: 4, percent: 75 },
    ];
    let resolveStatus!: (value: unknown) => void;
    let statusIdx = 0;

    get.mockImplementation(async (path: string) => {
      if (path === '/api/games/1') {
        return {
          game: {
            id: 1,
            pgn: '1. e4 e5 2. Nf3 Nc6',
            white: 'Dad',
            black: 'Opponent',
            result: '1-0',
            user_color: 'white',
          },
          analysis: null,
        };
      }
      if (path === '/api/games/1/review') return { review: null };
      if (path === '/api/coach/status') return { configured: false };
      if (path === '/api/analyze/status?game_id=1') {
        if (statusIdx === 0) {
          statusIdx++;
          return new Promise((resolve) => { resolveStatus = resolve; });
        }
        const reply = statusReplies[Math.min(statusIdx, statusReplies.length - 1)];
        statusIdx++;
        return reply;
      }
      return {};
    });

    post.mockImplementation(async (path: string) => {
      if (path === '/api/analyze') return analyzePromise;
      return {};
    });

    const view = renderAnalyzer();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const runBtn = screen.getByRole('button', { name: /run engine analysis/i });
    fireEvent.click(runBtn);

    expect(screen.getByRole('button', { name: /Analyzing… \(…%\)/ })).toBeDefined();
    expect(screen.queryByRole('progressbar')).toBeNull();

    await act(async () => {
      resolveStatus(statusReplies[0]);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('button', { name: /Analyzing… \(50%\)/ })).toBeDefined();
    const bar50 = screen.getByRole('progressbar');
    expect(bar50.getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByText(/2 \/ 4/)).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.getByRole('button', { name: /Analyzing… \(75%\)/ })).toBeDefined();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('75');
    expect(screen.getByText(/3 \/ 4/)).toBeDefined();

    const callsAtFinish = get.mock.calls.filter(([p]) => String(p).startsWith('/api/analyze/status')).length;
    await act(async () => {
      resolveAnalyze({
        analysis: {
          depth: 16,
          accuracy_white: 90,
          accuracy_black: 85,
          estimated_elo_white: 1500,
          estimated_elo_black: 1400,
          performance_white: 1500,
          performance_black: 1400,
          opening_eco: 'C44',
          opening_name: 'King Knight Opening',
          key_moments: [],
          phase_split: null,
          moves: [],
        },
        cached: false,
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.queryByRole('progressbar')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    const callsAfter = get.mock.calls.filter(([p]) => String(p).startsWith('/api/analyze/status')).length;
    expect(callsAfter).toBe(callsAtFinish);

    view.unmount();
  });

  it('stops polling when unmounted mid-analysis', async () => {
    const neverResolves = new Promise(() => {});
    get.mockImplementation(async (path: string) => {
      if (path === '/api/games/1') {
        return {
          game: { id: 1, pgn: '1. e4 e5', white: 'Dad', black: 'Opponent', result: '1-0', user_color: 'white' },
          analysis: null,
        };
      }
      if (path === '/api/games/1/review') return { review: null };
      if (path === '/api/coach/status') return { configured: false };
      if (path === '/api/analyze/status?game_id=1') {
        return { analyzing: true, game_id: 1, done: 1, total: 2, percent: 50 };
      }
      return {};
    });
    post.mockImplementation(async (path: string) => (path === '/api/analyze' ? neverResolves : {}));

    const view = renderAnalyzer();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('button', { name: /run engine analysis/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const callsBeforeUnmount = get.mock.calls.filter(([p]) => String(p).startsWith('/api/analyze/status')).length;
    view.unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const callsAfterUnmount = get.mock.calls.filter(([p]) => String(p).startsWith('/api/analyze/status')).length;
    expect(callsAfterUnmount).toBe(callsBeforeUnmount);
  });
});

it('does not assign the scored line to a different review recommendation', async () => {
  const chess = new Chess('8/7k/8/8/8/8/8/1R5K w - - 0 1');
  const played = chess.move('Rb2');
  chess.move('Kg6');
  get.mockImplementation(async (path: string) => {
    if (path !== '/api/games/1') return {};
    return {
      game: { id: 1, pgn: chess.pgn(), white: 'Player', black: 'Stockfish', user_color: 'white' },
      live_hints: { 1: { san: 'Rb2', uci: 'b1b2' } },
      analysis: {
        depth: 16, accuracy_white: 90, accuracy_black: 85,
        moves_json: JSON.stringify([{
          ply: 1, san: 'Rb2', uci: 'b1b2', fen_before: played.before, fen_after: played.after,
          best_move_san: 'Rb5', best_move_uci: 'b1b5', best_pv: ['Rb2', 'Kg6'],
          eval_before_cp: -120, eval_after_cp: -240, centipawn_loss: 120, classification: 'mistake',
        }]),
      },
    };
  });

  renderAnalyzer();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));

  expect(screen.getByText('Game Review suggests Rb5 here.')).toBeDefined();
  expect(screen.queryByText(/Rb5 scores|Game Review evaluates Rb5 at/)).toBeNull();
});
