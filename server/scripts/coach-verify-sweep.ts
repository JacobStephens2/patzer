// Plants every kind of error in every fixture case, in all nine languages, and
// prints what the coach's check let through. The test run plants a sample.
//   npx tsx server/scripts/coach-verify-sweep.ts [language ...]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CASES, LANGUAGES, linesOf, plant } from '../test/fixtures/coach-verify-plant.js';

const dir = mkdtempSync(join(tmpdir(), 'patzer-verify-sweep-'));
process.env.DB_PATH = join(dir, 'verify.db');
const coach = {
  coaching: await import('../src/coach/coaching.js'),
  scripts: await import('../src/coach/verify-script.js'),
  verify: await import('../src/coach/verify.js'),
};
let engine: ReturnType<typeof linesOf> = {};
coach.coaching.setCoachEngine(async (fen, n) => engine[fen]?.slice(0, n) ?? null);

const asked = process.argv.slice(2);
let missed = 0;
for (const lang of LANGUAGES.filter((l) => !asked.length || asked.includes(l))) {
  let all = 0;
  for (const c of CASES) for (const aud of ['intermediate', 'kid'] as const) {
    engine = linesOf(c);
    for (const p of await plant(coach, c, lang, aud)) {
      all++;
      if (p.caught) continue;
      missed++;
      console.log(`  ${lang} ${c.id} ${p.kind}: ${p.text}`);
    }
  }
  console.log(`${lang}: ${all} planted`);
}
console.log(`${missed} got through`);
rmSync(dir, { recursive: true, force: true });
process.exit(missed ? 1 : 0);
