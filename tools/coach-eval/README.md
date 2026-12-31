# Coach exam 3

The Coach explained 200 mistakes from amateur games its builders had never seen. The [results on #17](https://github.com/JacobStephens2/patzer/pull/17#issuecomment-8257776950) compare that branch with v7.37.1. Exam 3 is public now. Use fresh games for any performance claim after a fix.

| Exam 3 | v7.37.1 | #17 |
|---|---:|---:|
| Plain claims flagged and confirmed false | 68 / 1,867 | 10 / 1,852 |
| Confirmed false per 1,000 (goal < 10) | 36.4 | 5.4 |
| False in the sample of accepted claims | 4 / 70 | 5 / 70 |
| Model explanations with a false sentence | 36 / 40 | 14 / 40 |
| False sentences in those 40 explanations | 65 | 17 |
| Main / minor / wrong / missing reason in model explanations | 16 / 12 / 10 / 2 | 23 / 15 / 1 / 1 |
| Preferred model explanation (0 ties) | 6 | 34 |
| Main reason correct without a model (200) | 83 | 162 |
| Wrong reason without a model | 10 | 0 |
| Preferred without a model (31 ties) | 17 | 152 |
| False sentences in 20 model replies | 19 | 3 |
| False sentences in 20 model hints | 8 | 5 |

Three fresh AI readers used python-chess and Stockfish 16 for the two claim files and the model explanations. Each saw one shuffled file and its rubric. The readers graded all 314 claims and 40 explanation pairs before the versions were revealed.

Readers checked all 133 flags for v7.37.1 and all 41 for #17. The scorer divides confirmed errors in those flags by the total number of claims. #17 clears the target by that measure.

The scorer reports sample misses separately. Including those misses, the readers marked 72 of 203 reviewed claims false for v7.37.1 and 15 of 111 for #17. Most accepted claims went unread, so the overall error rate is uncertain.

[Issue #27](https://github.com/JacobStephens2/patzer/issues/27) lists the false statements by file, item and position, including the sample misses. The [exam kit](https://github.com/JacobStephens2/patzer/tree/f60677bbc1adcd0943679dd29f54783978b00a0c/tools/coach-eval) has the positions, original answers, rubrics and earlier grades.

## Reproduce the counts

From the repository root, copy the three [new grade files](exams/exam3/reading/) into a temporary copy of the pinned kit. The kit supplies the earlier reasons, replies and hints.

```sh
(
set -eu
git fetch origin claude/coach-eval-kit
kit=f60677bbc1adcd0943679dd29f54783978b00a0c
work=$(mktemp -d)
git archive "$kit" tools/coach-eval | tar -x -C "$work"
reading=tools/coach-eval/exams/exam3/reading
cp "$reading"/grades_claims_0.json "$reading"/grades_claims_1.json "$reading"/grades_live_0.json "$work/$reading/"
cd "$work/tools/coach-eval"
python3 blind.py score exams/exam3.json exams/exam3
)
```
