# Coach exam 3

The Coach explained 200 mistakes from amateur games its builders had never seen. The [results on #17](https://github.com/JacobStephens2/patzer/pull/17#issuecomment-8257776950) compare that branch with v7.37.1. Exam 3 is public now. Use fresh games for any performance claim after a fix.

| Exam 3 | v7.37.1 | #17 |
|---|---:|---:|
| Plain claims flagged and confirmed false | 68 / 1,867 | 9 / 1,852 |
| Confirmed minimum per 1,000 | 36.4 | 4.9 |
| Estimated false per 1,000 (95% interval) | 89 (54–155) | 61 (24–132) |
| False in the sample of accepted claims | 4 / 70 | 4 / 70 |
| Model explanations with a false sentence | 36 / 40 | 16 / 40 |
| False sentences in those 40 explanations | 67 | 20 |
| Main / minor / wrong / missing reason in model explanations | 16 / 12 / 10 / 2 | 23 / 15 / 1 / 1 |
| Preferred model explanation (0 ties) | 6 | 34 |
| Main reason correct without a model (200) | 83 | 162 |
| Wrong reason without a model | 10 | 0 |
| Preferred without a model (31 ties) | 17 | 152 |
| False sentences in 20 model replies | 19 | 3 |
| False sentences in 20 model hints | 8 | 5 |

Three fresh AI readers used python-chess and Stockfish 16 for the two claim files and the model explanations. Each saw one shuffled file and its rubric. The readers graded all 314 claims and 40 explanation pairs before the versions were revealed. Reviewers then replayed disputed lines and corrected board errors before the final count.

**#17 missed the goal of fewer than 10 false claims per 1,000.** Readers checked every flagged claim (133 old, 41 new) and a random sample of 70 accepted claims per version. They found 72 false among 203 reviewed claims for v7.37.1 and 13 among 111 for #17.

The confirmed minimum counts only errors caught by the judge and verified by a reader. The estimate adds the expected misses among accepted claims. For #17 that gives (9 + 1,811 × 4/70) / 1,852, about 61 per 1,000. The samples are small and the intervals overlap.

[Issue #27](https://github.com/JacobStephens2/patzer/issues/27) lists the false statements by file, item and position, including the sample misses. The [exam kit](https://github.com/JacobStephens2/patzer/tree/c26948c58f582d0a4f605527fc5709ed4f8a7719/tools/coach-eval) has the positions, original answers, rubrics and earlier grades.

## Reproduce the counts

From the repository root, copy the three [new grade files](exams/exam3/reading/) into a temporary copy of the pinned kit. The kit supplies the earlier reasons, replies and hints.

```sh
(
set -eu
kit=c26948c58f582d0a4f605527fc5709ed4f8a7719
git fetch origin "$kit"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git archive "$kit" tools/coach-eval | tar -x -C "$work"
reading=tools/coach-eval/exams/exam3/reading
cp "$reading"/grades_claims_0.json "$reading"/grades_claims_1.json "$reading"/grades_live_0.json "$work/$reading/"
cd "$work/tools/coach-eval"
python3 blind.py score exams/exam3.json exams/exam3
)
```

With `python-chess` installed, run `python3 tools/coach-eval/test_grades.py` from the repository root after fetching the kit. It replays the corrected positions from the same commit.
