// The habit a player is working on (coach/habits.ts): the card on the Plan
// page and the daily drill on the Train page.
//
//   GET /api/habits              the habit, a real example, the progress
//   GET /api/habits/drill?today= the next position of today's drill
//
// Tries at the drill's positions go to /api/train/attempt and
// /api/tactics/attempt like any other puzzle's.

import { Hono } from 'hono';
import { db } from '../db.js';
import { requireAuth } from '../auth/middleware.js';
import { dayOf } from '../chess/openingTrainer.js';
import { MIN_GAMES, SEASON_GAMES, per10Games, type Count } from '../coach/habits-rule.js';
import { habitState, reasonsAt, type Season } from '../coach/habits.js';
import { DRILL_SIZE, doneToday, nextDrill } from '../coach/habits-drill.js';
import { habitName, habitTip, habitWhat } from '../coach/habits-text.js';
import { habitOf, reasonText, type HabitKind } from '../coach/reasons.js';
import type { AnalyzedMove, Audience, Language } from '../types.js';

const router = new Hono();
router.use('*', requireAuth);

interface Voice { language: Language; audience: Audience }

const words = (kind: HabitKind, v: Voice) => ({
  kind, name: habitName(kind, v.language), what: habitWhat(kind, v.language), tip: habitTip(kind, v.language, v.audience),
});

const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** Counts for people: how often it really was, and how often that is in 10
 *  games as long as the player's games before the choice. */
const shown = (c: Count & { games: number }, games: number, movesPerGame: number) => ({
  times: c.times, in_games: c.games, games, per_10: oneDecimal(per10Games(c, movesPerGame)),
});
const lengthOf = (c: Count, games: number) => c.moves / Math.max(games, 1);

interface ExampleRow { white: string | null; black: string | null; user_color: 'white' | 'black' | null; end_time: string | null; moves_json: string }

/** The mistake the card shows. It says what went wrong, so the drill leaves
 *  this position out (habits-drill.ts). */
function exampleOf(season: Season, v: Voice) {
  if (!season.example) return null;
  const { gameId, ply } = season.example;
  const row = db.prepare(`
    SELECT g.white, g.black, g.user_color, g.end_time, a.moves_json FROM games g JOIN analyses a ON a.game_id = g.id WHERE g.id = ?
  `).get(gameId) as ExampleRow | undefined;
  if (!row) return null;
  const moves = JSON.parse(row.moves_json) as AnalyzedMove[];
  const i = moves.findIndex((m) => m.ply === ply);
  const m = moves[i];
  if (!m) return null;
  const reason = reasonsAt(moves, i).find((r) => habitOf(r) === season.habit);
  const color = row.user_color ?? 'white';
  return {
    game_id: gameId, ply, fen: m.fen_before, side: color, played_san: m.san, played_uci: m.uci,
    opponent: color === 'white' ? row.black : row.white,
    end_time: row.end_time,
    text: reason ? reasonText(reason, v.language, v.audience) : null,
  };
}

router.get('/', (c) => {
  const me = c.get('user');
  const v: Voice = me.profile;
  const today = dayOf(c.req.query('today') ?? null);
  const state = habitState(me.id);
  const { season, last } = state;
  const before = season ? season.before.tallies[season.habit] : undefined;
  const after = season ? season.after.tallies[season.habit] ?? { times: 0, moves: season.after.all.moves, games: 0 } : undefined;
  const length = season ? lengthOf(season.before.all, season.before.games) : 0;
  const lastLength = last ? lengthOf(last.result.before, last.result.beforeGames) : 0;
  return c.json({
    status: state.status,
    pending: state.pending,
    games: state.games,
    needed: MIN_GAMES,
    habit: season ? words(season.habit, v) : null,
    progress: season && before && after ? {
      games: season.after.games,
      of: SEASON_GAMES,
      before: shown(before, season.before.games, length),
      after: shown(after, season.after.games, length),
      // Half of the rate the season is measured against, which is a little
      // lower than the one before: some of a high count is always luck.
      goal_per_10: oneDecimal((season.calm * length * 10) / 2),
    } : null,
    example: season ? exampleOf(season, v) : null,
    drill: season ? { done: Math.min(DRILL_SIZE, doneToday(me.id, season, today)), size: DRILL_SIZE } : null,
    last: last ? {
      name: habitName(last.habit, v.language),
      verdict: last.verdict,
      before_per_10: oneDecimal(per10Games(last.result.before, lastLength)),
      after_per_10: oneDecimal(per10Games(last.result.after, lastLength)),
      before: { times: last.result.before.times, games: last.result.beforeGames },
      after: { times: last.result.after.times, games: last.result.afterGames },
    } : null,
  });
});

router.get('/drill', async (c) => {
  const me = c.get('user');
  const today = dayOf(c.req.query('today') ?? null);
  const { season } = habitState(me.id);
  if (!season) return c.json({ habit: null, done: 0, size: DRILL_SIZE, own: null, extra: null, on_theme: true });
  const step = await nextDrill(me.id, season, today);
  return c.json({
    habit: words(season.habit, me.profile),
    done: doneToday(me.id, season, today), size: DRILL_SIZE,
    own: step.own, extra: step.extra, on_theme: step.onTheme,
  });
});

export default router;
