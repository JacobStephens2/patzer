"""Pure board predicates used to decide claims. No engine here."""
import chess
VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 100}
NAME = {1: 'pawn', 2: 'knight', 3: 'bishop', 4: 'rook', 5: 'queen', 6: 'king'}
TYPE = {v: k for k, v in NAME.items()}
SN = chess.square_name

def material(b, c):
    return sum(VAL[p.piece_type] for p in b.piece_map().values() if p.color == c and p.piece_type != chess.KING)

def net(b, c): return material(b, c) - material(b, not c)

def flip(b, turn):
    """Same position with `turn` to move (a null move when needed)."""
    if b.turn == turn: return b
    x = b.copy(stack=False); x.turn = turn; x.ep_square = None
    return x

def cap_value(b, m):
    if b.is_en_passant(m): return 1
    p = b.piece_at(m.to_square)
    v = VAL[p.piece_type] if p else 0
    if m.promotion: v += VAL[m.promotion] - 1
    return v

def see(b, m):
    """Material the mover nets if both sides keep taking on the target square with the cheapest legal piece."""
    gain = cap_value(b, m)
    x = b.copy(stack=False); x.push(m)
    best = None
    for r in x.legal_moves:
        if r.to_square == m.to_square:
            v = VAL[x.piece_at(r.from_square).piece_type]
            if best is None or v < best[0]: best = (v, r)
    if best is None: return gain
    return gain - max(0, see(x, best[1]))

def captures_of(b, sq, by):
    x = flip(b, by)
    return [m for m in x.legal_moves if (m.to_square == sq and x.piece_at(sq)) or
            (x.is_en_passant(m) and sq == chess.square(chess.square_file(m.to_square), chess.square_rank(m.from_square)))], x

def best_see(b, sq):
    p = b.piece_at(sq)
    if not p or p.piece_type == chess.KING: return None, None
    ms, x = captures_of(b, sq, not p.color)
    best = (0, None)
    for m in ms:
        v = see(x, m)
        if m.promotion: v = min(v, VAL[p.piece_type])
        if best[1] is None or v > best[0]: best = (v, m)
    return best

def defenders(b, sq):
    p = b.piece_at(sq)
    return list(b.attackers(p.color, sq)) if p else []

def real_defenders(b, sq):
    """Defenders that could legally recapture (a piece pinned to its king does not count)."""
    p = b.piece_at(sq)
    out = []
    for d in defenders(b, sq):
        if d == b.king(p.color):
            # a king cannot recapture on a square the enemy covers twice
            if len(b.attackers(not p.color, sq)) >= 2: continue
        elif b.is_pinned(p.color, d) and sq not in b.pin(p.color, d): continue
        out.append(d)
    return out

def ray_behind(b, a, s):
    """First piece behind s as seen from slider a, or None. Requires a attacks s along a line."""
    p = b.piece_at(a)
    if not p or p.piece_type not in (chess.BISHOP, chess.ROOK, chess.QUEEN) or s not in b.attacks(a): return None
    x = b.copy(stack=False); x.remove_piece_at(s)
    for t in x.attacks(a) & ~b.attacks(a):
        if x.piece_at(t) and chess.between(a, t) & chess.BB_SQUARES[s]: return t
    return None

def pins(b):
    """(pinner, pinned, behind): the pinned piece shields something worth more, or something loose, of its own side."""
    out = []
    for a, p in b.piece_map().items():
        if p.piece_type not in (3, 4, 5): continue
        for s in b.attacks(a):
            q = b.piece_at(s)
            if not q or q.color == p.color or q.piece_type == chess.KING: continue
            t = ray_behind(b, a, s)
            if t is None: continue
            r = b.piece_at(t)
            if r.color == q.color: out.append((a, s, t))
    return out

def pin_counts(b, a, s, t):
    vq, vr = VAL[b.piece_at(s).piece_type], VAL[b.piece_at(t).piece_type]
    return vr > vq or (vr >= 3 and not defenders(b, t))

def skewers(b):
    out = []
    for a, p in b.piece_map().items():
        if p.piece_type not in (3, 4, 5): continue
        for s in b.attacks(a):
            q = b.piece_at(s)
            if not q or q.color == p.color: continue
            t = ray_behind(b, a, s)
            if t is None: continue
            r = b.piece_at(t)
            if r.color == q.color and VAL[q.piece_type] >= VAL[r.piece_type] and r.piece_type != chess.PAWN and q.piece_type != chess.PAWN:
                out.append((a, s, t))
    return out

def fork_targets(b, a):
    """Enemy units attacked from a that matter: king, worth more than the forker, loose, or winnable."""
    p = b.piece_at(a); out = []
    if not p: return out
    for s in b.attacks(a):
        q = b.piece_at(s)
        if not q or q.color == p.color: continue
        if q.piece_type == chess.KING or VAL[q.piece_type] > VAL[p.piece_type] or not defenders(b, s): out.append(s)
        elif q.piece_type != chess.PAWN and VAL[q.piece_type] >= VAL[p.piece_type]: out.append(s)
    return out

def safe_moves(b, sq):
    """Moves of the piece on sq that do not lose it for less than it is worth."""
    p = b.piece_at(sq)
    x = flip(b, p.color)
    out = []
    for m in x.legal_moves:
        if m.from_square != sq: continue
        g = cap_value(x, m)
        y = x.copy(stack=False); y.push(m)
        v, _ = best_see(y, m.to_square)
        if g - (v or 0) >= 0: out.append(m)
    return out

def passed(b, sq):
    p = b.piece_at(sq)
    if not p or p.piece_type != chess.PAWN: return False
    f, r = chess.square_file(sq), chess.square_rank(sq)
    for s in b.pieces(chess.PAWN, not p.color):
        if abs(chess.square_file(s) - f) <= 1:
            d = chess.square_rank(s) - r
            if (d > 0) == p.color and d != 0: return False
    return True

def doubled(b, c, f=None):
    from collections import Counter
    n = Counter(chess.square_file(s) for s in b.pieces(chess.PAWN, c))
    return [x for x, k in n.items() if k > 1 and (f is None or f == x)]

def isolated(b, sq):
    p = b.piece_at(sq)
    if not p or p.piece_type != chess.PAWN: return False
    f = chess.square_file(sq)
    return not any(abs(chess.square_file(s) - f) == 1 for s in b.pieces(chess.PAWN, p.color))

def file_state(b, f):
    w = any(chess.square_file(s) == f for s in b.pieces(chess.PAWN, True))
    k = any(chess.square_file(s) == f for s in b.pieces(chess.PAWN, False))
    return 'closed' if w and k else 'open' if not w and not k else 'half'

HOME = {(True, 2): 'b1 g1', (True, 3): 'c1 f1', (True, 4): 'a1 h1', (True, 5): 'd1', (True, 6): 'e1',
        (False, 2): 'b8 g8', (False, 3): 'c8 f8', (False, 4): 'a8 h8', (False, 5): 'd8', (False, 6): 'e8'}
def on_home(b, sq):
    p = b.piece_at(sq)
    return bool(p) and SN(sq) in HOME.get((p.color, p.piece_type), '').split()

def king_safety(b, c):
    """(own pawns in front of the king, enemy-attacked squares around it, open/half-open files next to it)."""
    k = b.king(c); f, r = chess.square_file(k), chess.square_rank(k); d = 1 if c else -1
    shield = sum(1 for s in b.pieces(chess.PAWN, c) if abs(chess.square_file(s) - f) <= 1 and 0 < (chess.square_rank(s) - r) * d <= 2)
    near = sum(1 for s in b.pieces(chess.PAWN, c) if abs(chess.square_file(s) - f) <= 1 and (chess.square_rank(s) - r) * d == 1)
    x = b.copy(stack=False); x.remove_piece_at(k)
    ring = sum(len(x.attackers(not c, s)) for s in chess.SquareSet(chess.BB_KING_ATTACKS[k]))
    files = sum(1 for g in range(max(0, f - 1), min(7, f + 1) + 1) if not any(chess.square_file(s) == g for s in b.pieces(chess.PAWN, c)))
    guards = sum(1 for s in chess.SquareSet(chess.BB_KING_ATTACKS[k]) for a in b.attackers(c, s) if a != k)
    return shield, near, ring, files, guards

def show(b, sq):
    p = b.piece_at(sq)
    return f"{'White' if p.color else 'Black'} {NAME[p.piece_type]} {SN(sq)}" if p else f"empty {SN(sq)}"
