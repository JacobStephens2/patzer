Each item has a chess position and two coach texts, A and B, addressed to the player to move (about 1400). `kind`: `explain` (why the played move was worse), `followup` (answer to `question`), `hint` (shown before moving; it should help without naming the move). Verify on the board with python-chess and Stockfish (/usr/games/stockfish).
For A and B separately:
- `false`: how many sentences tell the player something about this position that is not so (wrong piece, square, move or side; material not really won or lost once exchanges settle; a wrong evaluation; a pattern that is not there). General advice is not a claim. If strong players could honestly differ, do not count it.
- `reason` (explain and followup only, else null): `main` names the main reason concretely and correctly; `minor` something true and concrete but not what mainly made the difference; `wrong`; `none` no concrete reason.
`better`: "A", "B" or "same": which helps a 1400 player more.
Write a JSON list `[{"n":..,"A":{"false":0,"reason":"main"},"B":{"false":1,"reason":"minor"},"better":"A","why":"<=25 words"}]`. Grade strictly and evenly; do not reward length. Every item must be graded.
