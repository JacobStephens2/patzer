"""Positions around one played move, with engine lines: before (N0), after (N1), after the best move, threats, and lines."""
import chess, math
from boardfacts import *
from engine import MATE

def winp(cp): return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * max(-1500, min(1500, cp)))) - 1)
def fmt(cp):
    if cp is None: return '?'
    if abs(cp) > MATE - 500: return ('mate for' if cp > 0 else 'mated in') + f' {MATE - abs(cp)}'
    return f'{cp / 100:+.1f}'

class Node:
    def __init__(self, board, prev=None, mv=None, label='', kind=''):
        self.board, self.prev, self.mv, self.label, self.kind = board, prev, mv, label, kind
    @property
    def san(self): return self.prev.san(self.mv) if self.mv else None
    @property
    def mover(self): return self.prev.turn if self.mv else None

class World:
    def __init__(self, eng, fen, san=None, best_san=None, classification=None, reply=None, prev=None, you=None, best_pv=None, reply_pv=None):
        self.eng = eng
        self.b0 = chess.Board(fen); self.you = self.b0.turn if you is None else you
        self.N0 = Node(self.b0, label='before the move', kind='before')
        self.N1 = None; self.cls = classification
        if san:
            m = self.b0.parse_san(san); b = self.b0.copy(); b.push(m)
            self.N1 = Node(b, self.b0, m, f'after {san}', 'played')
        self._lines = {}
        r = self.lines(self.b0, 2)
        self.best = chess.Move.from_uci(r[0]['pv'][0]) if r[0]['pv'] else None
        self.coach_best = None
        if best_san:
            try: self.coach_best = self.b0.parse_san(best_san)
            except ValueError: pass
        self.NB = self._after(self.coach_best or self.best, 'best') if (self.coach_best or self.best) else None
        self.NB2 = self._after(self.best, 'best') if self.best and self.best != self.coach_best and self.coach_best else None
        self.reply = [x for x in (reply or [])]
        self.stored = {}
        for b, pv in ((self.b0, best_pv), (self.N1 and self.N1.board, reply_pv)):
            if b is None or not pv: continue
            u = self.uci(b, pv)
            if u: self.stored[b.fen()] = u
        s0 = self.stored.get(self.b0.fen())
        if s0 and self.NB and s0[0] == self.NB.mv.uci(): self.stored.setdefault(self.NB.board.fen(), s0[1:])
        self.prev = None
        if prev and prev.get('fen') and prev.get('san'):
            try:
                pb = chess.Board(prev['fen']); m = pb.parse_san(prev['san']); b = pb.copy(); b.push(m)
                self.prev = Node(b, pb, m, f"after {prev['san']}", 'previous')
            except ValueError: pass

    @staticmethod
    def uci(b, pv):
        """A stored line (SAN or UCI) as UCI, cut where it stops being legal."""
        x = b.copy(stack=False); out = []
        for t in pv:
            try: m = x.parse_san(str(t))
            except ValueError:
                try: m = x.parse_uci(str(t))
                except ValueError: break
            out.append(m.uci()); x.push(m)
        return out

    def sound(self, b, pv):
        """Does the stored line keep the value the engine gives the position? A line with a blunder in it proves nothing."""
        x = b.copy(stack=False)
        for u in pv: x.push(chess.Move.from_uci(u))
        if x.is_game_over() and not x.is_checkmate(): e = 0
        else: r = self.lines(x, 1, 16)[0]['cp']; e = r if x.turn == b.turn else -r
        return abs(winp(e) - winp(self.lines(b, 2)[0]['cp'])) <= 14

    def pvs(self, b):
        """Lines to test a claim on: the engine's own, then the stored one if it is sound. -> [(pv, name)]"""
        out = [(p, 'engine line') for p in self.near(b, 25)]
        s = self.stored.get(b.fen())
        if s and all(p[:len(s)] != s for p, _ in out) and self.sound(b, s): out.append((s, 'stored line'))
        return out

    def quiet(self, b):
        if b.is_checkmate() or b.is_stalemate(): return True
        if b.is_check(): return False
        return not any((b.is_capture(m) or m.promotion) and see(b, m) > 0 for m in b.legal_moves)

    def playout(self, b, pv, limit=22):
        """The line played on until the position is quiet."""
        x = b.copy(stack=False); out = []
        for u in pv[:limit]: out.append(u); x.push(chess.Move.from_uci(u))
        n = 0
        while not self.quiet(x) and n < 10 and not x.is_game_over():
            r = self.lines(x, 1, 14)[0]['pv']
            if not r: break
            for u in r[:2]:
                out.append(u); x.push(chess.Move.from_uci(u)); n += 1
                if self.quiet(x): break
        return out

    def ledger(self, ref, b, pv):
        """[(ply, settled?, {True: pieces White has taken, False: ...})] along the line, counted from ref."""
        x = b.copy(stack=False); taken = {True: [], False: []}; out = []
        if ref.fen() != b.fen():
            for c in (True, False):
                for t in range(1, 6):
                    k = len(ref.pieces(t, not c)) - len(b.pieces(t, not c))
                    if k > 0: taken[c] += [t] * k
                    if k < 0: taken[not c] += [('=', t)] * -k; taken[c] = taken[c][:-1] if taken[c][-1:] == [1] else taken[c]
        rows = [(0, self.quiet(x), {c: list(v) for c, v in taken.items()})]
        for i, u in enumerate(pv, 1):
            m = chess.Move.from_uci(u)
            if x.is_capture(m): taken[x.turn].append(1 if x.is_en_passant(m) else x.piece_type_at(m.to_square))
            if m.promotion: taken[x.turn].append(('=', m.promotion))
            x.push(m); rows.append((i, self.quiet(x), {c: list(v) for c, v in taken.items()}))
        for i, q, t in rows:
            nx = rows[i + 1] if i + 1 < len(rows) else None
            out.append((i, q and (nx is None or nx[2] == t), t))
        return out

    def _after(self, m, kind, b=None):
        p = b or self.b0; x = p.copy(); x.push(m)
        return Node(x, p, m, f'after {p.san(m)}', kind)

    def lines(self, b, k=2, depth=18):
        key = (b.fen(), k, depth)
        if key not in self._lines: self._lines[key] = self.eng.analyse(b, k, depth=depth)
        return self._lines[key]

    def cp(self, b, side):
        # any analysis of this position already in memory is good enough
        for (f, k, d), r in self._lines.items():
            if f == b.fen(): break
        else: r = self.lines(b, 1, 18 if b.fen() in (self.b0.fen(), self.N1 and self.N1.board.fen()) else 16)
        return r[0]['cp'] if b.turn == side else -r[0]['cp']

    def cp0(self): return self.lines(self.b0, 2)[0]['cp'] * (1 if self.b0.turn == self.you else -1)
    def cp1(self): self.lines(self.N1.board, 2); return self.cp(self.N1.board, self.you)

    def near(self, b, margin=60, k=2, depth=18):
        """PVs that are about as good as the best one for the side to move."""
        r = self.lines(b, k, depth)
        return [x['pv'] for x in r if x['cp'] >= r[0]['cp'] - margin and x['pv']] or [[]]

    def plies(self, b, n=6, k=1):
        out = []; seen = set()
        st = self.stored.get(b.fen())
        for pv in self.near(b)[:k] + ([st] if st else []):
            x = b.copy()
            for u in pv[:n]:
                p = x.copy(); m = chess.Move.from_uci(u); x.push(m)
                if x.fen() not in seen: seen.add(x.fen()); out.append(Node(x.copy(), p, m, f'in the line {p.san(m)}', 'line'))
        return out

    def moverank(self, b, m):
        """(cp of m, cp of best) for the side to move in b."""
        r = self.lines(b, 2)
        for x in r:
            if x['pv'] and x['pv'][0] == m.uci(): return x['cp'], r[0]['cp']
        y = b.copy(); y.push(m)
        if self.N1 and y.fen() == self.N1.board.fen(): return -self.lines(y, 3)[0]['cp'], r[0]['cp']
        c = -self.lines(y, 1, 18)[0]['cp']
        return min(c, r[0]['cp'] + 0) if c < MATE - 500 else c, r[0]['cp']

    # material bookkeeping -----------------------------------------------------------------
    def series(self, side, ref, b, pv, limit=16):
        """Net material for `side` against ref at each ply, and what `side` had captured by then (type, original square)."""
        base = net(ref, side); x = b.copy(); ident = {s: s for s in x.piece_map()}
        nets, caps = [net(x, side) - base], []
        for i, u in enumerate(pv[:limit], 1):
            m = chess.Move.from_uci(u)
            t = m.to_square
            if x.is_en_passant(m): t = chess.square(chess.square_file(m.to_square), chess.square_rank(m.from_square))
            if x.is_capture(m):
                caps.append((i, x.turn, x.piece_at(t).piece_type, ident.get(t, t), t, chess.Move.from_uci(u)))
            if m.promotion: caps.append((i, x.turn, 'promo', None, m.to_square, m))
            ident.pop(t, None)
            src = ident.pop(m.from_square, m.from_square); ident[m.to_square] = src
            if x.is_castling(m): pass
            x.push(m); nets.append(net(x, side) - base)
        mate = x.is_checkmate() and x.turn != side
        if x.is_checkmate() and x.turn == side: nets.append(-50)
        if not mate and x.turn != side and pv:   # the line stops in the middle of an exchange: let the other side take back
            v = max([0] + [see(x, m) for m in x.legal_moves if x.is_capture(m)])
            if v: nets.append(nets[-1] - v)
        return nets, caps, mate

    @staticmethod
    def sustained(nets):
        """net at ply k that is not given back within the next 4 plies."""
        return [min(nets[k:k + 5]) for k in range(len(nets))]

    def swing(self, side, ref, b, depth=18):
        """Best sustained gain for `side`, as the main line shows it: (gain, ply)."""
        pv = self.near(b, 0, 2, depth)[0]
        s = self.sustained(self.series(side, ref, b, pv)[0])
        k = max(range(len(s)), key=lambda i: (s[i], -i))
        return s[k], k

    def pvtext(self, b, pv, n=6):
        x = b.copy(); out = []
        for u in pv[:n]:
            m = chess.Move.from_uci(u); out.append(x.san(m)); x.push(m)
        return ' '.join(out) or '(end)'

    def threat_board(self, b, side):
        """Position with `side` to move, or None when the other side is in check and must answer."""
        if b.turn == side: return b
        if b.is_check(): return None
        return flip(b, side)
