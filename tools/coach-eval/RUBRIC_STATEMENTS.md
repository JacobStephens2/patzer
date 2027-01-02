# Find the false statements

A chess coach wrote a short explanation of a player's mistake. Your job: find every statement about the board that is not true. You do not judge whether the explanation is useful.

Each item has the position before the move (FEN), the player's side, the move played with the engine's line after it, the better move with its line, engine scores in centipawns for the player, and the explanation split into numbered statements. "You" is the player who made the mistake; "the opponent" is the other side.

How to check
- Use python-chess for every item (`import chess` works; run with `python3 -I`). Replay the lines. Never trust your picture of the board.
- A statement before "Better:" is about the line after the played move. From "Better:" on it is about the better line. "A few moves later" means somewhere in that line. "In the end X wins A, and in return Y wins B" is the net count at the end of the line given, where equal captures cancel out and a bishop counts as a knight. If the line stops in the middle of an exchange, allow the recapture that is clearly due.
- "The best answer to this move" is the first move of the line after the played move.
- "Attacks": the piece attacks that square. "Protects": a guard is really there after the move. "Opens the line": something behind it attacks further now. "Stops X from going to Y": X could go to Y before the better move (or after the played one), and cannot, or not without loss, after the better one. "Out of danger": it was attacked and could be won, and now cannot be. "No safe square": every square it can go to loses it, and staying loses it. "Passed pawn", "doubled", "isolated", "open file", "fork", "pin" have their usual meaning.
- General advice ("Before every move, look at every capture") is not a statement about the board. Skip it. Verdict sentences ("A mistake - ...", "A missed win") are false only when the scores plainly contradict them.
- A move that moved a few moves further on is fine. Do not call a statement false because something else matters more.

Grades for each problem you find
- `false`: a strong player would say "that is not true" and can show why on the board.
- `arguable`: loosely worded or true only in one reading.

Write a JSON file with exactly this form:
{"items_read": <number>, "statements_checked": <number of statements about the board, advice and verdicts left out>, "problems": [{"id": "...", "n": <statement number>, "grade": "false|arguable", "text": "<the statement>", "why": "<the concrete proof on the board, one sentence>"}]}
Check each `false` a second time with python-chess before you write it down. Read every item yourself, one by one; a script may help you replay lines but may not replace reading the statements.
