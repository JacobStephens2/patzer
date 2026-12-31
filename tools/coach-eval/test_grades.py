"""Replay the exam 3 positions where review corrected the blind grades."""

import json
import subprocess
from collections import Counter
from pathlib import Path

import chess

KIT = "c26948c58f582d0a4f605527fc5709ed4f8a7719"
READING = Path("tools/coach-eval/exams/exam3/reading")


def indexed(rows):
    return {row["n"]: row for row in rows}


def exam(name):
    data = subprocess.check_output(["git", "show", f"{KIT}:{READING}/{name}.json"])
    return indexed(json.loads(data))


def grades(name):
    return indexed(json.loads((READING / f"grades_{name}.json").read_text()))


def replay(case, line, plies=None):
    board = chess.Board(case["fen_before"])
    taken = Counter()
    for san in case[line].split()[:plies]:
        move = board.parse_san(san)
        if board.is_capture(move):
            taken[board.piece_at(move.to_square).symbol()] += 1
        board.push(move)
    return board, taken


def test_claims():
    claims = exam("claims_1")
    results = grades("claims_1")

    board, _ = replay(claims[255], "line_after_played", 2)
    assert board.piece_at(chess.E6) == chess.Piece(chess.PAWN, chess.WHITE)
    ahead = (chess.BB_RANK_7 | chess.BB_RANK_8) & (chess.BB_FILE_D | chess.BB_FILE_E | chess.BB_FILE_F)
    assert not board.pieces(chess.PAWN, chess.BLACK) & ahead
    assert results[255]["grade"] == "true"

    board, taken = replay(claims[185], "line_after_played", 7)
    assert board.board_fen() == "8/5k2/R7/5pP1/1P1p4/P2b1P2/2r5/3K4"
    assert taken == Counter("Pp")
    assert "restores material equality" not in results[185]["why"]

    _, taken = replay(claims[252], "line_after_played")
    assert taken == Counter("NbBNqQnBb")
    assert results[252]["grade"] == "true"


def test_explanations():
    live = exam("live_0")
    results = grades("live_0")

    start = chess.Board(live[28]["fen_before"])
    assert chess.G3 in start.attackers(chess.WHITE, chess.H4)
    _, played = replay(live[28], "line_after_played")
    _, best = replay(live[28], "line_after_best")
    assert played == Counter("pNnBrPbB")
    assert best == Counter("pNpPrBp")
    assert results[28]["A"]["false"] >= 2
    assert results[28]["B"]["false"] >= 2

    board, _ = replay(live[60], "line_after_played", 1)
    assert board.pieces(chess.PAWN, chess.WHITE) == chess.SquareSet([chess.H6])
    assert not any(board.is_capture(move) for move in board.legal_moves)
    assert results[60]["A"]["false"] >= 2

    board, _ = replay(live[60], "line_after_best", 3)
    assert board.peek().uci() == "c7b7"
    assert results[60]["B"]["false"] >= 1


if __name__ == "__main__":
    test_claims()
    test_explanations()
