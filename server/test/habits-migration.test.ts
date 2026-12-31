import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

// An install from before the habit season, with games, analyses and puzzle
// tries in it: the first start afterwards must keep every row and work.

const dir = mkdtempSync(join(tmpdir(), 'patzer-habits-old-'));
process.env.DB_PATH = join(dir, 'old.db');

function oldInstall() {
  const db = new Database(process.env.DB_PATH!);
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','user')), created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE games (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL CHECK(source IN ('chesscom','lichess','played','imported','pvp')), external_id TEXT, pgn TEXT NOT NULL,
      white TEXT, black TEXT, result TEXT, time_control TEXT, end_time TEXT, user_color TEXT, opponent_user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(user_id, source, external_id));
    CREATE TABLE analyses (game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE, depth INTEGER NOT NULL,
      accuracy_white REAL, accuracy_black REAL, estimated_elo_white INTEGER, estimated_elo_black INTEGER,
      moves_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE puzzle_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE, ply INTEGER NOT NULL, fen TEXT NOT NULL,
      solution_uci TEXT NOT NULL, attempted_uci TEXT, solved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      due_on TEXT, last_day TEXT);
    CREATE TABLE tactics_attempts (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, puzzle_id TEXT NOT NULL,
      solved INTEGER NOT NULL, rating_before REAL NOT NULL, rating_after REAL NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      daily_on TEXT, PRIMARY KEY (user_id, puzzle_id));
    INSERT INTO users (id, username, password_hash, role) VALUES (1, 'old', 'x', 'user');
    INSERT INTO games (id, user_id, source, pgn, user_color) VALUES (1, 1, 'played', '1. e4 *', 'white');
    INSERT INTO analyses (game_id, depth, moves_json) VALUES (1, 14, '[]');
    INSERT INTO puzzle_attempts (user_id, game_id, ply, fen, solution_uci, solved) VALUES (1, 1, 1, 'f', 'e2e4', 1), (1, 1, 3, 'f', 'g1f3', 0);
    INSERT INTO tactics_attempts (user_id, puzzle_id, solved, rating_before, rating_after) VALUES (1, 'abc', 1, 1000, 1010);
  `);
  db.close();
}

describe('the first start on an older database', () => {
  let db: typeof import('../src/db.js')['db'];
  beforeAll(async () => {
    oldInstall();
    ({ db } = await import('../src/db.js'));
  });
  afterAll(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the old tries as they were: solved is done, missed is due', () => {
    expect(db.prepare('SELECT ply, solved, due_on, streak FROM puzzle_attempts ORDER BY ply').all()).toEqual([
      { ply: 1, solved: 1, due_on: null, streak: 0 }, { ply: 3, solved: 0, due_on: null, streak: 0 },
    ]);
    expect(db.prepare('SELECT puzzle_id, drill_on FROM tactics_attempts').all()).toEqual([{ puzzle_id: 'abc', drill_on: null }]);
  });

  it('can start a season there', async () => {
    const { habitState } = await import('../src/coach/habits.js');
    // Its one analysis is from an older scoring version, so it doesn't count.
    expect(habitState(1)).toMatchObject({ status: 'collecting', games: 0, pending: 0 });
  });

  it('a player has one active season at most', () => {
    const add = () => db.prepare(`INSERT INTO habit_seasons (user_id, habit, after_time, after_id, baseline) VALUES (1, 'loose_piece', '', 0, '[]')`).run();
    add();
    expect(add).toThrow(/UNIQUE/);
  });
});
