# Blind grading
You are a strong chess player checking coaching texts written for amateurs (about 1400). Texts come from two unnamed sources, mixed. Do not guess the source. Read ONLY your own file in this folder; do not open other folders of this project, and never read keys, coach code or other graders' answers.
Work position by position. Use python-chess (`python3 -I`, `import chess`) to replay lines, and `/usr/games/stockfish` (Threads 1, Hash 64, depth 16-18, one process at a time) whenever the given lines don't settle a point. Judge by the board, not by the wording's confidence. No bulk script may decide a grade; scripts are for looking.

## Claims file (`claims_*.json`)
For each item decide whether `claim`, read as an ordinary player would read it inside `sentence` and `full_text`, is right about the board. "Then" / "a few moves later" / "in the end" refer to the engine line being described (after the played move, or after the better move). Descriptions such as "the queen on d1 gives check from h5" mean the piece goes to h5 and checks.
- `true`
- `false`: a player would be told something that is not so (wrong piece/square/move, material that isn't won or lost once exchanges settle, wrong evaluation, a pattern that isn't there)
- `arguable`: strong players could honestly differ (e.g. where "clearly worse" starts)
- `not_a_claim`: general advice, nothing about this board
Write `[{"n":..,"grade":"..","why":"<=20 words"}]`.

## Reasons file (`reasons_*.json`)
For each of A and B separately, answer: does the text tell the player why the played move was worse than the better move?
- `main`: names, concretely and correctly, the main reason (or one of the two or three main ones in a quiet position): what the opponent now gets, or what the better move would have won or prevented
- `minor`: says something concrete and true, but not what mainly made the difference, or leaves the main thing out so that the player would learn the wrong lesson
- `wrong`: the reason given is not so on the board
- `none`: no concrete reason about this position
Also `better`: "A", "B" or "same": which one would help a 1400 player more.
Write `[{"n":..,"A":"main","B":"minor","better":"A","why":"<=25 words"}]`.
Grade strictly and evenly; don't reward length. Every item must be graded.
