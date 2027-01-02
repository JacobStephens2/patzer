// The top of the Plan page: the one habit the player is working on, a real
// example from their own game, how the games since then compare with the ones
// before, and the button that starts today's drill (server: coach/habits.ts).

import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Repeat, Target } from 'lucide-react';
import ChessBoard from './ChessBoard';
import { habitBars, habitQuery, type HabitExample } from '../lib/habit';
import { isRtl } from '../lib/languages';
import { useAuth } from '../state/auth';

export default function HabitCard() {
  const { t, i18n } = useTranslation();
  const { data } = useQuery({
    ...habitQuery(i18n.language),
    // A long history is read in the background on the first visit.
    refetchInterval: (q) => (q.state.data?.pending ? 1500 : false),
  });
  if (!data) return null;
  const num = (n: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1, numberingSystem: 'latn' }).format(n);

  const last = data.last && (
    <p className="flex items-start gap-2 rounded-md bg-chesscom-100 px-3 py-2 text-xs text-chesscom-700 dark:bg-chesscom-900 dark:text-chesscom-200">
      {data.last.verdict === 'open'
        ? <Repeat className="mt-px h-4 w-4 shrink-0 text-chesscom-400" />
        : <Check className="mt-px h-4 w-4 shrink-0 text-green-600 dark:text-green-400" />}
      <span>
        {t(`plan.habit.last.${data.last.verdict}`, {
          name: data.last.name, before: num(data.last.before_per_10), after: num(data.last.after_per_10),
          beforeTimes: data.last.before.times, beforeGames: data.last.before.games, afterTimes: data.last.after.times, afterGames: data.last.after.games,
        })}
      </span>
    </p>
  );

  if (!data.habit || !data.progress) {
    const reading = data.pending > 0;
    const collecting = data.status === 'collecting';
    return (
      <section className="card space-y-3 p-4 sm:p-5" aria-label={t('plan.habit.label')}>
        <Label />
        <h2 className="text-lg font-bold leading-snug">{collecting || reading ? t('plan.habit.collectingTitle') : t('plan.habit.noneTitle')}</h2>
        <p className="text-sm text-chesscom-600 dark:text-chesscom-200">
          {collecting || reading ? t('plan.habit.collectingText', { needed: data.needed }) : t('plan.habit.noneText', { games: data.games })}
        </p>
        {reading
          ? <p className="text-xs text-chesscom-500 dark:text-chesscom-300">{t('plan.habit.reading', { count: data.pending })}</p>
          : collecting && (
            <>
              <div className="h-2 overflow-hidden rounded-full bg-chesscom-100 dark:bg-chesscom-900">
                <div className="h-full bg-board-dark" style={{ width: `${Math.min(100, (data.games / data.needed) * 100)}%` }} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-chesscom-500 dark:text-chesscom-300">{t('plan.habit.collected', { games: data.games, needed: data.needed })}</span>
                <Link to="/review" className="btn-secondary text-sm">{t('plan.habit.analyze')} <ArrowRight className="h-4 w-4" /></Link>
              </div>
            </>
          )}
        {last}
      </section>
    );
  }

  const { habit, progress: p, drill } = data;
  const bars = habitBars(p);
  const doneToday = !!drill && drill.done >= drill.size;
  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-label={t('plan.habit.label')}>
      <div>
        <Label />
        <h2 className="mt-1 text-xl font-bold leading-snug text-chesscom-900 dark:text-chesscom-100">{habit.name}</h2>
        <p className="mt-1 text-sm text-chesscom-600 dark:text-chesscom-200">{habit.what}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-6">
        {data.example && <Example example={data.example} />}

        <div className="flex flex-col gap-3">
          <div className="space-y-2">
            <Bar label={t('plan.habit.before')} value={t('plan.habit.per10', { n: num(p.before.per_10) })} width={bars.before} goal={bars.goal} tone="bg-chesscom-300 dark:bg-chesscom-400" />
            <Bar
              label={t('plan.habit.since')}
              value={bars.early ? t('plan.habit.tooEarly') : t('plan.habit.per10', { n: num(p.after.per_10) })}
              width={bars.after} goal={bars.goal} tone="bg-green-400"
            />
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-chesscom-500 dark:text-chesscom-300">
              <span>{t('plan.habit.gameOf', { games: p.games, of: p.of })}</span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-3 w-0.5 rounded bg-chesscom-900 dark:bg-white" />
                {t('plan.habit.goal', { n: num(p.goal_per_10) })}
              </span>
            </div>
            <p className="text-xs text-chesscom-500 dark:text-chesscom-300">
              {t(p.games > 0 ? 'plan.habit.counts' : 'plan.habit.countsBefore', { after: p.after.times, games: p.after.games, before: p.before.times, beforeGames: p.before.games })}
            </p>
          </div>

          <p className="rounded-md bg-board-dark/10 px-3 py-2 text-sm text-chesscom-800 dark:text-chesscom-100">{habit.tip}</p>

          <Link to="/train?drill=habit" className="btn-primary mt-auto w-full text-sm">
            {doneToday ? t('plan.habit.again') : drill && drill.done > 0 ? t('plan.habit.continue', { done: drill.done, size: drill.size }) : t('plan.habit.start')}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
      {last}
    </section>
  );
}

function Label() {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-chesscom-500 dark:text-chesscom-300">
      <Target className="h-3.5 w-3.5 text-board-dark" /> {t('plan.habit.label')}
    </div>
  );
}

function Example({ example }: { example: HabitExample }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  // Without the isolate "Nc7+" shows as "+Nc7" in a right-to-left sentence.
  const move = isRtl(i18n.language) ? `\u2066${example.played_san}\u2069` : example.played_san;
  const arrow = { orig: example.played_uci.slice(0, 2), dest: example.played_uci.slice(2, 4), brush: 'red' };
  return (
    // The whole example opens the game there. The board itself takes no taps:
    // it is a picture, and it must not stop a thumb that is scrolling by.
    <Link to={`/review/${example.game_id}?ply=${example.ply}`} className="flex items-start gap-3 rounded-lg sm:gap-4">
      <div className={`pointer-events-none w-36 shrink-0 sm:w-48 [&_coords]:hidden board-theme-${user?.profile.board_theme ?? 'green'}`} aria-hidden="true">
        <ChessBoard fen={example.fen} orientation={example.side} turnColor={example.side} arrows={[arrow] as never} />
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <div className="text-xs text-chesscom-500 dark:text-chesscom-300 [overflow-wrap:anywhere]">
          {example.opponent ? t('plan.habit.example', { name: example.opponent }) : t('plan.habit.exampleNoName')}
        </div>
        <div className="mt-1 font-semibold text-chesscom-900 dark:text-chesscom-100">{t('plan.habit.played', { move })}</div>
        {example.text && <p className="mt-1 text-chesscom-600 dark:text-chesscom-200" dir="auto">{example.text}</p>}
        <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-green-700 dark:text-green-400">
          {t('plan.habit.open')} <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </Link>
  );
}

function Bar({ label, value, width, goal, tone }: { label: string; value: string; width: number; goal: number; tone: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-chesscom-600 dark:text-chesscom-200">{label}</span>
        <span className="font-semibold tabular-nums text-chesscom-900 dark:text-chesscom-100">{value}</span>
      </div>
      <div className="relative mt-1 h-2.5 rounded-full bg-chesscom-100 dark:bg-chesscom-900">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
        <span aria-hidden="true" className="absolute -inset-y-0.5 w-0.5 rounded bg-chesscom-900 dark:bg-white" style={{ insetInlineStart: `${goal}%` }} />
      </div>
    </div>
  );
}
