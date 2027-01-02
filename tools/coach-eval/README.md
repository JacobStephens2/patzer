# Coach exam

Measures whether the Coach tells the truth and gives the real reason for a mistake, on real amateur games. It compares any two versions of the server. Nothing here ships with Patzer.

Needs Stockfish (`STOCKFISH_PATH`), Python 3 with `python-chess`, and `npm ci` in both versions.

## Steps

1. **Cases.** `npx tsx tools/coach-eval/make-cases.mts games.pgn cases.json 200 0 1`. The PGN needs `[%eval]` comments, such as the public Lichess database (CC0). Use games no builder has seen, then keep the file away from whoever changes the coach.
2. **Answers.** Run `run.mts` once per version, on the same cases:
   `npx tsx tools/coach-eval/run.mts <repo>/server cases.json new.jsonl new plain explain 0 200`.
   For a paid model, use `openrouter:MODEL` in place of `plain`. It prints the calls, tokens and cost at the end. It needs a key for openrouter.ai: `OPENROUTER_API_KEY`, or a network secret of a cloud environment with `NODE_USE_ENV_PROXY=1`.
   `plain` is the text without an AI model. `llm` uses the model at `http://127.0.0.1:18080` (`local-model.mjs` serves a small local one).
   Check that no line has `"source":"error"`. An overloaded local model once timed out on every answer, and the file still looked complete.
3. **Flag doubtful claims.** `judge/run_judge.sh new.jsonl out/`. The judge was written apart from the coach. Use its flags only: its score for reasons did not agree with human-style reading.
4. **Blind reading.** `blind.py` makes shuffled files with old and new unlabelled. Give each reader one file from `reading/` and the rubric, never `key/`.
5. **Count.** `python3 blind.py score cases.json <dir>`. Quote the estimated rate of false statements, not the share the judge found: it misses some. To show a rate under 10 per 1,000, read about 400 accepted claims; the 70 used so far are too few.

## Exams

| File | State |
|---|---|
| `exams/development.json` | 150 cases to work on freely |
| `exams/exam1.json`, `exams/exam2.json` | 300 each. Used, and their misses were shown to the builders, so they are development data now |
| `exams/exam3.json` | 200. No builder saw it before the result below. Published here, so the next claim needs new games |
| `exams/exam3/` | Both versions' answers, the blind files, the grades so far and the key |
| `exams/exam4.json`, `exams/exam4/` | 320, from March 2026. Only for counting false statements. Answers, readers' files and grades. Published, so the next claim needs new games |
| `exams/habit-levels.jsonl.gz` | Input for `server/scripts/habit-levels.ts`; players are numbers |

## Exam 3 so far

Old is v7.37.1; new is the `claude/big-bets-i053ks` branch. Readers were separate Claude agents with an engine, not strong human players.

| | Old | New |
|---|---|---|
| Main reason correct, no AI model (200) | 83 | 162 |
| Wrong reason | 10 | 0 |
| Preferred (31 ties) | 17 | 152 |
| Small local model: false sentences in 20 replies | 19 | 3 |
| Small local model: false sentences in 20 hints | 8 | 5 |

## Exam 4: false statements without an AI model

Readers followed `RUBRIC_STATEMENTS.md` and read every statement, with no automatic judge in between. Old figures for comparison come from exam 3: roughly 50 to 60 per 1,000.

| Commit | New explanations | Statements | False | Per 1,000 (95% interval) |
|---|---|---|---|---|
| `b80b47c` | 300 | 811 | 11 | 14 (7 to 24) |
| `5c68f7f` | 260 | 620 | 5 | 8 (3 to 19) |
| `aa5c345` (`exam4.json`) | 320 | 852 | 2 | 2 (0.3 to 8.5) |

Each round used games no one had seen and its errors were fixed before the next. The two from the last round are fixed in `8a7ad4b`. Another 20 statements in the last round were arguable, mostly "after this move" for something that happens one move later. Each statement had one reader, a Claude agent with python-chess.

### Worded by a small local model

20 of these positions, Gemma 3 4B, commit `8a7ad4b`. Three answers timed out. One reader: `reading/model.json` and `reading/grades_model.json`.

| | Texts | Statements | False | Arguable |
|---|---|---|---|---|
| Hints | 18 | 21 | 3 | 0 |
| Replies | 19 | 48 | 0 | 5 |
| Explanations | 20 | 50 | 0 | 4 |

All three false ones came from the coach's own wording: a guarded piece under attack was called loose. It did so in 32 of 320 hints and is fixed since. The sample is too small to show a rate under 10 per 1,000.

## Exam 3 leftovers

**Not graded yet:** `reading/claims_0.json`, `claims_1.json` (false statements without a model) and `live_0.json` (40 explanations worded by the small model). Write `grades_<name>.json` next to them and run `python3 blind.py score exams/exam3.json exams/exam3`.
