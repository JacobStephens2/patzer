"""Which position a sentence talks about (the frame), advice against board claims, and claims about whole lines (sums, trades, races)."""
import re, chess
from collections import Counter
from boardfacts import *
from world import Node, winp, fmt
T, F, U = 'TRUE', 'FALSE', 'UNDECIDABLE'
NUMW = {'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6}
ITEM = r"(?:(?:only |just |also |at least )?(?:\d+ |a clean |a whole )?<P\d+>(?: each)?)"
LIST = ITEM + r"(?:(?:,? and |, )" + ITEM + r")*"
WV = r"(?:(?:can|could|will|would|then|now|also|simply|just|even|soon|already|has|have|had|end\w* up|is|are|going to|eventually|at least|gets? to|manages? to) )*(?P<{0}>wins?|won|winning|gains?|gained|gets?|takes?|picks? up|collects?|nets?|loses?|lost|losing|drops?|gives? up|gives? away|gave up)(?: back| in return| for (?:it|that|free))? "
SUM = re.compile(r"<(?P<s1>YOU|OPP)> " + WV.format('v1') + r"(?P<l1>" + LIST + r")(?:(?:,)? (?:and|but|while|for which|though)?,?\s*(?:in return|in exchange|for it|as compensation)?,?\s*(?:<(?P<s2>YOU|OPP)> )" + WV.format('v2') + r"(?P<l2>" + LIST + r")(?: in return| for it| back)?|(?:,)? (?:in return for|in exchange for|but only for|for) (?P<l3>" + LIST + r"))?")

GENERIC = re.compile(r"(?<!\w)(?:always|never|often|usually|every (?:move|capture|check|time|new|pawn|game|piece|turn)|each (?:move|time|turn)|whenever|in general|generally|as a rule|a good habit|habit|rule of thumb|next game|next time|"
                     r"(?:before|after|when|if|while|until) (?:<YOU>|<OPP>|every|each|any|making|moving|taking|trading|pushing)|in (?:the|an?) (?:opening|endgame|middlegame|ending)|"
                     r"ask (?:first|<YOU>|what|which)|look (?:for|at every|at all|at each)|think about|try to|compare|remember to|get used to|practi[cs]e|take (?:your )?time|whoever|<P\d+>s? (?:cannot|do not) (?:go|move|come) back(?:wards)?)(?!\w)")
IMPER = re.compile(r"^(?:[\w ,']{0,30}?[,:] )?(?:then |so |and |first |also |just |simply |please |do not |never |always )*(?:ask|look|find|compare|count|check|use|bring|picture|imagine|try|keep|think|watch|remember|be|take|make|do|give|move|protect|defend|search|play|develop|castle|calculate|pause|stop|avoid|learn|study|see)\b")
PLURAL = re.compile(r"^(?:in (?:the|an?) \w+,? )?(?:<P\d+>|<IT>|a (?:check|threat|fork|pin)(?: or (?:a )?(?:check|threat|fork|pin))?|checks?|threats?|trades?|good|strong|weak)\b[^<]*\b(?:is a strong|cannot go back|do not go back|cannot move back|often|usually|should|must|belong|are (?:strong|weak|best|important|worth)|likes?|need)\b")

B_ = r"\b(?:with (?:the|this) (?:better|best|stronger|right|correct|other) move|(?:the )?(?:better|best|stronger|right) (?:move|was|is|choice|plan|option)\b(?! (?:for the opponent|was on the board|was available|below|just|leaves|keeps))|^better:|^best:|^stronger:|^instead\b|instead,|after the (?:better|best|right|stronger) move|had <YOU> played|if <YOU> had played|<YOU> (?:could|should) have (?:played|moved|taken))"
P_ = r"\b(?:after (?:this|the|your) (?:move|<IT>|<PLAYED>)|after (?:<PLAYED>|<IT>)|after that move|what happens next|(?:the )?best answer|the opponent's best|this move|now\b[, ]|(?:with|after) (?:<PLAYED>))|<PLAYED>|\bthe position gets worse\b|^left (?:un|hanging)"

class Ctx:
    # ------------------------------------------------------------ frame
    def set_frame(self):
        s = self.S.s; w = self.w; b, p = re.search(B_, s), re.search(P_, s); self.explicit = bool(b or p)
        if self.S.src.lower().startswith('in the position before') or re.search(r'\b(?:that|<IT>) threat was there before\b', s): f = self.frame
        elif b and (not p or b.start() <= p.start()): f = 'better'
        elif p: f = 'played'
        elif self.hint: f = None
        else: f = self.frame if re.match(r"\s*(?:then|and|so|also|<IT>|there|next|later|afterwards|your position|the position|this|that|a few|because|which)\b|\s*<(?:YOU|OPP|IT|P\d+|M\d+)>", s) else None
        if f == 'better' and not w.NB or f == 'played' and not w.N1: f = None
        self.frame = f; self.S.frame = f

    def base(self, f=None):
        f = f or self.S.frame; return self.w.NB if f == 'better' else self.w.N1 if f == 'played' else None

    def frame_nodes(self, pieces=False):
        """The positions a framed sentence may be about, best guess first."""
        w, S = self.w, self.S; f = S.frame; b = self.base(); out = []; s = S.s
        past = re.search(r'\b(?:was|were|had|before|still|already|again|from)\b', s)
        for n in S.nodes[::-1]: out.append(n)
        out.append(b)
        if S.nodes: out += [Node(n.prev, label='before ' + n.label[6:]) for n in S.nodes[::-1] if n.prev.fen() != w.b0.fen() or past or pieces]
        out += w.plies(b.board, 8)
        if past or pieces: out.append(w.N0)
        seen, res = set(), []
        for n in out:
            k = n.board.fen()
            if k not in seen: seen.add(k); res.append(n)
        return res

    def frame_context(self):
        """Positions a move named in a framed sentence can be played from."""
        w, S = self.w, self.S; b = self.base(); e = self.e; out = []
        if S.nodes: out.append((0.3, S.nodes[-1]))
        own = e.side is None or e.side == w.you
        out.append((0.0 if own and not S.nodes else 1.5, w.N0)); out.append((0.6, b))
        if S.nodes: out.append((3.0, Node(S.nodes[-1].prev, label='alternative to ' + S.nodes[-1].label)))
        out += [(1.0 + i * .02, n) for i, n in enumerate(w.plies(b.board, 20))]
        if self.hist: out.append((2.8, self.hist[-1]))
        return out

    # ------------------------------------------------------------ advice
    def is_advice(self):
        S = self.S; s = S.s; here = {int(k) for k in re.findall(r'<P(\d+)>', s)}
        if not re.search(r'<[SM]\d', s) and (re.match(r'(?:then )?look (?:for|at) (?:two|a|an|any|every|all|the move|something)\b', s) or re.match(r'when\b[^:]*, (?:look|give|keep|bring|use|ask|check|count|take|try)\b', s) or re.match(r'<P\d+> that (?:no|cannot|has|<P\d+>)(?!\w).*\bis (?:dangerous|strong|weak|good|bad)\b', s) or re.match(r'an? [^<]{0,12}<P\d+> that\b.*\bis (?:dangerous|strong|weak|good|bad)\b', s)): return True
        if re.match(r'compare\b', s) or re.search(r'\bask(?: \w+){0,2}: ', s) and s.rstrip().endswith('?') and not re.search(r'<[SM]\d', s): return True
        if S.nodes or re.search(r'<(?:S\d+|M\d+|PLAYED)>', s): return False
        if any(e.kind == 'P' and e.id in here and (e.sqs or (e.owner is not None and e.owner != self.w.you)) for e in S.t.ents): return False
        if self.question and re.search(r'\bwhat does each|\bwhat do i\b', S.src.lower()): return True
        return bool(GENERIC.search(s) or IMPER.search(s) or PLURAL.search(s))

    # ------------------------------------------------------------ whole-line claims
    def special(self):
        S = self.S; w = self.w
        m = re.match(r'(?:with|after) (?:the |this )?(?:better|best|stronger|right) move,', S.s)
        if m: self.cover.append(m.span()); S.s = ' ' * m.end() + S.s[m.end():]
        for rx, fn in RULES:
            for m in list(rx.finditer(S.s)):
                r = fn(self, m)
                if r is not False:
                    a, b = r if isinstance(r, tuple) else m.span(); self.cover.append((a, b)); S.s = S.s[:a] + ' ' * (b - a) + S.s[b:]

    def lines_of(self, ref=None):
        """[(reference, start, line, name, label)] for the frame in force."""
        w = self.w; out = []; f = self.S.frame
        fs = [f] if f else ['played', 'better'] if w.N1 else ['better']
        for x in fs:
            n = self.base(x)
            if not n: continue
            for pv, name in w.pvs(n.board): out.append((x, n, w.playout(n.board, pv), name))
        return out

    @staticmethod
    def canon(mine, theirs):
        """What is left when equal captures cancel out: (Counter, Counter)."""
        a, b = Counter(mine), Counter(theirs)
        for x, y in ((a, b), (b, a)):
            for k in [k for k in x if isinstance(k, tuple)]:
                while x[k] and y[k[1]]: x[k] -= 1; y[k[1]] -= 1; y[1] += 1
        c = a & b; a, b = a - c, b - c
        for i, j in ((2, 3), (3, 2)):
            k = min(a[i], b[j]); a[i] -= k; b[j] -= k
        return +a, +b

    @staticmethod
    def worth(c): return sum((VAL[k[1]] - 1 if isinstance(k, tuple) else VAL[k]) * n for k, n in c.items())
    @staticmethod
    def names(c): return ', '.join(f"{'promotes to ' if isinstance(k, tuple) else ''}{n if n > 1 else ''}{NAME[k[1] if isinstance(k, tuple) else k]}" for k, n in c.items()) or 'nothing'

    def items(self, txt):
        c = Counter(); minor = 0
        for m in re.finditer(r'(?:(\d+) )?<P(\d+)>', txt):
            e = self.S.t.ents[int(m.group(2))]
            if e.neg: continue
            if e.sqs or not e.ptype or e.ptype == 6: return None
            c[e.ptype] += int(m.group(1)) if m.group(1) else max(1, e.count or 1) if not (e.plural and (e.count or 1) == 1) else 2
        return c

    def p_sum(self, m):
        S = self.S; w = self.w
        l1 = self.items(m.group('l1'))
        if l1 is None or S.nodes and not self.explicit and not m.group('l2') and len(l1) == 1: return False
        if not S.frame and not m.group('l2') and not m.group('l3') and sum(l1.values()) == 1: return False
        if re.search(r'\bthreat|\b(?:can|could|wants?|if|would)\b', S.s[:m.end()]): return False
        lose = lambda v: bool(re.match(r'los|drop|gives|give|gave', v))
        s1 = w.you if m.group('s1') == 'YOU' else not w.you
        if lose(m.group('v1')): s1 = not s1
        cl = {s1: l1, not s1: Counter()}
        if m.group('l2'):
            l2 = self.items(m.group('l2')); s2 = w.you if m.group('s2') == 'YOU' else not w.you
            if lose(m.group('v2')): s2 = not s2
            if l2 is None: return False
            if s2 == s1: cl[s1] = l1 + l2
            else: cl[s2] = l2
        elif m.group('l3'):
            l3 = self.items(m.group('l3'))
            if l3 is None: return False
            cl[not s1] = l3
        self.sum_claim(cl, s1, m)

    def sum_claim(self, cl, s1, m):
        w = self.w; q = m.group(0); want = self.canon(list(cl[True].elements()), list(cl[False].elements()))
        gain = self.worth(cl[s1]) - self.worth(cl[not s1]); near = None; last = None; best = None
        for fr, n, pv, name in self.lines_of():
            L0 = w.ledger(w.b0, n.board, pv); L1 = w.ledger(n.board, n.board, pv)
            for L in (L0, L1):
                bal = {}
                for i, q_, t in L:
                    if q_: a_, b_ = self.canon(t[True], t[False]); bal[i] = (self.worth(a_) - self.worth(b_)) * (1 if s1 else -1)
                for i, q_, t in L:
                    if not q_ or any(i < j <= i + 5 and bal[j] <= bal[i] - min(2, max(1, gain)) or i < j <= i + 9 and bal[j] <= max(0, .25 * bal[i]) for j in bal) and not any(i < j <= i + 9 and j == max(z for z in bal if z <= i + 9) and bal[j] >= bal[i] for j in bal): continue   # half an exchange is not a result
                    c = self.canon(t[True], t[False]); raw = (Counter(t[True]), Counter(t[False]))
                    ok = c == want or raw == (cl[True], cl[False]); d = (self.worth(c[0]) - self.worth(c[1])) * (1 if s1 else -1)
                    txt = f"{name} {n.label}: {w.pvtext(n.board, pv, max(i, 1))}: White takes {self.names(c[0])}, Black takes {self.names(c[1])}"
                    if ok:
                        fd = bal[max(z for z in bal if z <= i + 10)]
                        rank = 2 if i <= 12 and fd >= .6 * d else 1
                        if best is None or rank > best[0]: best = (rank, txt + ('' if rank == 2 else ' (far off or given back later)'), fr)
                    elif gain > 0 and best is None and all(sorted(VAL[k] for k in c[z].elements() if not isinstance(k, tuple)) == sorted(VAL[k] for k in want[z].elements()) for z in (0, 1)): near = near or ('same worth, other pieces: ' + txt, fr)
                    elif gain > 0 and d > gain and all(not cl[z] - raw[not z] for z in (True, False)): near = near or ('these are taken, and more: ' + txt, fr)
                    if L is L0: last = (txt, fr)
        kind = dict(cause=True, gain=gain, need=gain, gainer='you' if s1 == w.you else 'opp')
        wd = lambda fr: 'played' if fr == 'played' else 'best'
        if best: return self.add('material', T if best[0] == 2 else U, best[1], q, m.span(), world=wd(best[2]), **kind)
        if near: return self.add('material', U, near[0], q, m.span(), world=wd(near[1]), **kind)
        self.add('material', F, 'no settled point of the line has this balance; at its end ' + (last[0] if last else ''), q, m.span(), world=wd(last[1] if last else 'played'), **kind)

    def p_even(self, m):
        """'the pieces are traded evenly', 'pieces of equal value are traded on b3'"""
        w = self.w; sq = self.S.t.ents[int(m.group('sq'))].sq if g_(m, 'sq') else None; res = None
        for fr, n, pv, name in self.lines_of():
            full = [n.mv.uci()] + pv
            L = w.ledger(w.b0, n.board, pv)
            for i, q_, t in L:
                if not q_ or i > 12: continue
                a, b = self.canon(t[True], t[False]); d = self.worth(a) - self.worth(b)
                on = sq is None
                if sq is not None:   # what stood on that square, piece by piece
                    x = w.b0.copy(stack=False); got = {True: [], False: []}
                    for u in full[:i + 1]:
                        mv = chess.Move.from_uci(u)
                        if mv.to_square == sq and x.is_capture(mv): got[x.turn].append(VAL[1 if x.is_en_passant(mv) else x.piece_type_at(sq)])
                        x.push(mv)
                    on = bool(set(got[True]) & set(got[False]))
                txt = f"{name} {n.label}: {w.pvtext(n.board, pv, max(i, 1))}: White takes {self.names(Counter(t[True]))}, Black takes {self.names(Counter(t[False]))}"
                if t[True] and t[False] and (d == 0 or sq is not None) and on: return self.add('trade', T, txt, m.group(0), m.span(), cause=bool(sq), even=True)
                if t[True] and t[False] and on and abs(d) <= 1: res = (U, txt)
            if res is None: res = (F, txt if L else 'no line')
        self.add('trade', res[0] if res else U, res[1] if res else 'no line', m.group(0), m.span(), cause=False, even=True)

    def p_nobody(self, m):
        """'nobody loses a piece right away': no settled loss of a piece within the next few moves"""
        w = self.w; res = []
        soon = bool(re.search(r'right away|at once|immediately|soon', self.S.s))
        for fr, n, pv, name in self.lines_of():
            L = w.ledger(w.b0, n.board, pv); worst = 0; txt = f'{name} {n.label}: {w.pvtext(n.board, pv, 6)}: even'
            for i, q_, t in L:
                if not q_ or i > (6 if soon else 10): continue
                a, b = self.canon(t[True], t[False]); d = abs(self.worth(a) - self.worth(b))
                big = max([VAL[k] for c in (a, b) for k in c if not isinstance(k, tuple)] or [0])
                if d > worst or big >= 3 and d >= 2 > worst: worst = d; txt = f'{name} {n.label}: {w.pvtext(n.board, pv, max(i, 1))}: White takes {self.names(a)}, Black takes {self.names(b)}'
            res.append((F if worst >= 3 else U if worst else T, txt))
        if not res: return False
        r = min(res, key=lambda z: [T, U, F].index(z[0])); self.add('no_material_loss', r[0], r[1], m.group(0), m.span())

    def p_rescue(self, m):
        """'it rescues the threatened knight on g4': it could be won before the move, and cannot after it"""
        w = self.w; e = self.S.t.ents[int(m.group('x'))] if g_(m, 'x') else None; n = self.S.nodes[0] if self.S.nodes else (self.hist or [None])[-1] if e is None else self.base() or w.NB
        if not n or e is not None and not e.sqs: return False
        q = e.sqs[0] if e is not None else n.mv.from_square; b0 = n.prev; p = b0.piece_at(q)
        if not p or e is not None and e.ptype and p.piece_type != e.ptype: return self.add('rescue', F, f'before the move: {show(b0, q)}', m.group(0), m.span(), cause=True)
        if p.piece_type == 6: r0 = (T if b0.is_check() else F, 9)
        else:
            v, mv = best_see(b0, q); att = b0.attackers(not p.color, q); v = v or 0
            if v <= 0 and att:   # an attack that costs something other than on the square itself
                x = flip(b0, not p.color)
                for z in captures_of(b0, q, not p.color)[0]:
                    y = x.copy(stack=False); y.push(z)
                    if x.is_valid() and y.is_valid() and see(x, z) >= 0:
                        gn, _ = w.swing(not p.color, x, y, 14); v = max(v, gn)
            r0 = (T if v > 0 else F, v)
        if r0[0] == F: return self.add('rescue', F, f'{show(b0, q)} could not be won before the move' + ('' if b0.attackers(not p.color, q) else ' (nothing attacks it)'), m.group(0), m.span(), cause=True, targets=[SN(q)])
        nq = n.mv.to_square if n.mv.from_square == q else q
        v1 = (best_see(n.board, nq)[0] or 0) if n.board.piece_at(nq) else 9
        took = cap_value(b0, n.mv) if b0.is_capture(n.mv) else 0
        v = T if v1 - took <= 0 or v1 < r0[1] and v1 - took < 1 else F
        if v == F:
            gn, _ = w.swing(not p.color, b0, n.board)   # it may be taken in name only
            v = T if gn <= 0 else U if gn < r0[1] else F
        self.add('rescue', v, f"{show(b0, q)} could be won (worth {r0[1]}) before {n.san}; afterwards {'it is safe' if v == T else 'it can still be won'}", m.group(0), m.span(), cause=True, targets=[SN(q)])

    def p_isTrade(self, m):
        w = self.w; n = next((self.S.mnodes.get(int(k)) for k in re.findall(r'<M(\d+)>', self.S.s[:m.start()])[::-1]), None) or (self.hist[-1] if self.hist else self.base())
        if not n or not n.prev.is_capture(n.mv): n = self.base()
        if not n or not n.prev.is_capture(n.mv): return self.add('trade', F, 'the move takes nothing', m.group(0), m.span(), even=True)
        got = cap_value(n.prev, n.mv); rec = [z for z in n.board.legal_moves if z.to_square == n.mv.to_square]; sn = n.san
        if not rec: return self.add('trade', F, f'{sn} cannot be answered by taking back', m.group(0), m.span(), even=True)
        lost = VAL[n.board.piece_type_at(n.mv.to_square)]; c = max(w.moverank(n.board, z)[0] for z in rec); top = w.lines(n.board, 2)[0]['cp']
        v = F if abs(got - lost) > 1 else T if winp(top) - winp(c) <= 8 else U
        self.add('trade', v, f'{sn} takes {got}, the recapture takes {lost}; taking back scores {fmt(c)} against {fmt(top)} for the best answer', m.group(0), m.span(), even=True)

    def p_tradeof(self, m):
        """'it is a trade: 2 rooks for a queen': the settled balance has these on the two sides, whichever way round"""
        a, b = self.items(m.group('l1')), self.items(m.group('l2'))
        if a is None or b is None: return False
        rank = {T: 2, U: 1, F: 0}; k0 = len(self.claims); res = []
        for c in (True, False):
            self.sum_claim({c: a, not c: b}, c, m); res += self.claims[k0:]; del self.claims[k0:]
        r = max(res, key=lambda c: rank[c.verdict]); self.add('trade', r.verdict, r.proof, m.group(0), m.span(), cause=True, even=True, world=r.world)

    def p_newpiece(self, m):
        n = (self.S.nodes or self.hist or [None])[-1]
        if not n: return False
        q = n.mv.from_square; p = n.prev.piece_at(q); castle = n.prev.is_castling(n.mv)
        self.add('develops', T if p.piece_type in (2, 3, 4, 5) and on_home(n.prev, q) or castle else U if p.piece_type in (2, 3, 4, 5) and chess.square_rank(q) == (0 if p.color else 7) else F, f'before {n.san}: {show(n.prev, q)}', m.group(0), m.span(), cause=True, positional=True)

    def p_reach(self, m):
        """'the queen on d7 can reach fewer squares than it could on g5', 'it can reach more squares from there'"""
        S = self.S; w = self.w; e = S.t.ents[int(m.group('x'))] if g_(m, 'x') else None; more = m.group('d') == 'more'
        n = self.base('played') if e is not None and S.frame == 'played' else (S.nodes or self.hist or [None])[-1]
        if not n: return False
        q = (e.sqs or [None])[0] if e is not None else n.mv.to_square
        if q is None or not n.board.piece_at(q): return self.add('mobility', F, f'{SN(q) if q is not None else "?"} is empty', m.group(0), m.span(), cause=True, positional=True)
        def cnt(b, z): c = b.color_at(z); return sum(1 for t in b.attacks(z) if b.color_at(t) != c)
        a = cnt(n.board, q); o = S.t.ents[int(m.group('sq'))].sq if g_(m, 'sq') else None; ref = []
        if o is not None:
            for x in (w.b0, w.NB.board if w.NB else None):
                if x is None: continue
                if x.piece_at(o) and x.piece_type_at(o) == n.board.piece_type_at(q): ref.append(cnt(x, o))
                else:
                    y = n.board.copy(stack=False); pc = y.remove_piece_at(q); y.set_piece_at(o, pc); ref.append(cnt(y, o))
        else: ref = [cnt(n.prev, n.mv.from_square)]
        ok = [a > r if more else a < r for r in ref]
        self.add('mobility', T if any(ok) else F, f'{a} squares from {SN(q)}, against {ref}', m.group(0), m.span(), cause=True, positional=True)

    def p_centre(self, m):
        n = (self.S.nodes or self.hist or [None])[-1]
        if not n: return False
        t = n.mv.to_square; C = {27, 28, 35, 36}; ok = t in C or bool(C & set(n.board.attacks(t)))
        self.add('centre', T if ok else F, f'{n.san}: ' + ('stands on or covers a central square' if ok else 'does not touch the centre'), m.group(0), m.span(), cause=True, positional=True)

    def p_backward(self, m):
        e = self.S.t.ents[int(m.group('x'))]; q = (e.sqs or [None])[0]; n = self.base() or self.w.N0
        if q is None: return False
        for n in self.frame_nodes() if self.S.frame else [n]:
            b = n.board; p = b.piece_at(q)
            if not p or p.piece_type != 1: continue
            d = 1 if p.color else -1; f, r = chess.square_file(q), chess.square_rank(q)
            helpers = [z for z in b.pieces(1, p.color) if abs(chess.square_file(z) - f) == 1 and (chess.square_rank(z) - r) * d <= 0]
            front = q + 8 * d; cover = any(b.piece_type_at(z) == 1 for z in b.attackers(not p.color, front))
            if not helpers and cover: return self.add('pawn_structure', T, f'{show(b, q)}: no pawn beside or behind it, and an enemy pawn covers {SN(front)} {n.label}', m.group(0), m.span(), cause=True, positional=True)
        self.add('pawn_structure', F, f'{SN(q)} is not a backward pawn', m.group(0), m.span(), cause=True, positional=True)

    def p_kingout(self, m):
        n = (self.S.nodes or self.hist or [None])[-1]
        if not n: return False
        mv = n.mv; ok = n.prev.piece_type_at(mv.from_square) == 6 and chess.square_file(mv.from_square) in (3, 4) and chess.square_file(mv.to_square) not in (3, 4)
        self.add('king_safety', T if ok else F, f"{n.san}: the king goes from {SN(mv.from_square)} to {SN(mv.to_square)}", m.group(0), m.span(), cause=True, positional=True, node=n.label)

    def p_pairgone(self, m):
        """'the bishop on b5 is gone, and with it the pair of bishops': given up, not simply lost"""
        w = self.w; e = self.S.t.ents[int(m.group('p'))]; q = (e.sqs or [None])[0]; best = None
        if q is None: return False
        for fr, n, pv, name in self.lines_of():
            x = w.b0.copy(stack=False); at = {z: z for z in x.pieces(3, True) | x.pieces(3, False)}; seen = None
            for i, u in enumerate([n.mv.uci()] + pv[:4]):
                mv = chess.Move.from_uci(u); src = at.pop(mv.from_square, None); hit = at.pop(mv.to_square, None)
                if hit is not None and q in (hit, mv.to_square): seen = (x.color_at(mv.to_square), i, x.san(mv))
                if src is not None: at[mv.to_square] = src
                x.push(mv)
                if seen:
                    c = seen[0]; two = len(w.b0.pieces(3, c)) == 2 and len(x.pieces(3, c)) == 1
                    best = (T if two else F, f"{seen[2]} takes it; {'White' if c else 'Black'} had {len(w.b0.pieces(3, c))} bishops and has {len(x.pieces(3, c))}"); break
            if best and best[0] == T: break
        best = best or (F, 'that bishop is not taken in the next moves'); self.add('bishop_pair', best[0], best[1], m.group(0), m.span(), cause=True, positional=True)

    def p_overload(self, m):
        w = self.w; e = self.S.t.ents[int(m.group('p'))]; q = (e.sqs or [None])[0]; z = [self.S.t.ents[int(i)] for i in re.findall(r'<[SPM](\d+)>', m.group('jobs'))]; z = [(a.sqs or [None])[0] if a.kind == 'P' else a.to if a.kind == 'M' else a.sq for a in z]
        if q is None or len(z) != 2 or None in z: return False
        n = self.base() or w.N0; b = n.board; p = b.piece_at(q)
        if not p: return self.add('overload', F, show(b, q), m.group(0), m.span(), cause=True)
        cov = [a in b.attacks(q) for a in z]; hit = [bool(b.attackers(not p.color, a)) for a in z]
        self.add('overload', T if all(cov) and all(hit) else U if all(cov) and any(hit) else F, f"{show(b, q)} covers {[SN(a) for a, c in zip(z, cov) if c]}; attacked there: {[SN(a) for a, h in zip(z, hit) if h]}", m.group(0), m.span(), cause=True, targets=[SN(a) for a in z])

    def p_missedsome(self, m):
        w = self.w; g, _ = w.swing(w.you, w.b0, w.b0); mt = self.mate(w.b0, w.you); g1, _ = w.swing(w.you, w.b0, w.N1.board) if w.N1 else (0, 0)
        self.add('missed_gain', T if mt or g >= 1 else F, f'the best move nets {g:+d}, the move played {g1:+d}', m.group(0), m.span())

    def p_backon(self, m):
        w = self.w; n = self.base() or (self.S.nodes[0] if self.S.nodes else None)
        return False

    def p_answer(self, m):
        """'the opponent's best answer and what follows: A, B, C'"""
        w = self.w; S = self.S; ns = S.nodes
        if not ns: return False
        r = w.moverank(ns[0].prev, ns[0].mv); d = winp(r[1]) - winp(r[0]); q = m.group(0)
        self.add('best_answer', T if d <= 4 else U if d <= 8 else F, f'{ns[0].san}: {fmt(r[0])}; best {fmt(r[1])}', q, m.span())
        bad = next((i for i in range(1, len(ns)) if ns[i].prev.fen() != ns[i - 1].board.fen()), None)
        if bad: self.add('line', F, f'{ns[bad].san} does not follow {ns[bad - 1].san}', S.src[:80])
        elif len(ns) > 1:
            worst = max(winp(b) - winp(a) for a, b in (w.moverank(n.prev, n.mv) for n in ns[1:4])); self.add('line', T if worst <= 8 else U if worst <= 16 else F, 'the moves follow one another; worst of them costs ' + f'{worst:.0f} points', S.src[:80])

    def p_race(self, m):
        """'a pawn gets to a3 (and no enemy pawn can stop it)', '... gets through to f8 and turns into a rook'"""
        S = self.S; w = self.w; q = S.t.ents[int(m.group('sq'))].sq; e = S.t.ents[int(m.group('p'))]; rest = S.s[m.end():]
        want = bool(re.search(r'\b(?:no|passed|cannot)\b', rest)); pr = re.search(r'(?:turns? into|becomes?|promotes? to|queens?)\s*(?:<P(\d+)>)?', rest)
        pt = S.t.ents[int(pr.group(1))].ptype if pr and pr.group(1) else 5 if pr and 'queen' in pr.group(0) else None; seen = None
        for fr, n, pv, name in self.lines_of():
            for off, start, line in ((0, n.prev, [n.mv.uci()] + pv),):
                x = start.copy(stack=False); src = {}
                for i, u in enumerate(line[:26]):
                    mv = chess.Move.from_uci(u); k = x.piece_at(mv.from_square); o = src.pop(mv.from_square, mv.from_square); src[mv.to_square] = o; san = x.san(mv); x.push(mv)
                    if k.piece_type == 1 and mv.to_square == q and (e.owner is None or k.color == e.owner) and (not e.sqs or o in e.sqs):
                        ok = (not want or mv.promotion or passed(x, q)) and (not pt or mv.promotion == pt); seen = (T if ok else F, f"{san} is move {i} of the {name} {n.label}" + ('' if not want else ', passed' if passed(x, q) else ', but an enemy pawn can still stop it')); 
                        if ok: return self.fin(seen, m, rest, k.color)
        self.fin(seen or (F, f'no pawn gets to {SN(q)} in the lines'), m, rest, None)
    def fin(self, r, m, rest, c):
        self.add('pawn_race', r[0], r[1], m.group(0), (m.start(), m.end() + len(rest)), cause=True, positional=True)
        a = m.end(); self.S.s = self.S.s[:a] + ' ' * len(rest)

    def p_wasthere(self, m):
        a = self.lastrel; w = self.w
        if not a: return False
        A, X = a
        def has(b): return any(t in b.attacks(q) and b.color_at(t) != b.color_at(q) for q in A for t in X if b.piece_at(q) and b.piece_at(t))
        v0, v1 = has(w.b0), has(w.N1.board)
        self.add('standing_threat', T if v0 and v1 else F, f'before the move: {"attacked" if v0 else "not attacked"}; after it: {"attacked" if v1 else "not attacked"}', m.group(0), m.span(), cause=False)

    def p_worse(self, m):
        d = self.wloss(); w = self.w
        self.add('verdict', T if d >= 3 else F if d < 1 else U, f'{w.N1.san}: {fmt(w.cp0())} to {fmt(w.cp1())}', m.group(0), m.span())
    def p_nothing_single(self, m):
        """'no one thing to point at', 'no single thing goes wrong': false when the move simply loses material"""
        w = self.w; sg = 1 if w.you else -1; e = {'played': [], 'best': []}
        for k, n in (('played', w.N1), ('best', w.NB)):
            for pv, name in w.pvs(n.board) if n else []:
                L = [r for r in w.ledger(w.b0, n.board, w.playout(n.board, pv)) if r[1] and r[0] <= 12]
                e[k].append(sg * self.net(L[-1][2]) if L else 0)
        gaps = [b - a for a in e['played'] for b in e['best']] or [0]; r = self.mate(w.N1.board, not w.you) if w.N1 else None
        self.add('no_single_cause', F if min(gaps) >= 2 or r else T if min(gaps) <= 0 else U, f"material for you when the lines settle: after the move {e['played']}, after the best move {e['best']}", m.group(0), m.span())
    def net(self, t):
        a, b = self.canon(t[True], t[False]); return self.worth(a) - self.worth(b)
    def p_better_exists(self, m):
        d = self.wloss(); s = m.group(0); lo = 9 if 'much' in s else 5 if re.search('meaningful|clear|significant', s) else 2
        self.add('verdict', T if d >= lo else U if d >= lo * .6 else F, f'the best move is worth {d:.0f} more winning points', s, m.span())
    def p_missedwin(self, m):
        w = self.w; c = w.cp0(); d = self.wloss()
        self.add('verdict', F if d < 5 else T if c >= 180 else U if c >= 100 else F, f'before the move {fmt(c)}, after it {fmt(w.cp1())}', m.group(0), m.span())
    def p_blunderlost(self, m):
        d = self.wloss(); self.add('verdict', T if d >= 14 else U if d >= 9 else F, f'{self.w.N1.san} drops the winning chances by {d:.0f} points', m.group(0), m.span())
    def p_tradeworse(self, m): return self.p_worse(m)
    def p_costmore(self, m):
        w = self.w; best = None
        for pv, name in w.pvs(w.N1.board):
            pv = w.playout(w.N1.board, pv)
            for i, q_, t in w.ledger(w.b0, w.N1.board, pv):
                if q_ and i <= 8: d = self.worth(Counter(t[w.you])) - self.worth(Counter(t[not w.you])); best = d if best is None else min(best, d)
        self.add('trade', T if best is not None and best < 0 else F, f'settled balance for you {best}', m.group(0), m.span(), cause=True)

    def p_movedagain(self, m):
        S = self.S; w = self.w; e = S.t.ents[int(m.group('x'))]; q = (e.sqs or [None])[0]; n = w.N1
        if q is None: return False
        frm = n.mv.from_square if n.mv.to_square == q else q; p = w.b0.piece_at(frm)
        self.add('moved_again', T if p and not on_home(w.b0, frm) and p.piece_type != 1 else F, f'before the move: {show(w.b0, frm)}', m.group(0), m.span(), cause=True, positional=True)
    def p_nevermoved(self, m):
        e = self.S.t.ents[int(m.group('x'))]; b = self.w.N1.board if self.w.N1 else self.w.b0
        ok = any(b.piece_at(q) and b.piece_type_at(q) == e.ptype and on_home(b, q) for q in e.sqs or [])
        self.add('undeveloped', T if ok else F, 'on its starting square' if ok else 'not on its starting square', m.group(0), m.span(), cause=True, positional=True)

    def p_driven(self, m):
        """'the pawn attacks the bishop, and that piece has to spend a move on going to e6'"""
        w = self.w; q = self.S.t.ents[int(m.group('sq'))].sq; X = self.lastrel[1] if self.lastrel else []
        for fr, n, pv, name in self.lines_of():
            x = n.board.copy(stack=False)
            for i, u in enumerate(pv[:8]):
                mv = chess.Move.from_uci(u); san = x.san(mv)
                if mv.to_square == q and (not X or mv.from_square in X): return self.add('driven', T, f'{san} in the {name}: {w.pvtext(n.board, pv, i + 1)}', m.group(0), m.span())
                x.push(mv)
        b = next((n for n in self.frame_nodes() if any(n.board.piece_at(z) for z in X)), None) if self.S.frame else None
        ok = b and any(mv.to_square == q and mv.from_square in X for mv in flip(b.board, b.board.color_at(X[0])).legal_moves)
        self.add('driven', U if ok else F, 'possible, but not what the lines show' if ok else 'the piece does not go there in the lines', m.group(0), m.span())

    def p_whichguard(self, m):
        """'the rook takes the queen on d3, which was guarding the pawn on d5': what was taken did the guarding"""
        n = self.S.mnodes.get(int(m.group('k'))); X = self.ref(m.group('x'))
        if not n or not n.prev.is_capture(n.mv): return False
        b = n.prev; q = n.mv.to_square; la = [z for a in X for z in self.loc(a, b)]
        ok = [z for z in la if z in b.attacks(q) and b.color_at(z) == b.color_at(q)]
        self.add('defend', T if ok else F, f"{show(b, q)} {'guards' if ok else 'does not guard'} {', '.join(SN(z) for z in la) or 'it'} before {n.san}", m.group('q'), m.span('q'), cause=True, targets=[SN(z) for z in ok]); return m.span('q')

    def p_reveal(self, m):
        """'the move attacks a loose piece': the move may do so by stepping out of the way"""
        n = (self.S.nodes or self.hist or [None])[-1]; X = self.ref(m.group('x'))
        if not n or not X: return False
        for z in [z for a in X for z in self.loc(a, n.board)]:
            by = [q for q in n.board.attackers(n.mover, z) if n.board.color_at(z) != n.mover and q != n.mv.to_square and n.mv.from_square in chess.SquareSet.between(q, z)]
            if by and z not in n.board.attacks(n.mv.to_square): self.lastrel = (by, [z]); self.add('attack', T, f'{n.san} opens the way for {show(n.board, by[0])} to {SN(z)}', m.group(0), m.span(), cause=True, targets=[SN(z)]); return
            if z not in n.board.attacks(n.mv.to_square) and n.board.color_at(z) != n.mover:
                x = flip(n.board, n.mover); y = n.prev if n.prev.turn == n.mover else flip(n.prev, n.mover)
                a, b = (best_see(x, z)[0] or 0) if x.is_valid() else 0, (best_see(y, z)[0] or 0) if y.is_valid() and y.piece_at(z) else 0
                if a > b: return self.add('attack', U, f'{n.san} does not attack {SN(z)} itself, but the piece there can be won now and could not before', m.group(0), m.span(), cause=True, targets=[SN(z)]) and None
        return False

    def p_closer(self, m):
        n = (self.S.nodes or self.hist or [None])[-1]
        if not n: return False
        def d(q, z): return chess.square_distance(q, z)
        cen = [27, 28, 35, 36]; f, t = n.mv.from_square, n.mv.to_square; ps = [q for q, p in n.board.piece_map().items() if p.piece_type == 1]
        king = n.board.king(not n.mover); same = min(d(t, c) for c in cen) == min(d(f, c) for c in cen) or d(t, king) < d(f, king)
        ok = min(d(t, c) for c in cen) < min(d(f, c) for c in cen) or sum(d(t, q) for q in ps) < sum(d(f, q) for q in ps)
        self.add('activity', T if ok else U if same else F, f'{SN(f)} to {SN(t)}: ' + ('nearer to the centre or the pawns' if ok else 'not nearer to the centre or the pawns'), m.group(0), m.span(), cause=True, positional=True)

    def p_stopsmate(self, m):
        w = self.w; n = self.S.nodes[0] if self.S.nodes else self.base()
        if not n: return False
        x = w.threat_board(n.prev, not n.mover); y = w.threat_board(n.board, not n.mover) if n.board.turn != n.mover else n.board
        a = self.mate(x, not n.mover) if x is not None and x.is_valid() else None; b = self.mate(n.board, not n.mover)
        self.add('mate', F if b or not a else T if a <= 5 else U, f"before: {'mate in ' + str(a) + ' threatened' if a else 'no mate threatened'}; after {n.san}: {'mate in ' + str(b) if b else 'none'}", m.group(0), m.span(), cause=True)

    def p_left(self, m):
        """'Left unprotected after this move: knight on g5, pawn on b7'"""
        b = self.base('played') or self.w.N0
        for x in re.finditer(r'<P(\d+)>', m.group('l')):
            e = self.S.t.ents[int(x.group(1))]; r = ('P', e); la = self.loc(r, b.board); hang = 'hang' in m.group('v')
            ok = [q for q in la if self.t_hang(b.board, q) or not hang and self.t_undef(b.board, q)]
            self.add('undefended', T if ok else F, f"{show(b.board, (la or e.sqs or [0])[0])}: {'can be won or has no defender' if ok else 'defended and safe' if la else 'no such piece'} {b.label}", f"{m.group('v')}: <P{x.group(1)}>", cause=True, targets=[SN(q) for q in la])

    def p_threatake(self, m):
        """'the knight on d5 threatens to take the bishop on e3' inside a frame: read where the piece stands"""
        S = self.S; w = self.w; A = S.t.ents[int(m.group('a'))]; X = S.t.ents[int(m.group('x'))]
        return False

    def p_position(self, m):
        """'your position is then: clearly worse' at the end of the line of the frame"""
        w = self.w; n = self.base()
        if not n: return False
        word = m.group('v'); lvl = self.evalword(word)
        if not lvl: return False
        deg = 'slightly' if 'slight' in word else 'clearly' if re.search('clear|much', word) else ''
        cp = w.cp(n.board, w.you); c = -cp if lvl in ('worse', 'losing') else cp
        rng = {'winning': (300, 200), 'losing': (300, 200), 'equal': (75, 130)}.get(lvl) or {'slightly': (35, 200), 'clearly': (120, 600), '': (40, 9999)}[deg]
        if lvl in ('winning', 'losing'): v = T if c >= rng[0] else U if c >= rng[1] else F
        elif lvl == 'equal': v = T if abs(cp) <= 75 else U if abs(cp) <= 110 else F
        elif deg == 'slightly': v = T if 25 <= c <= 200 else U if 5 <= c <= 260 else F
        elif deg == 'clearly': v = T if 120 <= c <= 700 else U if c >= 85 else F
        else: v = T if c >= 40 else U if c >= 10 else F
        self.add('eval', v, f'{n.label} {fmt(cp)} for you', m.group(0), m.span())

def g_(m, n):
    try: return m.group(n)
    except IndexError: return None

def R(p): return re.compile(p)
RULES = [
    (R(r"\b(?:the opponent's |your opponent's |<OPP> )?(?:the )?best (?:answer|reply|response)(?: and what follows)?(?= ?:| is\b)"), Ctx.p_answer),
    (SUM, Ctx.p_sum),
    (R(r"(?:\bthe )?(?:<P\d+>|\bpieces\b|\beverything\b)(?: (?:is|are|get|gets|will be|then|now|simply|just))* (?:traded|exchanged|swapped)(?: off)? (?:evenly|equally|one for one)\b"), Ctx.p_even),
    (R(r"<P\d+> of (?:equal|the same) (?:value|worth) (?:are|get|is) (?:traded|exchanged|swapped)(?: on <S(?P<sq>\d+)>)?"), Ctx.p_even),
    (R(r"\b(?:nobody|no one|neither side|neither player)\b(?: \w+){0,3}? (?:loses?|wins?|gains?|drops?) (?:<P\d+>|anything|material)(?: (?:right away|at once|immediately|soon))?"), Ctx.p_nobody),
    (R(r"\b(?:rescu\w+|sav(?:es?|ed|ing)|brings? to safety) <P(?P<x>\d+)>"), Ctx.p_rescue),
    (R(r"\b(?:gets?|brings?|takes?|moves?) <IT> (?:out of danger|to safety|out of trouble)"), Ctx.p_rescue),
    (R(r"\b(?:brings?|gets?|puts?) (?:(?:a |the )?new <P\d+>|<P\d+>) in(?:to)? (?:the )?(?:game|play|action)"), Ctx.p_newpiece),
    (R(r"(?:<P(?P<x>\d+)>|<IT>|\bwhich) can (?:now )?reach (?P<d>more|fewer) <?squares(?: from there| there)?(?: than <IT> (?:could|did) (?:on|from) <S(?P<sq>\d+)>)?"), Ctx.p_reach),
    (R(r"\bfights? for the cent(?:er|re)"), Ctx.p_centre),
    (R(r"<P(?P<x>\d+)> is left behind\b.*$"), Ctx.p_backward),
    (R(r"<IT> (?:is|was) (?:a |an )?(?:even |equal |fair )?(?:trade|exchange|swap) ?(?::|of) (?P<l1>" + LIST + r") (?:for|against) (?P<l2>" + LIST + r")"), Ctx.p_tradeof),
    (R(r"\b(?:takes?|gets?|brings?|moves?) (?:the|your|its) king (?:out of|away from|off) the (?:middle|cent(?:er|re))(?: of the board)?"), Ctx.p_kingout),
    (R(r"\b(?:takes?|gets?|brings?|moves?) <P\d+> (?:out of|away from|off) the (?:middle|cent(?:er|re))(?: of the board)?"), Ctx.p_kingout),
    (R(r"<P(?P<p>\d+)> (?:is|are) (?:gone|traded|given up),? (?:and )?with <IT> (?:goes |went )?(?:the |your )?(?:pair of <P\d+>|<P\d+> pair|bishop pair|pair of bishops)"), Ctx.p_pairgone),
    (R(r"<P(?P<p>\d+)> (?:now )?(?:has|have) two jobs,?:? (?P<jobs>[^<]*<[SPM]\d+>[^<]*<[SPM]\d+>),? (?:and|but) cannot do both(?: (?:\()?overloaded defender\)?)?"), Ctx.p_overload),
    (R(r"\bwhat (?:matters|counts)\b.{0,60}?\bmissed\b:? (?:the better move(?: below)? wins something)?"), Ctx.p_missedsome),
    (R(r"<IT> (?:is|was|would be) (?:just |simply |only |really )?(?:a |an )?(?:even |equal |fair )?(?:trade|exchange|swap)\b"), Ctx.p_isTrade),
    (R(r"<P(?P<p>\d+)> (?:then |now |can |will |soon |finally )*(?:gets?|goes|reaches|arrives|comes|runs|makes it)(?: (?:through|all the way|down|up))* (?:(?:to|on|at) )?<S(?P<sq>\d+)>"), Ctx.p_race),
    (R(r"(?:\b(?:that|this|the)|<IT>) threat (?:was|had been) (?:already )?there before(?: (?:the|this|your) (?:move|<IT>)| the move| <IT>| <PLAYED>)?(?:,? (?:and|but) (?:the |this |your )?(?:move|<IT>|<PLAYED>) (?:did|does) not (?:stop|deal with|change|answer|meet|address) (?:<IT>|it|that))?"), Ctx.p_wasthere),
    (R(r"\b(?:the|your) position (?:gets|got|becomes|became|is) (?:a (?:bit|little) |clearly |much |slightly )?worse(?: after (?:<PLAYED>|<IT>|this|the move))?"), Ctx.p_worse),
    (R(r"\b(?:the|your) position after (?:that|this|the) (?:trade|exchange|swap) is worse(?: than without (?:it|<IT>))?"), Ctx.p_tradeworse),
    (R(r"\b(?:there is |there was )?no(?:t)? (?:one|single|a single|one single) (?:thing|reason|cause|mistake|<P\d+>)(?: (?:to point at|goes wrong|went wrong|to blame|stands out))"), Ctx.p_nothing_single),
    (R(r"\b(?:the )?better (?:move|<IT>)(?: below)?(?: just| simply)? (?:keeps|leaves|gives)(?: <YOU>)?(?: with)? (?:more|(?:a )?(?:somewhat |slightly |little |bit |clearly |much )?better position|a somewhat better position)"), lambda j, m: Ctx.p_better_exists(j, m)),
    (R(r"\ba(?:n)? (?:much |far |clearly |meaningfully |significantly |slightly |somewhat )?(?:better|stronger) (?:move|<IT>) was (?:available|on the board|possible|there)"), Ctx.p_better_exists),
    (R(r"\bmissed win\b"), Ctx.p_missedwin),
    (R(r"\b(?:a )?blunder - significant material or position lost|\bsignificant material or position lost"), Ctx.p_blunderlost),
    (R(r"\b(?:the )?(?:capture|trade|<IT>) (?:has |had )?cost (?:<YOU> )?more than <IT> (?:brought in|won|gained|gave)"), Ctx.p_costmore),
    (R(r"<P(?P<x>\d+)> (?:has |have )?(?:already )?moved (?:again|twice|a second time)"), Ctx.p_movedagain),
    (R(r"<P(?P<x>\d+)> (?:has|have|had) (?:still )?not (?:yet )?(?:moved|been moved|been developed|left (?:its|the) \w+(?: square)?)(?: (?:at all|yet|once))*"), Ctx.p_nevermoved),
    (R(r"<M(?P<k>\d+)>,? (?P<q><IT> (?:was|had been|is) (?:\w+ )?(?:guarding|protecting|defending|covering) (?P<x><P\d+>))"), Ctx.p_whichguard),
    (R(r"<IT> (?:also |now |then )?(?:attacks|hits|threatens) (?P<x><P\d+>)(?! and)"), Ctx.p_reveal),
    (R(r"\b(?:closer|nearer) to (?:the )?(?:action|cent(?:er|re)|pawns|fight|<P\d+>s?|play)"), Ctx.p_closer),
    (R(r"\b(?:<P\d+>|<IT>) (?:has|had|have|needs?|must)(?: to)? (?:to )?(?:spend|lose|waste|use) (?:a |another |one )?(?:move|tempo|time)(?: (?:on|by|to))? (?:go\w*|mov\w*|retreat\w*|run\w*)(?: back| away)? (?:to|on) <S(?P<sq>\d+)>"), Ctx.p_driven),
    (R(r"\b(?:stops?|prevents?|parr(?:y|ies)|blocks?|meets?|covers?|ends?) (?:the |a |any )?(?:threatened |checkmate |mate |mating )+(?:threat|attack|idea)?s?\b"), Ctx.p_stopsmate),
    (R(r"^(?P<v>(?:left |now |pieces? |still )*(?:unprotected|undefended|hanging|loose|unguarded))(?: (?:after|because of|by|with) (?:<PLAYED>|<IT>|this move|the move))?\s*:\s*(?P<l><P\d+>(?:(?:, and |, | and )<P\d+>)*)"), Ctx.p_left),
    (R(r"\b(?:your|the) position (?:is|will be|would be|was)(?: then| now)?\s*:?\s*(?P<v>(?:clearly |slightly |much |completely |roughly |about |a bit |a little )?(?:worse|better|winning|losing|equal|won|lost|level|balanced|even))\b"), Ctx.p_position),
    (R(r"\bnow that\b(?=x)"), Ctx.p_backon),
]
