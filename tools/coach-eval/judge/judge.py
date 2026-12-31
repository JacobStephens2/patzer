"""Independent scorer: finds the board claims in a coach text and checks each on the board and with its own engine."""
import chess, re, json, sys, time
from boardfacts import *
from parse import Tagged, sentences, NUM, Ent
from world import World, Node, winp, fmt
from engine import Engine, MATE
from context import Ctx

T, F, U = 'TRUE', 'FALSE', 'UNDECIDABLE'
AUXW = (r"the piece|the only piece|the only one|the one piece|comes?|came|coming|who|the one|the ones|the side|standing|sitting|standing there|is|are|was|were|be|been|being|now|also|still|already|then|just|simply|can|could|would|will|may|might|have|has|had|not|no longer|cannot|never|left|currently|really|suddenly|"
        r"completely|actually|immediately|directly|only|all|even|again|at once|always|does|do|did|gets?|got|getting|both|itself|that|which|nicely|barely|soon|effectively|stops?|stopped|directly|"
        r"well|very|quite|fully|totally|so|nearly|almost|safely|easily|quietly|badly|too|instead|next|here|to|at the same time|at present|remains?|stays?|stands?|sits?|becomes?|seems?|looks?|and|but|or|by itself|in fact|as well|both of|able|there|goes on|used|needs?|must|should|going|threatens|threatening|tries|starts?|keeps?|continues?")
AUX = r"(?:,?\s+(?:" + AUXW + r"))*,?"
SUB = r"(?P<a><(?:[PM]\d+|IT|YOU|OPP|PLAYED)>)"
OPT = r"(?:" + SUB + AUX + r"\s+)?"
ONE = r"(?:the\s+|a\s+|an\s+)?<[PSM]\d+>|<YOU>|<OPP>|<IT>"
# a second object must not be the subject of the next clause ("attacks your knight, and your queen cannot help")
NXT = r"(?!\s+(?:" + AUXW.replace('and|but|or|', '').replace('|too|', '|').replace('|now|', '|').replace('|at once', '').replace('|at the same time', '').replace('|as well', '').replace('|here|', '|').replace('|again', '').replace('|both|', '|').replace('is|are', 'is|are|falls?|drops?|attacks?|defends?|takes?|hangs?|has|wins?|loses?|goes|comes|stands?', 1) + r")\b(?!\s+(?:at once|time)))"
TL = r"(?P<t>(?:both\s+)?(?:" + ONE + r")(?:\s*(?:, and|,|and|as well as|along with|plus|&)\s*(?:also\s+|then\s+|at the same time\s+)?(?:<[PS]\d+>)" + NXT + r")*)"
NEG = re.compile(r"\b(?:not|cannot|never|no longer|stops?|stopped|without|nothing|nobody|no|none)\b")
STOPS = re.compile(r"\b(?:no longer|stops?|stopped)\b")
FUT = re.compile(r"\b(?:can|could|will|would|may|might|soon|next|threatens|threatening|able|going|to)\b")
V = VAL

STOP = (r"(?:than|because|but|after|if|when|while|although|avoid\w*|against|threat\w*|allow\w*|los\w*|not|let|lets|before|since|so|stop\w*|prevent\w*|answer\w*|repl\w*|met|runs?|wins?|winning|attack\w*|defend\w*|fork\w*|"
        r"of playing|rather|which|until|and <OPP>|for <OPP>|see|saw|drops?|with check|mate)\b")
GOOD = r"(?:good|great|excellent|best|strong|fine|perfect|brilliant|solid|sound|accurate|correct|right|nice)"

class Claim(dict):
    __getattr__ = dict.get

def g(m, n):
    try: return m.group(n)
    except IndexError: return None

class Sent:
    def __init__(self, src, tg): self.src, self.t, self.s, self.nodes, self.mnodes = src, tg, tg.s, [], {}

class Judge(Ctx):
    def __init__(self, eng): self.eng = eng

    # ---------------------------------------------------------------- driver
    def score(self, rec):
        ms = rec.get('moments')
        if rec.get('fen') or not ms: return self.score1(rec)
        # a phase or game summary: each claim may be about any of the listed moments; keep its best verdict
        rs = [self.score1({**rec, **{k: v for k, v in m.items() if k != 'text'}, 'moments': None}) for m in ms if m.get('fen')]
        if not rs: return self.score1(rec)
        out = rs[0]; best = {}
        rank = {T: 2, U: 1, F: 0}
        for i, x in enumerate(rs):
            for c in x['claims']:
                k = (c['sent'], c['type'], c['quote'])
                if k not in best or rank[c['verdict']] > rank[best[k]['verdict']]: best[k] = {**c, 'moment': i}
        out['claims'] = list(best.values()); out['reason'] = None
        out['unparsed'] = [u for u in out['unparsed'] if all(u in x['unparsed'] for x in rs)]
        return out

    def score1(self, rec):
        self.claims, self.unparsed, self.partial = [], [], []
        lang = rec.get('lang') or 'en'
        text = rec.get('text') or ''
        self.rec = rec
        base = {'id': rec.get('id'), 'kind': rec.get('kind'), 'version': rec.get('version'), 'lang': lang, 'text': text, 'fen': rec.get('fen'), 'san': rec.get('san')}
        if not lang.startswith('en'): return {**base, 'skipped': 'language not supported', 'claims': [], 'unparsed': sentences(text), 'reason': None}
        if not rec.get('fen'): return {**base, 'skipped': 'no position given', 'claims': [], 'unparsed': sentences(text), 'reason': None}
        prev = rec.get('previous') or rec.get('prev') or rec.get('previous_move')
        if not isinstance(prev, dict): prev = None
        self.hint = rec.get('kind') == 'hint'
        san = None if self.hint else rec.get('san')   # a hint is given before anything is played
        self.w = World(self.eng, rec['fen'], san, rec.get('best_san'), rec.get('classification'), prev=prev, best_pv=rec.get('best_pv'), reply_pv=None if self.hint else rec.get('reply_pv'))
        self.hist = []; self.lastents = []; self.frame = None; self.lastrel = None; self.advice = []; self.asked = []
        if rec.get('question'): self.read_question(rec['question'])
        for i, x in enumerate(sentences(text)):
            self.idx = i
            n0 = len(self.claims)
            tg = Tagged(x, self.w.you, prior=self.lastents)
            S = Sent(x, tg); self.S = S
            self.question = x.rstrip(' "\')').endswith('?')
            self.cover = []
            self.set_frame()
            self.bind_moves()
            self.named_squares()
            self.do_pieces()
            if self.is_advice() and all(c.type == 'piece_on_square' or c.verdict == F for c in self.claims[n0:]): del self.claims[n0:]; self.advice.append(x); continue
            self.special()
            if not self.question or re.search(r'did you|do you see|see that|notice|\bwhy (?:is|was|does|did|are)\b', x.lower()): self.do_patterns()
            got = self.claims[n0:]
            self.audit(x, got)
            if S.nodes: self.hist = S.nodes[-3:]
            es = [e for e in tg.ents if e.kind in 'PM']
            if es: self.lastents = es
        out = {**base, 'claims': [dict(c) for c in self.claims], 'unparsed': self.unparsed, 'partial': self.partial, 'advice': self.advice}
        out['reason'] = self.reason() if self.w.N1 else None
        return out

    def read_question(self, t):
        """A follow-up answers a question: the moves and pieces named there are what 'it' and 'that move' mean."""
        for x in sentences(t):
            self.idx = -1; self.S = S = Sent(x, Tagged(x, self.w.you, prior=self.lastents)); self.cover = []; self.question = True
            self.set_frame(); self.bind_moves()
            if S.nodes: self.hist = self.asked = S.nodes[-3:]
            es = [e for e in S.t.ents if e.kind in 'PM']
            if es: self.lastents = es
        self.claims.clear(); self.frame = None

    def add(self, type, verdict, proof, quote, span=None, neg=False, **k):
        if neg and verdict in (T, F): verdict = F if verdict == T else T; proof = '(negated) ' + proof
        q = self.plain(quote)
        if span: self.cover.append(span)
        for c in self.claims:
            if c.sent == self.idx and c.type == type and c.quote == q and c.verdict == verdict: return c
        c = Claim(type=type, verdict=verdict, proof=proof, quote=q, sent=self.idx, sentence=self.S.src, **k)
        self.claims.append(c); return c

    def plain(self, q):
        for _ in range(4):
            q = re.sub(r'<([PSM])(\d+)>', lambda m: (self.S.t.ents[int(m.group(2))].text or m.group(0)), q)
        return re.sub(r'<PLAYED>', 'your move', q).replace('<YOU>', 'you').replace('<OPP>', 'the opponent').replace('<IT>', 'it').strip()

    KW = re.compile(r"\b(attack\w*|defend\w*|defence|defense|protect\w*|undefended|unprotected|hang(?:s|ing)?|pin(?:s|ned|ning)?|fork\w*|skewer\w*|discover\w*|trap(?:s|ped|ping)?|check(?:mate|s)?|mate[sd]?|mating|threat\w*|win(?:s|ning)?|won|los(?:e|es|ing|t)|"
                    r"captur\w*|tak(?:e|es|ing)|passed|castl\w+|open(?:s|ed)?|weak\w*|blocks?|blocked|undeveloped|develop\w*|free|stronger|strongest|accurate|option|price|rights|sights|trade[sd]?|trading|double[sd]?|isolated|exposed|better|worse|equal)\b")
    KW = re.compile(KW.pattern[:-4] + r"|expos\w*|cover|shelter|protection|defenders?|starting|original|namely|sights?|eye|pressure|unsafe|escape|retreat|stuck|blunder|mistake|move to play|mating|checked|overload\w*|deflect\w*|decoy\w*|outpost|initiative|en prise|promot\w*|queen(?:s|ing)\b)\b")
    CW = re.compile(r"\b(king|queen|rook|bishop|knight|pawn|piece|exchange|material|check|mate|checkmate|fork|pin|skewer|attack|defen[dcs]|threat|win|lose|castl|hanging|undefended|trapped|[a-h][1-8]|file|diagonal|square|capture)", re.I)

    # words of chess that say nothing about the board where they stand
    IDIOM = re.compile(r"\b(?:take (?:into account|note|care|a (?:\w+ )?(?:look|moment|second))|takes? advantage|(?:your|an|one) eyes? (?:should|must|on|go)|rooks (?:like|love|belong on|want) open files|(?:uses?|using) a (?:pin|fork|skewer|threat)(?=:)|exposed to capture by|take (?:your|some) time)\b")

    def audit(self, x, got):
        if not self.CW.search(x): return
        if not got: self.unparsed.append(x); return
        said = [m.span() for m in self.IDIOM.finditer(self.S.s)]
        loose = [m.group(0) for m in self.KW.finditer(self.S.s) if not any(a <= m.start() < b for a, b in said) if not any(a <= m.start() < b for a, b in self.cover)]
        if loose: self.partial.append({'sentence': x, 'words': loose})

    # ---------------------------------------------------------------- moves
    BETTER = re.compile(r"\b(better|best|stronger|strongest|instead|should have|could have|should|correct|right move|missed|miss|misses|try|consider|prefer\w*|alternative|choice was|option was|looking for|way to go|move was|idea was|improvement|recommend\w*|only move|would have|had to|needed|wanted|chance|playing it safe|more accurate|best was|engine)\b")

    def matches(self, e, b, m):
        p = b.piece_at(m.from_square)
        if e.side is not None and p.color != e.side: return False
        if e.castle:
            if not b.is_castling(m): return False
            ks = chess.square_file(m.to_square) == 6
            return e.castle == '?' or ks == (e.castle == 'k')
        if e.ptype and p.piece_type != e.ptype: return False
        if e.group and e.group != 'piece' and not self.ingroup(e.group, p.piece_type): return False
        if e.fro is not None and m.from_square != e.fro: return False
        if e.file is not None and chess.square_file(m.from_square) != e.file: return False
        if e.ff and chess.FILE_NAMES[chess.square_file(m.from_square)] != e.ff: return False
        if e.fr and str(chess.square_rank(m.from_square) + 1) != e.fr: return False
        if e.to is not None and m.to_square != e.to or e.tos and m.to_square not in e.tos: return False
        if e.promo and m.promotion != e.promo: return False
        if e.cap and not b.is_capture(m): return False
        if e.capt or e.capg:
            t = b.piece_at(m.to_square)
            if b.is_en_passant(m): tp = chess.PAWN
            elif not t: return False
            else: tp = t.piece_type
            if e.capt and tp != e.capt: return False
            if e.capg and not self.ingroup(e.capg, tp): return False
            if e.capowner is not None and p.color == e.capowner: return False
        if e.from_san and e.ptype == chess.PAWN and not e.cap and b.is_capture(m) and not e.fro: return False
        return True

    @staticmethod
    def ingroup(gp, t):
        return {'piece': t != 1 and t != 6, 'minor piece': t in (2, 3), 'major piece': t in (4, 5), 'heavy piece': t in (4, 5)}.get(gp, False)

    def find(self, e, b): return [m for m in b.legal_moves if self.matches(e, b, m)]

    def context_nodes(self):
        """Every position a move could be played from: (penalty, node)."""
        w, S = self.w, self.S; out = []
        if S.frame: return self.frame_context()
        pre = self.pre
        better = bool(self.BETTER.search(pre[-60:])) or bool(re.match(r"\s*(?:was|is|would (?:have been|be)|looks|also)?\s*(?:much |far |clearly |a )?(better|stronger|best|the (?:best|right|correct)|instead|more accurate|would have|could have|kept|avoided|wins a|was the)", self.post))
        after = bool(re.search(r"\b(after|now|reply|replies|answer|respond|then|next|follow\w*|because|allows?|lets?|runs into|met by|can|punish\w*)\b", pre[-50:])) or '<OPP>' in pre[-40:]
        e = self.e
        if S.nodes:
            out.append((1.0 if not better else 1.6, S.nodes[-1])); out.append((3.0, Node(S.nodes[-1].prev, label='alternative to ' + S.nodes[-1].label)))
        if w.N1:
            out.append((1.2 if e.side == (not w.you) or after else 1.9, w.N1))
        out.append((0.0 if better else 1.3 if e.side == w.you and not after else 2.0, w.N0))
        if self.hist and not S.nodes:
            for n in self.hist[::-1]:
                out.append((1.8 if after or not w.N1 else 2.3, n)); out.append((3.2, Node(n.prev, label='alternative to ' + n.label)))
        elif self.hist: out += [(3.1, self.hist[-1]), (3.3, Node(self.hist[-1].prev, label=''))]
        if w.prev: out.append((3.4, Node(w.prev.prev, label="before the opponent's last move")))
        direct = re.search(r'\b(?:reply|replies|answers?|responds?|expect|allows|after this|now|continue|time for|next|runs? into|ran into|walk\w* into)\b', pre[-60:]) and not S.nodes
        for b0, tag in ((w.N1, 'played'), (w.N0, 'best'), (w.NB, 'best')):
            if b0 and not direct:
                for i, n in enumerate(w.plies(b0.board, 8)): out.append((4 + i * .1, n))
        return out

    def null_nodes(self):
        w, S = self.w, self.S; out = []
        for n in ([S.nodes[-1]] if S.nodes else []) + [self.base()] if S.frame else ([S.nodes[-1]] if S.nodes else []) + ([w.N1] if w.N1 else []) + [w.N0] + self.hist[-1:]:
            if not n.board.is_check():
                x = n.board.copy(stack=False); x.turn = not x.turn; x.ep_square = None
                out.append((5, Node(x, label='threat ' + n.label, kind='threat')))
        return out

    def bind_moves(self):
        S = self.S; s = S.s; w = self.w
        for m in re.finditer(r'<M(\d+)>', s):
            e = S.t.ents[int(m.group(1))]; self.e = e
            self.pre, self.post = s[:m.start()], s[m.end():]
            if e.neg: self.neg_move(e, m); continue
            if e.group == 'piece' and e.fro is None and e.to is None: continue
            hinted = False
            if e.side is None: self.weakhint = False; e['side'] = self.hint_side(e, m); hinted = self.weakhint and e.side is not None
            threat = bool(re.search(r'\bthreat\w*\b[^<]*$', self.pre)) or bool(re.search(r'\bthreat\w*\b[^<]*<(?:M\d+)>[^<]{0,12}$', self.pre))
            cands = self.context_nodes()
            nn = self.null_nodes()
            cands += [(0.5 if threat else p, n) for p, n in nn]
            best = None
            for p, n in cands:
                ms = self.find(e, n.board)
                if not ms: continue
                pl = w.N1.mv if w.N1 else None
                if n.board.fen() == w.b0.fen():
                    if pl in ms and not (self.BETTER.search(self.pre[-60:]) and e.from_san is None): p = min(p, 0.6)
                    if (w.coach_best in ms or w.best in ms): p = min(p, 0.55)
                    ms.sort(key=lambda k: (k != pl or bool(self.BETTER.search(self.pre[-40:])), k != w.coach_best, k != w.best))
                elif len(ms) > 1 and n.board.fen():
                    tops = [pv[0] for pv in w.near(n.board, 200) if pv] if n.board.is_valid() else []
                    ms.sort(key=lambda k: tops.index(k.uci()) if k.uci() in tops else 99)
                    # of several matching captures prefer the profitable one
                    if e.cap and ms[0].uci() not in tops: ms.sort(key=lambda k: -see(n.board, k))
                if best is None or p < best[0]: best = (p, n, ms[0], len(ms))
            if best is None and hinted:
                e['side'] = None
                for p, n in cands:
                    ms = self.find(e, n.board)
                    if ms and (best is None or p < best[0]): best = (p, n, ms[0], len(ms))
            quote = f'<M{m.group(1)}>'
            if best is None and e.weak: self.add('move_legal', U, 'may be a square or a move; no such pawn move is legal', quote); S.mnodes[e.id] = None; continue
            if best is None:
                who = '' if e.side is None else ' for ' + ('White' if e.side else 'Black')
                self.add('move_legal', F, f'no such legal move{who} before the move, after it, or in the main lines' + self.whynot(e), quote)
                S.mnodes[e.id] = None; continue
            p, n, mv, k = best
            x = n.board.copy(); x.push(mv)
            node = Node(x, n.board, mv, f'after {n.board.san(mv)}', n.kind if n.kind == 'threat' else 'played' if w.N1 and x.fen() == w.N1.board.fen() else 'move')
            node.penalty = p; node.threat = threat; node.of = n
            S.nodes.append(node); S.mnodes[e.id] = node
            san = n.board.san(mv)
            self.add('move_legal', T, f'{san} is legal {n.label}', quote, move=mv.uci())
            if e.capt or e.capg: self.add('capture', T, f'{san} takes the {NAME[chess.PAWN if n.board.is_en_passant(mv) else n.board.piece_type_at(mv.to_square)]}', quote, uci=mv.uci(), prev=n.board.fen(), wish=bool(threat or n.kind == 'threat'))
            if e.chk: self.add('check', T if x.is_check() else U if n.kind == 'threat' or node.kind == 'threat' else F, f"{san} {'gives' if x.is_check() else 'does not give'} check", quote)
            if e.mate: self.add('mate', T if x.is_checkmate() else F, f"{san} is {'' if x.is_checkmate() else 'not '}checkmate", quote)

    def hint_side(self, e, m):
        """'Qf6 forks your queen': the side that plays Qf6 is the one that does not own the queen."""
        k = re.match(r"[^<.]{0,30}?(?:<IT>[^<.]{0,12}?)?\b(?:fork|attack|hit|pin|skewer|win|trap|take|taking|threaten|pick|grab|captur|chas|snar|net|catch|against)\w*\s(?!away)(?:[^<.]{0,25})<P(\d+)>", self.post)
        if k:
            o = self.S.t.ents[int(k.group(1))].owner
            if o is not None: self.weakhint = True; return not o
        k = re.match(r'\s*,?\s*(?:both )?<P(\d+)>[^.]*?\b(?:attacked|hit|hanging|lost|trapped|pinned|forked|in trouble|in danger|under)\b', self.post)
        if k and self.S.t.ents[int(k.group(1))].owner is not None and re.search(r'\bafter\s*$', self.pre): return not self.S.t.ents[int(k.group(1))].owner
        if re.search(r'\b(?:watch out for|look out for|beware of|punishment (?:is|was)|afraid of|worry about|careful with|reckon with|mind)\s*$', self.pre): return not self.w.you
        if re.search(r'\bbest (?:answer|reply|response)\b[^:.]{0,40}:\s*(?:the )?$', self.pre): return not self.w.you
        k = re.search(r'<(YOU|OPP)> ?[-:] *$', self.pre)
        if k: return self.w.you if k.group(1) == 'YOU' else not self.w.you
        k = re.search(r'<(YOU|OPP)>((?:\s+(?!' + STOP + r'|missed|misses|overlook\w*|forg\w+|fear|from)[a-z]+){0,7})\s*$', self.pre)
        if k and k.group(1) == 'OPP': return not self.w.you
        if k and re.search(r'\b(?:play\w*|had|could|can|should|go|gone|choos\w*|chose|threaten\w*|try|find|found)\b', k.group(2)): return self.w.you
        if re.match(r'\s*(?:is |was |becomes |also |now |even |a )*(?:possible|available|an? (?:option|possibility|strong \w+|threat|problem)|there)?\s*(?:for|from|by) <OPP>', self.post): return not self.w.you
        if re.search(r'<YOU>[^<]*in check (?:after|by|from)\s*$|<P\d+>[^<]*in check (?:after|by|from)\s*$', self.pre): return not self.w.you
        return None

    def whynot(self, e):
        w = self.w
        if e.fro is not None:
            for n in (w.N1, w.N0):
                if n: return f'; {n.label}: {show(n.board, e.fro)}' + (f', target {show(n.board, e.to)}' if e.to is not None else '')
        if e.to is not None:
            n = w.N1 or w.N0; return f'; {n.label}: target {show(n.board, e.to)}'
        return ''

    def neg_move(self, e, m):
        """'the pawn cannot take the knight': true when the move is illegal, or legal but losing material."""
        w = self.w
        q = f'<M{m.group(1)}>'
        for n in ([self.S.nodes[-1]] if self.S.nodes else []) + ([w.N1] if w.N1 else []) + [w.N0]:
            for b in (n.board, flip(n.board, not n.board.turn) if not n.board.is_check() else None):
                if b is None or (e.side is not None and b.turn != e.side): continue
                ms = self.find(e, b)
                if not ms: self.add('cannot_move', T, f'no legal move of that kind {n.label}', q); return
                if not b.is_valid(): continue
                c, top = w.moverank(b, ms[0])
                if winp(top) - winp(c) > 8: self.add('cannot_move', T, f'{b.san(ms[0])} is legal but bad ({fmt(c)} against {fmt(top)})', q); return
        self.add('cannot_move', F, 'the move is legal and playable', q)

    def named_squares(self):
        """'a fork on e1: the rook hits ...': add the position after the move to that square."""
        S = self.S; m = re.search(r'\b(?P<k>fork|double attack|check|skewer)\s+(?:on|from)\s+<S(?P<s>\d+)>', S.s)
        if not m: return
        q = S.t.ents[int(m.group('s'))].sq
        if any(n.mv.to_square == q for n in S.nodes): return
        k = re.search(r'<P(\d+)>', S.s[m.end():]) or re.search(r'<P(\d+)>[^<]{0,12}$', S.s[:m.start()])
        e = S.t.ents[int(k.group(1))] if k else None
        cs = [c for c in (not self.w.you, self.w.you)]
        if re.search(r'\b(?:miss\w*|<YOU> (?:can|could|have|had))\b', S.s): cs = cs[::-1]
        for c in cs:
            for n in ([self.w.N1] if self.w.N1 else []) + [self.w.N0] + self.hist[::-1]:
                if n.board.turn != c and n.board.is_check(): continue
                b = flip(n.board, c)
                for mv in b.legal_moves:
                    if mv.to_square != q or e and e.ptype and e.ptype != (mv.promotion or b.piece_type_at(mv.from_square)) or e and e.owner is not None and e.owner != c and m.group('k') != 'x' and e.art: continue
                    y = b.copy(stack=False); y.push(mv)
                    if m.group('k') in ('fork', 'double attack') and len(fork_targets(y, q)) < 2 or m.group('k') == 'check' and not y.is_check(): continue
                    nd = Node(y, b, mv, f'after {b.san(mv)}', 'move'); S.nodes.append(nd); return

    # ---------------------------------------------------------------- where a claim is read
    def nodes(self, start=0, fut=False, only_after=False):
        w, S = self.w, self.S; out = []
        if S.frame: return self.frame_nodes()
        for n in S.nodes[::-1]:
            out.append(n)
        if S.nodes: out += [Node(n.prev, label='before ' + n.label[6:]) for n in S.nodes[::-1] if not only_after]
        s = S.s
        if self.hist and (not S.nodes or fut): out += self.hist[::-1]
        elif self.hist: out += self.hist[-1:]
        if w.N1: out.append(w.N1)
        if not only_after or not w.N1: out.append(w.N0)
        if re.search(r'\b(would have|instead|better|best|should|could have|missed)\b', s) and w.NB: out.append(w.NB)
        if re.search(r'\b(will|then|next|soon|later|eventually|follow\w*|afterwards|line|in the end)\b', s) or fut:
            for n in (w.N1, w.NB):
                if n: out += w.plies(n.board, 6)
            if S.nodes: out += w.plies(S.nodes[-1].board, 4)
        seen, res = set(), []
        for n in out:
            k = n.board.fen()
            if k not in seen: seen.add(k); res.append(n)
        return res

    def ref(self, tok, start=None):
        """What a tag may stand for: list of ('P', entity) / ('N', node) / ('C', colour)."""
        w, S = self.w, self.S
        if tok is None: tok = '<IT>'
        if tok == '<YOU>': return [('C', w.you)]
        if tok == '<OPP>': return [('C', not w.you)]
        if tok == '<PLAYED>': return [('N', w.N1)] if w.N1 else []
        if tok == '<IT>':
            out = []
            pre = S.s[:start] if start is not None else S.s
            toks = re.findall(r'<([PM])(\d+)>|<(PLAYED)>', pre)
            ms = [x for x in toks if x[0] == 'M' or x[2]]; ps = [x for x in toks if x[0] == 'P']
            order = toks[::-1]
            for x in ([ms[-1]] if ms else []) + ([order[0]] if order and order[0][0] == 'P' else []) + ps[-2:]:
                if x[2]: out.append(('N', w.N1)) if w.N1 else None
                else: out += self.ref(f'<{x[0]}{x[1]}>')
            if not toks:
                if self.hist: out.append(('N', self.hist[-1]))
                out += [('P', e) for e in self.lastents if e.kind == 'P'][-2:]
            if w.N1 and not ms: out.append(('N', w.N1))
            return out
        k, i = tok[1], int(tok[2:-1]); e = S.t.ents[i]
        if k == 'M':
            n = S.mnodes.get(i); return [('N', n)] if n else []
        if k == 'S': return [('S', e.sq)]
        return [('P', e)]

    def loc(self, r, b, anyowner=True):
        k, v = r
        if k == 'S': return [v]
        if k == 'N':
            p = b.piece_at(v.mv.to_square)
            out = [v.mv.to_square] if p and p.color == v.mover else []
            if out and v.prev.is_castling(v.mv): out.append(v.mv.to_square + (-1 if chess.square_file(v.mv.to_square) == 6 else 1))
            return out
        if k == 'C': return [s for s, p in b.piece_map().items() if p.color == v]
        e = v; out = []
        # "your queen from d4": the square belongs to the other piece, so only its name counts
        pool = e.sqs if e.sqs and e.prep != 'from' else list(b.piece_map())
        for s in pool:
            p = b.piece_at(s)
            if not p or (e.ptype and p.piece_type != e.ptype) or (e.group and not self.ingroup(e.group, p.piece_type)) or (e.owner is not None and p.color != e.owner): continue
            if e.file is not None and chess.square_file(s) != e.file: continue
            if not e.sqs:
                if 'passed' in e.adj and not passed(b, s): continue
                lt = chess.BB_LIGHT_SQUARES >> s & 1
                if any(a.startswith('light-sq') for a in e.adj) and not lt or any(a.startswith('dark-sq') for a in e.adj) and lt: continue
            out.append(s)
        return out

    # ---------------------------------------------------------------- pieces on squares
    def do_pieces(self):
        S, w = self.S, self.w
        used = set()
        for e in S.t.ents:
            if e.kind == 'M':
                for x in re.findall(r'<P(\d+)>', e.text or ''): used.add(int(x))
        for e in S.t.ents:
            if e.kind != 'P': continue
            inm = e.id in used
            if e.sqs and not e.prep == 'from' and not (inm and any(x.kind == 'M' and f'<P{e.id}>' in (x.text or '') and S.mnodes.get(x.id) is None and not x.neg for x in S.t.ents)):
                for q in e.sqs:
                    v = None; ns = self.frame_nodes(True) if S.frame else self.nodes()
                    ex = [n for b in (w.N1, w.N0, w.NB) if b for n in w.plies(b.board, 8)]
                    neg = e.neg
                    for n in ns + ex:
                        p = n.board.piece_at(q)
                        if p and (not e.ptype or p.piece_type == e.ptype) and (not e.group or self.ingroup(e.group, p.piece_type)) and (e.owner is None or p.color == e.owner):
                            v = n; break
                    lab = f'<P{e.id}>'
                    if v and v.kind == 'line' and v not in ns and not re.search(r'\b(?:will|then|next|later|line|follow\w*|end|soon|eventually|would|after)\b', S.s): self.add('piece_on_square', U, f'only later in the line: {show(v.board, q)} {v.label}', lab)
                    elif v: self.add('piece_on_square', T, f'{show(v.board, q)} {v.label}', lab, neg=neg)
                    elif re.search(r'\b(?:then|next|will|soon|would|could|can|with)\b', S.s) and any(n.board.piece_at(q) and (not e.ptype or n.board.piece_type_at(q) == e.ptype) and (e.owner is None or n.board.color_at(q) == e.owner) for n in self.one_move([('P', Ent(kind='P', ptype=e.ptype, owner=e.owner, adj=[], sqs=[]))])):
                        self.add('piece_on_square', U, 'not there now, but it can get there in one move', lab)
                    else:
                        n = w.N1 or w.N0
                        self.add('piece_on_square', F, f'{n.label}: {show(n.board, q)}; before: {show(w.b0, q)}; not reached in the main lines', lab, neg=neg)
            if e.file is not None and e.neg and e.ptype == 1:
                rel = lambda b: file_state(b, e.file) == 'open' if e.owner is None else not any(chess.square_file(z) == e.file for z in b.pieces(1, e.owner))
                self.exist('file', rel, f'<P{e.id}>', None, what='file without those pawns', positional=True)
            elif e.file is not None and not e.sqs and not inm:
                ok = next((n for n in self.nodes() if self.loc(('P', e), n.board)), None)
                self.add('piece_on_square', T if ok else F, f"{'found ' + ok.label if ok else 'no such piece on that file'}", f'<P{e.id}>')
            self.adjectives(e, inm)

    def adjectives(self, e, inm):
        if e.neg: return
        tests = {'undefended': self.t_undef, 'unprotected': self.t_undef, 'unguarded': self.t_undef, 'loose': self.t_loose, 'unsupported': self.t_undef, 'hanging': self.t_hang, 'free': self.t_hang, 'pinned': self.t_pinned,
                 'trapped': self.t_trap, 'passed': lambda b, s: passed(b, s), 'isolated': isolated, 'undeveloped': on_home, 'defended': self.t_def, 'protected': self.t_def, 'attacked': self.t_att,
                 'doubled': lambda b, s: bool(doubled(b, b.piece_at(s).color, chess.square_file(s)))}
        for a in e.adj:
            if a not in tests: continue
            if a in ('passed', 'isolated', 'doubled') and e.art == 'a' and re.search(r'<P\d+>[^<]*$', self.S.s[:self.S.s.find(f'<P{e.id}>')]): continue   # "makes X a passed pawn" is about X
            typ = {'undefended': 'undefended', 'unprotected': 'undefended', 'unguarded': 'undefended', 'unsupported': 'undefended', 'loose': 'hanging', 'hanging': 'hanging', 'free': 'hanging', 'pinned': 'pin', 'trapped': 'trapped', 'defended': 'defend', 'protected': 'defend', 'attacked': 'attack',
                   'undeveloped': 'undeveloped'}.get(a, 'positional')
            if a == 'free' and not e.sqs: continue   # "a free pawn" is a material claim, checked there
            self.static(typ, lambda b, ss, _: any(tests[a](b, s) for s in ss), [('P', e)], None, f'<P{e.id}>', what=a)

    # static predicate over the candidate positions; each returns a bool or None (cannot tell)
    def static(self, typ, fn, A, B, quote, span=None, neg=False, what='', fut=False, only_after=False, nodes=None, **k):
        ns = nodes or self.nodes(fut=fut, only_after=only_after)
        seen = False; grey = None
        for n in ns:
            for a in A:
                la = self.loc(a, n.board)
                if not la: continue
                for bset in (B or [None]):
                    r = fn(n.board, la, bset)
                    if r is None: grey = grey or n; continue
                    seen = seen or n
                    if bool(r) != neg:
                        if typ == 'attack' and not neg: self.lastrel = (la, [chess.parse_square(z) for z in k.get('targets') or []])
                        return self.add(typ, T, f"{'not ' if neg else ''}{what}: holds {n.label}" + self.where(a, n.board, la), quote, span, node=n.label, **k)
        if grey: return self.add(typ, U, f'{what}: borderline {grey.label}', quote, span, **k)
        if not seen: return self.add(typ, F, f'{what}: no such piece in any position checked', quote, span, **k)
        return self.add(typ, F, f"{'' if neg else 'not '}{what} in any of: {', '.join(n.label for n in ns[:4])}", quote, span, **k)

    def where(self, a, b, la): return ' (' + ', '.join(show(b, s) for s in la[:2]) + ')' if a[0] != 'C' else ''

    def t_undef(self, b, s):
        d = defenders(b, s)
        if not d: return True
        # defended on paper only
        if not real_defenders(b, s): return True
        return False
    def t_hang(self, b, s):
        v, m = best_see(b, s)
        if v is None: return False
        if v > 0: return True
        return False
    def t_loose(self, b, s): return self.t_undef(b, s) or self.t_hang(b, s)
    def t_def(self, b, s): return bool(defenders(b, s))
    def t_att(self, b, s): return bool(b.attackers(not b.piece_at(s).color, s))
    def t_pinned(self, b, s): return any(x[1] == s and (pin_counts(b, *x) or b.piece_at(x[2]).piece_type == 6) for x in pins(b))
    def t_trap(self, b, s):
        sm = safe_moves(b, s)
        if not sm: return True
        p = b.piece_at(s)
        if p.piece_type == 6: return False
        # every retreat may still lose the piece by force; ask the engine about the least bad ones
        if len(sm) <= 3 and flip(b, p.color).is_valid():
            x = flip(b, p.color)
            for m in sm:
                y = x.copy(); y.push(m); g0, _ = self.w.swing(not p.color, x, y, 14)
                if g0 < V[p.piece_type] - 2: return False
            return True
        return False

    # ---------------------------------------------------------------- patterns
    def do_patterns(self):
        for rx, fn in PATTERNS:
            for m in rx.finditer(self.S.s): fn(self, m)
        self.fallbacks()
        # castling is said in many ways; catch what the patterns above did not
        s = self.S.s
        if re.search(r'\bcastl(?:e|ing)\b', s) and not any(c.sent == self.idx and c.type == 'castling' for c in self.claims):
            m = re.search(r'(?=.*\bcastl(?:e|ing)\b)(?=.*\b(?:no longer|cannot|not|never|los\w+|giv\w+ up|gave up|threw away|throw\w* away|gone|off|away|too late|no more|forfeit\w*|without|cost\w*|unable|impossible|over|end\w*|ruin\w*|spoil\w*|destroy\w*)\b).*', s)
            if m:
                class M2:
                    def group(_, k=0): return s if k == 0 else ('<OPP>' if re.search(r'<OPP>[^<]*castl|castl[^<]*<OPP>', s) else '<YOU>') if k == 'a' else None
                    def span(_): return (0, len(s))
                    def start(_, k=0): return 0
                    def end(_, k=0): return len(s)
                if not any(n.prev.is_castling(n.mv) for n in self.S.nodes): self.p_castle(M2())

    def fallbacks(self):
        """The words name a concept but no pattern above fitted: check the pieces named, whatever the word order."""
        S, w = self.S, self.w; s = S.s
        have = {c.type for c in self.claims if c.sent == self.idx}
        tags = [t for t in re.findall(r'<[PM]\d+>', s) if t[1] == 'M' or not S.t.ents[int(t[2:-1])].neg]
        ps = [t for t in tags if t[1] == 'P' and S.t.ents[int(t[2:-1])].sqs]; ms = [t for t in tags if t[1] == 'M' and S.mnodes.get(int(t[2:-1]))]
        span = (0, len(s)); quote = s.rstrip('.!? ')
        neg = bool(re.search(r'\b(?:not|no longer|never|nothing|nobody)\b', s))
        def mk(**k):
            class M2:
                def group(_, n=0): return quote if n == 0 else k.get(n)
                def span(_): return span
                def start(_, n=0): return 0 if n in (0, 'a', 'aux') else len(s)
                def end(_, n=0): return len(s)
            return M2()
        # undefended / defended
        if not have & {'undefended', 'hanging', 'defend', 'material'} and ps:
            if re.search(r"\b(?:no|not have (?:any|a|enough)|without|lost|loses|losing|lacks?|lacking|missing|zero|insufficient)\b[^<]*\b(?:defen[cs]e|defenders?|protection|protector|cover|support|guard|backup)\b|\b(?:nobody|nothing|no one|none|no piece)\b[^<]*\b(?:defen|protect|guard|cover|support)\w*", s) and not re.search(r'\b(?:pawn|king)\b', s):
                self.static('undefended', lambda b, ls, _: any(self.t_undef(b, x) for x in ls), self.ref(ps[0]), None, quote, span, False, what='undefended', cause=True, targets=self.tg_sq([self.ref(ps[0])]))
            elif re.search(r"\b(?:defen[cds]\w*|protect\w*|guard\w*|cover\w*|support\w*|back(?:s|ed) up)\b", s) and len(ps) + len(ms) >= 2:
                t2 = (ms[:1] + ps)[:3] if len(ps) < 2 else ps[:2]; mid = s[s.index(t2[0]):s.index(t2[1])]
                act = re.search(r'\b(?:defen[ds]\w*|protect\w*|guard\w*|cover\w*|support\w*|back\w*)\b', mid)
                one = act and not re.search(r'\b(?:by|from|on|has|have|had|gets?|thanks|with|because|needs?|defended|protected|guarded|covered|supported)\b', re.sub(r'\b(?:over|for)\b', '', mid))
                self.symmetric('defend', t2[::-1] if one else t2, quote, span, neg, True, second=bool(one))
        if not have & {'attack', 'fork', 'pin', 'skewer', 'discovered', 'threat', 'trapped'} and re.search(r"\b(?:attack\w*|pressure|sights?|aim\w*|eye|eyes|hits?|target\w*|line of fire|lined up|bears down|x-ray|look\w* (?:straight |directly |right )?(?:at|towards?)|points? at|pointing at)\b", s) and len(ps) + len(ms) >= 2 and ps:
            self.symmetric('attack', (ms[-1:] + ps[-1:]) if len(ps) < 2 else ps[:2], quote, span, neg, False)
        if 'pin' not in have and re.search(r'\bpin(?:s|ned|ning)?\b', s) and (ps or ms):
            use = [self.ref(t) for t in tags if t[1] == 'P' or t in ms]
            def rel(b): return any(all(any(set(z) & set(self.loc(al, b)) for al in u) for u in use) for z in pins(b))
            self.exist('pin', rel, quote, span, what='pin that involves the pieces named', neg=neg)
        if re.search(r'\bfork\w*|\bdouble attack', s) and 'fork' not in have:
            us = [self.ref(t) for t in tags if t[1] == 'P']; A = [('N', S.mnodes[int(t[2:-1])]) for t in ms[-1:]]
            def one(b, f): return all(any(z in b.attacks(f) and b.color_at(z) != b.color_at(f) for al in u for z in self.loc(al, b)) for u in us) if len(us) >= 2 else len(fork_targets(b, f)) >= 2
            self.exist('fork', lambda b: any(one(b, f) for f in ([q for al in A for q in self.loc(al, b)] if A else list(b.piece_map()))), quote, span, fut=not A, A=A or None, what='fork of the pieces named', neg=neg, targets=self.tg_sq(us))
        m = re.search(r'\b([a-h])[- ]file\b', s)
        if m and 'file' not in have and 'piece_on_square' not in have and re.search(r'\bopen\w*\b', s):
            half = bool(re.search(r'half|semi', s)); f = 'abcdefgh'.index(m.group(1))
            self.exist('file', lambda b: file_state(b, f) == ('half' if half else 'open'), quote, span, what=f'{m.group(1)}-file open', neg=neg, positional=True)
        fp = [t for t in re.findall(r'<P\d+>', s) if not S.t.ents[int(t[2:-1])].sqs and S.t.ents[int(t[2:-1])].ptype != 6 and not S.t.ents[int(t[2:-1])].neg]
        if fp and ms and not have & {'material', 'material_balance', 'attack', 'fork', 'trade', 'blocked', 'defend', 'pin'} and re.search(r"\b(?:free|on offer|for nothing|get away|got away|for the taking|escape|win|wins|won|winning|available|pocket|bonus|prize)\b", s + ' ' + ' '.join(S.t.ents[int(fp[0][2:-1])].adj)):
            k = fp[0]; n = S.mnodes[int(ms[-1][2:-1])]
            o = self.obj(k, 0); r_ = self.wins(n.mover, None, o[0], o[1], self.scen(n.mover, node=n), None) if o and o[0] != 'none' else None
            if r_: self.add('material', r_[0], f'{n.san} winning {o[4]}: {r_[1]}', quote, span, cause=True, gain=r_[2], world=r_[3], gainer='you' if n.mover == w.you else 'opp', need=o[0])
        if ps and ms and 'discovered' not in have and re.search(r'\bout of the way\b|\bopen\w*(?: up)? (?:an attack|a line|the line|a path)|\bline opens\b|\bpiece behind\b|\buncover\w* (?:a|the|<P\d+>)|\bunmask', s):
            self.p_disc(mk(t=ps[-1], v='discovered'))
        # king safety
        k = next((t for t in tags if t[1] == 'P' and S.t.ents[int(t[2:-1])].ptype == 6), None)
        if k and 'king_safety' not in have and re.search(r"\b(?:less|more|weak\w*|expos\w*|shelter|unsafe|safer|safety|draft\w*|airy|naked|bare|damag\w*|loosen\w*|shield|vulnerable|holes?|cover|protection|open(?:s|ed)?|danger\w*|easier to (?:attack|reach|get at))\b", s) and not have & {'check', 'mate', 'mate_in', 'attack', 'pin', 'fork'}:
            self.p_kingweak(mk(k=k))
        # threats
        if ms and 'threat' not in have and re.search(r'\bthreat\w*\b|<M\d+> (?:\w+ )?prepar\w* <M', s):
            e = int(ms[-1][2:-1]); n = S.mnodes[e]
            if len(ms) > 1 or n.kind == 'threat': self.p_threat_move(mk(m=ms[-1]))
        # still at home
        if ps and 'undeveloped' not in have and 'develops' not in have and re.search(r'\b(?:undeveloped|(?:starting|original|home|initial|first) squares?|at home|developed|back rank|not joined|asleep|sleeping|never moved|(?:did|has|have|had) (?:not|never) (?:yet )?moved?\b(?! (?:it|<))|never left|yet to)\b', s) and all(S.t.ents[int(t[2:-1])].ptype in (2, 3, 4, 5) for t in ps[:1]):
            self.static('undeveloped', lambda b, ls, _: any(on_home(b, q) for q in ls), self.ref(ps[0]), None, quote, span, bool(re.search(r'\bhas left\b|\bleft (?:its|the)', s)), what='on its starting square', positional=True, cause=True)
        # trapped
        if ps and 'trapped' not in have and re.search(r'\btrapp?|\b(?:no|nowhere|without|run out|runs out|out of|zero|any)\b[^<]*\b(?:squares?|escape|exit|retreat|room|way out|moves)\b', s) and not have & {'material', 'blocked', 'pin'}:
            self.static('trapped', lambda b, ls, _: any(self.t_trap(b, q) for q in ls), self.ref(ps[0]), None, quote, span, bool(re.search(r'\bnot trapped|not yet trapped', s)), what='trapped (every move loses it)', cause=True, targets=self.tg_sq([self.ref(ps[0])]))
        elif ps and 'trapped' not in have and re.search(r'\bcannot (?:go|move|get|run|retreat) (?:anywhere|to safety|away)', s) and not have & {'material', 'blocked', 'pin'}:
            self.static('trapped', lambda b, ls, _: any(self.t_trap(b, q) for q in ls), self.ref(ps[0]), None, quote, span, False, what='trapped (every move loses it)', cause=True, targets=self.tg_sq([self.ref(ps[0])]))
        # blocked
        if ps and 'blocked' not in have and re.search(r'\b(?:block\w*|obstruct\w*|in the way|shut\w*|lock\w* in|closed? in|boxed|entomb\w*|buried|hem\w*|traffic)\b', s):
            self.p_block(mk(x=ps[-1] if not ms or len(ps) > 1 else ps[0], a=ms[0] if ms else None))
        # passed pawns
        if ps and 'pawn_structure' not in have and 'positional' not in have and re.search(r'\bpassed\b|\bpasser\b', s):
            x = next((t for t in ps if S.t.ents[int(t[2:-1])].ptype == 1), None)
            if x: self.static('pawn_structure', lambda b, ls, _: any(passed(b, q) for q in ls), self.ref(x), None, quote, span, neg, what='passed', positional=True, cause=True)
        # verdict on a move
        m = re.search(r'\b(blunder|mistake|error|inaccuracy|slip|(?:good|great|excellent|best|strong|fine|perfect|brilliant|solid|accurate|correct|right|nice|bad|poor|weak|wrong|terrible) (?:move|choice|idea|decision)|top move|top choice|first choice)\b', s)
        if m and not have & {'verdict', 'better_move'} and w.N1:
            on = [t for t in ms if S.mnodes[int(t[2:-1])].board.fen() == w.N1.board.fen()]
            if on or not ms and '<PLAYED>' in s: self.p_verdict(mk(v=m.group(1).replace('top', 'best').replace('first', 'best'), a=on[0] if on else '<PLAYED>'))
            elif ms and re.search(r'better|best|right|correct|top|first', m.group(1)): self.p_better(mk(m=ms[-1]))
        m = re.search(r'\b(?:choice|move|option|idea|plan|solution|answer|continuation|remedy)\b(?:\s+(?:[a-z]+|<YOU>)){0,6}\s+(?:was|is|would have been|would be)\s+(?:simply |just |to play )?(<M\d+>)', s)
        if m and 'better_move' not in have and 'verdict' not in have and not re.search(r'\byour (?:last )?move|<PLAYED>|\b(?:losing|mistake|wrong|problem|bad|threat|<OPP>)\b', s): self.p_better(mk(m=m.group(1)))
        m = re.search(r'(<M\d+>)(?: here)? (?:was|is|would have been) (?:simply |really |clearly )?(?:<IT>|(?:the|a|your) (?:(?:only|key|natural|critical|winning|saving|ideal|good|better) )?(?:move|choice|option|way|idea|one|try|plan))(?: here)? (?:to|for|you)\b', s)
        if m and not have & {'better_move', 'verdict', 'threat'} and not re.search(r'\b(?:<OPP>|fear|watch|avoid|worry)', s): self.p_better(mk(m=m.group(1)))
        # evaluation
        if not have & {'eval', 'eval_number'} and not have & {'material', 'material_balance', 'better_move'}:
            m = re.search(r'\b(winning|losing|lost|equal|level|balanced|better|worse)\b(?! (?:<|move|than|was|way|time))', s)
            if m and re.search(r'<YOU>|<OPP>|position|game|<PLAYED>', s) and not ps:
                self.p_eval(mk(v=m.group(1), a='<OPP>' if '<OPP>' in s and '<YOU>' not in s else '<YOU>'))

    def symmetric(self, typ, toks, quote, span, neg, same, second=False):
        """Two pieces are named with 'attack' or 'defend' in an unknown order: true if either does it to the other."""
        A, B = self.ref(toks[0]), self.ref(toks[1])
        def rel(b):
            la = [q for a in A for q in self.loc(a, b)]; lb = [q for a in B for q in self.loc(a, b)]
            return any((y in b.attacks(x) and not second or x in b.attacks(y)) and (b.color_at(x) == b.color_at(y)) == same for x in la for y in lb if x != y and b.piece_at(x) and b.piece_at(y))
        self.exist(typ, rel, quote, span, what=('defence' if same else 'attack') + ' between the two pieces named', neg=neg, cause=not same, targets=self.tg_sq([B]))

    def sq_targets(self, t, start):
        toks = re.findall(r'<(?:[PSM]\d+|YOU|OPP|IT)>', t)
        out = []
        for x in toks:
            if x in ('<YOU>', '<OPP>'):
                c = self.w.you if x == '<YOU>' else not self.w.you
                out.append([('P', Ent(kind='P', ptype=6, owner=c, adj=[], sqs=[]))])
            else: out.append(self.ref(x, start))
        return out

    # attacks / defends / controls
    def p_attack(self, m, defend=False):
        s = m.group(0); aux = s[:m.start('v') - m.start()]
        neg = bool(NEG.search(aux)); fut = bool(FUT.search(aux))
        A = self.ref(g(m, 'a'), m.start())
        if g(m, 'a') is None and not A: A = [('C', self.w.you), ('C', not self.w.you)]
        if re.search(r'\bwould\b', self.S.s[max(0, m.start() - 12):m.end()]) and re.match(r'[^<]*\b(?:if|once|when) (?:<IT>|<P\d+>|<YOU>) (?:moved?s?|stepped|left|leaves|were|was|goes|went)', self.S.s[m.end():]): self.cover.append(m.span()); return
        if defend and g(m, 'a') in (None, '<YOU>') and re.search(r'\b(?:forg\w+|fail\w*|need\w*|have|had|must|should|want\w*|wanted|try|tried|how|way|time|chance|able|can|could) (?:to )?(?:\w+ )?$', self.S.s[:m.start('v')]): self.cover.append(m.span()); return
        k = re.search(r'(<P\d+>) move\b[^<]*$', self.S.s[:m.start('v')]) if g(m, 'a') is None else None
        if k: A = self.ref(k.group(1)); fut = True
        Ts = self.sq_targets(m.group('t'), m.start('t'))
        if not A or not all(Ts): return
        if len(Ts) > 1 and re.search(r'\bskewer', self.S.s): Ts = Ts[:1]
        if len(Ts) > 1 or re.search(r'\b(?:then|next|will)\b', self.S.s[:m.end()]): fut = fut or bool(re.search(r'\b(?:then|next|will|soon)\b', self.S.s[:m.end()]))
        if g(m, 'a') is None and re.search(r'\b(?:nothing|nobody|no one|no piece|none of your pieces|not|no longer|stops?|stopped)\b[^<]*$', self.S.s[:m.start('v')]): return
        either = False
        if '<IT>' in m.group('t') and len(Ts) == 1:
            # "has your rook in its sights and attacks it": the object is the last piece named, the subject an earlier one
            ps = [x for x in re.findall(r'<P\d+>', self.S.s[:m.start('v')]) if x != g(m, 'a')]
            if ps:
                Ts = [self.ref(ps[-1])]
                if g(m, 'a') == '<IT>' and len(ps) > 1: A = self.ref(ps[-1]); Ts = [self.ref(ps[0])]
                elif g(m, 'a') in (None, '<IT>'):
                    B = [self.ref(x)[0] for x in ps[:-1]] + ([z for z in A if z[0] == 'N'] if len(ps) < 2 else [])
                    A = B or A
                elif ' and' in aux or ',' in aux: either = True
        typ = 'defend' if defend else 'attack'
        if re.search(r'\bfork|double attack|at the same time|at once|simultaneously', s + self.S.s[m.end():m.end() + 24]) and not defend and len(Ts) > 1: typ = 'fork'
        disc = re.search(r'\b(?:discover|uncover|reveal|unveil)', self.S.s)
        onlysq = all(t[0][0] == 'S' for t in Ts)
        def rel(b, la, _):
            ok = []
            for t in Ts:
                hit = None
                for alt in t:
                    for q in self.loc(alt, b):
                        for a in la:
                            if a == q or q not in b.attacks(a): continue
                            same = b.piece_at(q) and b.piece_at(q).color == b.piece_at(a).color
                            if alt[0] == 'S' and (not b.piece_at(q) or defend or not same): hit = q
                            elif defend == bool(same): hit = q
                if hit is None and disc and not defend: hit = next((q for alt in t for q in self.loc(alt, b) if b.piece_at(q) and any(b.color_at(a) != b.color_at(q) for a in la) and b.attackers(not b.color_at(q), q)), None)
                if hit is None: return False
                ok.append(hit)
            return True
        if either:
            one = rel; T0, A0 = Ts, A
            def rel(b, la, x):
                return one(b, la, x) or any(q in b.attacks(z) and (b.color_at(z) == b.color_at(q)) == defend for z in (y for t in T0 for al in t for y in self.loc(al, b)) for q in la if b.piece_at(q))
        ns = self.nodes(fut=fut)
        if fut and not neg: ns += self.one_move(A)
        if STOPS.search(aux): return self.lostdefence(m, A, Ts, rel)
        k = re.search(r'\bfrom <S(\d+)>,?\s*(?:there\s*)?$', self.S.s[:m.start()])
        if k:   # "from c3 it hits the pawn": put the piece there and look
            q = self.S.t.ents[int(k.group(1))].sq; hyp = []
            for n in ns:
                for a in A:
                    for z in ([q] if n.board.piece_at(q) else self.loc(a, n.board)):
                        x = n.board.copy(stack=False); pc = x.remove_piece_at(z); x.set_piece_at(q, pc); hyp.append((n, x))
            for a in A:
                if a[0] == 'P' and a[1].ptype:
                    for n in ns: x = n.board.copy(stack=False); x.set_piece_at(q, chess.Piece(a[1].ptype, self.w.you if a[1].owner is None else a[1].owner)); hyp.append((n, x))
            for n, x in hyp:
                if rel(x, [q], None): return self.add(typ, T, f'from {SN(q)} it would, {n.label}', s, m.span(), neg=neg, cause=not defend, targets=self.tg_sq(Ts))
            return self.add(typ, F, f'not from {SN(q)}', s, m.span(), neg=neg, cause=not defend)
        c = self.static(typ, rel, A, None, s, m.span(), neg, what='defends' if defend else 'attacks', nodes=ns, cause=not defend, targets=self.tg_sq(Ts))
        if c.verdict == F and not neg and (g(m, 'a') in (None, '<IT>') or '<IT>' in m.group('t')) and len(Ts) == 1:
            # the grammar left the subject open: if some pair of the pieces named does fit, the reading is at fault, not the text
            tk = [x for x in re.findall(r'<[PM]\d+>', self.S.s) if x[1] == 'M' and self.S.mnodes.get(int(x[2:-1])) or x[1] == 'P' and S_sq(self, x)]
            for i in range(len(tk)):
                for k2 in range(i + 1, len(tk)):
                    A1, B1 = self.ref(tk[i]), self.ref(tk[k2])
                    for n in ns[:6]:
                        la = [q for a in A1 for q in self.loc(a, n.board)]; lb = [q for a in B1 for q in self.loc(a, n.board)]
                        if any((y in n.board.attacks(x) or x in n.board.attacks(y)) and (n.board.color_at(x) == n.board.color_at(y)) == defend for x in la for y in lb if x != y and n.board.piece_at(x) and n.board.piece_at(y)):
                            c['verdict'] = T; c['proof'] = f'holds between two pieces named, {n.label}'; c['node'] = n.label; return

    def tg_sq(self, Ts):
        ns = ([self.w.N1] if self.w.N1 else []) + [self.w.N0] + self.S.nodes
        return list(dict.fromkeys(SN(q) for n in ns for t in Ts for a in t for q in (self.loc(a, n.board) if a[0] != 'C' else [])))[:12]

    def lostdefence(self, m, A, Ts, rel):
        """'no longer defends X': did before, does not now."""
        w = self.w
        pairs = [(n.prev, n) for n in self.S.nodes] + ([(w.b0, w.N1)] if w.N1 else []) + [(n.prev, n) for n in self.hist]
        for pb, n in pairs:
            for a in A:
                src = [n.mv.from_square] if a[0] == 'N' else self.loc(a, pb) or [n.mv.from_square]
                was = rel(pb, [s for s in src if pb.piece_at(s)], None); nw = self.loc(a, n.board)
                if a[0] == 'P' and a[1].sqs and not self.loc(a, pb): nw = nw or [n.mv.to_square]
                if was and not rel(n.board, nw, None): return self.add('defend', T, f'defended before, not {n.label}', m.group(0), m.span(), cause=True, node=n.label)
        self.add('defend', F, 'it did not do so before, or it still does', m.group(0), m.span(), cause=True)

    def one_move(self, A):
        """Positions one move of the attacking side further on, for 'can attack', 'can fork'."""
        w = self.w; out = []
        cs = {a[1] if a[0] == 'C' else a[1].owner if a[0] == 'P' else a[1].mover for a in A}
        for n in ([self.S.nodes[-1]] if self.S.nodes else []) + ([w.N1] if w.N1 else []) + [w.N0]:
            for c in (cs - {None} or {True, False}):
                if n.board.turn != c and n.board.is_check(): continue
                x = flip(n.board, c)
                for mv in x.legal_moves:
                    if any(a[0] == 'P' and a[1].ptype and x.piece_type_at(mv.from_square) != a[1].ptype for a in A) and not mv.promotion: continue
                    y = x.copy(stack=False); y.push(mv); out.append(Node(y, x, mv, f'after a possible {x.san(mv)}', 'possible'))
        return out

    def p_passive(self, m):
        """'X is attacked (by Y)', 'X is defended (only by Y)'"""
        s = m.group(0); neg = bool(NEG.search(m.group('aux') or '')); v = m.group('v')
        defend = bool(re.search('defen|protec|guard|cover|support', v))
        X = self.ref(m.group('x'), m.start()); by = g(m, 'by'); cnt = g(m, 'cnt'); only = g(m, 'only')
        if m.group('x') in ('<YOU>', '<OPP>'): X = [('P', Ent(kind='P', ptype=6, owner=X[0][1], adj=[], sqs=[]))] 
        Ys = self.sq_targets(by, m.start('by')) if by else None
        if Ys and not all(Ys): return
        k = None
        if cnt: k = {'once': 1, 'twice': 2, 'three times': 3}.get(cnt) or NUM.get(cnt.split()[0], None)
        def rel(b, lx, _):
            for x in lx:
                p = b.piece_at(x)
                if not p: continue
                at = set(b.attackers(p.color if defend else not p.color, x))
                if Ys:
                    if by in ('<YOU>', '<OPP>'):
                        ok = bool(at)
                    else: ok = all(any(q in at for alt in t for q in self.loc(alt, b)) for t in Ys)
                    if ok and only and defend: ok = len(at) == len(Ys)
                    if ok: return True
                elif k:
                    if len(at) == k: return True
                elif at: return True
            return False
        more = re.findall(r'<P\d+>', g(m, 'more') or '')
        if more and not neg:
            Xs = [self.ref(x) for x in more] + [X]
            one = rel
            def rel(b, lx, _): return all(any(one(b, [q], None) for al in z for q in self.loc(al, b)) for z in Xs)
        if defend and not Ys and not k and neg: typ = 'undefended'
        else: typ = 'defend' if defend else 'attack'
        ns = self.nodes(fut=bool(FUT.search(m.group('aux') or '')))
        self.static(typ, rel, X, None, s, m.span(), neg, what=f"{'defended' if defend else 'attacked'}{' ' + cnt if cnt else ''}{' by the named piece' if by else ''}", nodes=ns, cause=typ == 'undefended' or not defend, targets=self.tg_sq([X]))

    def p_undef(self, m):
        s = m.group(0); neg = bool(NEG.search((g(m, 'aux') or '')))
        v = m.group('v'); X = self.ref(m.group('x'), m.start())
        if not X or X[0][0] == 'C': return
        ps = re.findall(r'<P\d+>', self.S.s[:m.start('x')])
        if m.group('x') == '<IT>' and ps: X = self.ref(ps[-1])
        hang = bool(re.search(r'hang|en prise|free|taking|grabs', v))
        if re.search(r'hanging in the air', self.S.s) and re.search('hang', v): self.cover.append(m.span()); return
        fn = self.t_hang if hang else self.t_loose if 'loose' in v else self.t_undef
        w = self.w
        leaves = bool(re.search(r'\bleav|\bleft|\bnow\b', s))
        X = [x for x in X if x[0] != 'N'] or X
        nodes = self.nodes(only_after=leaves)
        r = lambda b, ls, _: any(fn(b, x) for x in ls)
        c = self.static('hanging' if hang else 'undefended', r, X, None, s, m.span(), neg, what='can be won by a capture' if hang else 'undefended', nodes=nodes, cause=True, targets=self.tg_sq([X]))

    # pins, skewers, forks
    def p_pin(self, m):
        s = m.group(0); neg = bool(NEG.search(s)); fut = bool(FUT.search(s[:s.find('pin') + 1]))
        X = self.ref(m.group('x'), m.start('x')); a = g(m, 'a'); z = g(m, 'z')
        if m.group('x') == '<IT>' and a:
            ps = [x for x in re.findall(r'<P\d+>', self.S.s[:m.start()]) if x != a]
            X = self.ref(ps[-1]) if ps else X
        elif m.group('x') == '<IT>' and re.findall(r'<P\d+>', self.S.s): X = [z for x in re.findall(r'<P\d+>', self.S.s) for z in self.ref(x)]
        if not X: return
        if X[0][0] == 'C': X = [('P', Ent(kind='P', group='piece', owner=X[0][1], adj=[], sqs=[]))]
        A = self.ref(a, m.start()) if a else None; Z = self.ref(z, m.start('z')) if z else None
        def rel(b, lx, _):
            for p, q, r in pins(b):
                if q not in lx: continue
                if A and not any(p in self.loc(al, b) for al in A): continue
                if Z:
                    if not any(r in self.loc(al, b) for al in Z): continue
                elif not pin_counts(b, p, q, r): continue
                return True
            return False
        ns = self.nodes(fut=fut) + (self.one_move(A or [('C', True), ('C', False)]) if fut else [])
        self.static('pin', rel, X, None, s, m.span(), neg, what='pinned' + (' as described' if a or z else ''), nodes=ns, cause=True, targets=self.tg_sq([X]))

    def p_skewer(self, m):
        s = m.group(0); fut = bool(FUT.search(s)); A = self.ref(g(m, 'a'), m.start()) if g(m, 'a') else None
        X = self.ref(m.group('x'), m.start('x')) if g(m, 'x') else None; Z = self.ref(m.group('z'), m.start('z')) if g(m, 'z') else None
        def rel(b, *_):
            for p, q, r in skewers(b) :
                if A and not any(p in self.loc(al, b) for al in A): continue
                pr = [q, r]
                if X and not any(set(pr) & set(self.loc(al, b)) for al in X): continue
                if Z and not any(set(pr) & set(self.loc(al, b)) for al in Z): continue
                return True
            return False
        self.exist('skewer', rel, s, m.span(), fut, A, 'skewer as described')

    def exist(self, typ, rel, s, span, fut=False, A=None, what='', neg=False, cause=True, nodes=None, **k):
        ns = nodes or (self.nodes(fut=fut) + (self.one_move(A or [('C', True), ('C', False)]) if fut else []))
        for n in ns:
            if rel(n.board): return self.add(typ, T, f'{what}: holds {n.label}', s, span, neg=neg, cause=cause, node=n.label, **k)
        return self.add(typ, F, f"no {what} in any of: {', '.join(n.label for n in ns[:4])}", s, span, neg=neg, cause=cause, **k)

    def p_fork(self, m):
        s = m.group(0); neg = bool(NEG.search(s)); head = s
        a = g(m, 'a'); t = g(m, 't'); pc = g(m, 'pc')
        fut = bool(FUT.search(s)) or bool(re.search(r'allow|let|chance|possib|miss|run|threat|walk|set up', self.S.s[:m.end()]))
        A = self.ref(a, m.start()) if a else None
        if A and A[0][0] == 'C' : side = A[0][1]
        else: side = None
        Ts = self.sq_targets(t, m.start('t')) if t else None
        if Ts and not all(Ts): return
        if pc:
            e = self.S.t.ents[int(pc[2:-1])]; A = [('P', Ent(kind='P', ptype=e.ptype, owner=e.owner, adj=[], sqs=e.sqs if e.prep != 'from' else []))]
        if not A and self.S.nodes: A = [('N', n) for n in self.S.nodes]
        def one(b, f):
            tg = fork_targets(b, f); atk = b.attacks(f); c = b.piece_at(f).color
            if Ts:
                hit = 0
                for q in Ts:
                    if any(z in atk and b.piece_at(z) and b.piece_at(z).color != c for al in q for z in self.loc(al, b)): hit += 1
                if len(Ts) == 1 and Ts[0][0][0] == 'P' and (Ts[0][0][1].plural): return sum(z in atk and b.piece_at(z).color != c for z in self.loc(Ts[0][0], b)) >= 2
                return hit == len(Ts) and (len(Ts) > 1 or len(tg) >= 2)
            return len(tg) >= 2
        def rel(b):
            fs = [q for al in A for q in self.loc(al, b)] if A else [q for q, p in b.piece_map().items()]
            return any(one(b, f) for f in fs)
        ns = self.nodes(fut=fut) + (self.one_move(A or [('C', True), ('C', False)]) if fut else [])
        if not Ts and fut and not a and not self.S.nodes:
            # a bare "fork" that could be any harmless double contact: ask that it appears in the lines or wins something
            good = []
            for n in ns:
                if n.mv is None: continue
                f = n.mv.to_square
                if n.board.piece_at(f) and len(fork_targets(n.board, f)) >= 2 and (n.kind != 'possible' or (best_see(n.board, f)[0] or 0) <= 0): good.append(n)
            ns2 = [n for n in good if not A or f in [q for al in A for q in self.loc(al, n.board)] or n.mv.to_square in [q for al in A for q in self.loc(al, n.board)]]
            if ns2: return self.add('fork', T, f'fork {ns2[0].label}', s, m.span(), neg=neg, cause=True, node=ns2[0].label)
            return self.add('fork', F, 'no fork of that kind is possible in the positions checked', s, m.span(), neg=neg, cause=True)
        self.exist('fork', rel, s, m.span(), nodes=ns, A=A, what='fork ' + ('of the named pieces' if Ts else 'of two targets'), neg=neg, targets=self.tg_sq(Ts) if Ts else None)

    def p_disc(self, m):
        s = m.group(0); t = g(m, 't'); chk = 'check' in m.group('v')
        fut = True
        Ts = self.sq_targets(t, m.start('t')) if t else None
        def rel(b0, mv, b1):
            c = b0.turn
            for a, p in b1.piece_map().items():
                if p.color != c or a == mv.to_square or p.piece_type not in (3, 4, 5): continue
                new = b1.attacks(a) & ~b0.attacks(a)
                for q in new:
                    r = b1.piece_at(q)
                    if not r or r.color == c: continue
                    if not (chess.SquareSet(chess.between(a, q)) & chess.BB_SQUARES[mv.from_square]) : continue
                    if chk and r.piece_type != 6: continue
                    if Ts and not chk and not all(any(q in self.loc(al, b1) for al in tt) for tt in Ts): continue
                    if not Ts and not chk and r.piece_type == 1: continue
                    return True
            return False
        ns = [n for n in self.nodes(fut=True) if n.mv] if not self.S.nodes else self.S.nodes[::-1]
        if not self.S.nodes: ns += self.one_move([('C', True), ('C', False)])
        for n in ns:
            if rel(n.prev, n.mv, n.board): return self.add('discovered', T, f'line opened {n.label}', s, m.span(), cause=True, node=n.label)
        self.add('discovered', F, 'no move here opens a line onto that target', s, m.span(), cause=True)

    def p_trap(self, m):
        s = m.group(0); neg = bool(re.search(r'\b(?:not|never)\b(?! (?:have |a single |any |even one ))', s)) and not re.search(r'has not (?:a|any|one)', s); X = self.ref(m.group('x'), m.start('x'))
        X = [x for x in X if x[0] != 'C']
        ps = re.findall(r'<P\d+>', self.S.s[:m.start('x')])
        if m.group('x') == '<IT>' and ps: X = self.ref(ps[-1])
        if not X: return
        def rel(b, ls, _): return any(self.t_trap(b, q) for q in ls)
        fut = bool(re.search(r'\b(?:can|could|will|get|gets|would|next)\b', s))
        self.static('trapped', rel, X, None, s, m.span(), neg, what='trapped (every move loses it)', nodes=self.nodes(fut=fut), cause=True, targets=self.tg_sq([X]))

    # check and mate
    def p_check(self, m):
        s = m.group(0); a = g(m, 'a'); neg = bool(NEG.search(s)); fut = bool(FUT.search(s))
        A = self.ref(a, m.start()) if a else None
        inchk = g(m, 'inchk')
        if inchk:
            A = self.ref(g(m, 'k'), m.start())
            c = A[0][1] if A and A[0][0] == 'C' else A[0][1].owner if A and A[0][0] == 'P' else None
            ns = self.nodes(fut=fut) + ([self.w.prev] if self.w.prev else [])
            pw = re.search(r'\bwith (<P\d+>)[^<]*$', self.S.s[:m.start()])
            if pw: ns += [x for x in self.one_move(self.ref(pw.group(1))) if x is not None]
            return self.exist('check', lambda b: b.is_check() and (c is None or b.turn == c), s, m.span(), what='check', neg=neg, nodes=ns, cause=False)
        if A and A[0][0] == 'N' or (not A and self.S.nodes):
            ns = [al[1] for al in A if al[0] == 'N'] if A else self.S.nodes[::-1]
            ok = next((n for n in ns if n.board.is_check()), None)
            return self.add('check', T if ok else F, f"{(ok or ns[0]).san} {'gives' if ok else 'does not give'} check", s, m.span(), neg=neg)
        c = A[0][1] if A and A[0][0] == 'C' else None
        def rel(b):
            if not b.is_check(): return False
            if c is not None: return b.turn != c
            if A: return any(q in b.checkers() for al in A for q in self.loc(al, b))
            return True
        self.exist('check', rel, s, m.span(), fut=True, A=A, what='check', neg=neg, cause=False)

    def p_mate(self, m):
        s = m.group(0); w = self.w; full = self.S.s
        full = re.sub(r"\bno (?:defen[cs]e|answer|way|remedy|escape|good defen[cs]e)\b|\bcannot (?:stop|avoid|prevent|escape|parry)\w*", 'forced', full).ljust(len(full)) if re.search(r'\bno (?:defen|answer|way|remedy|escape|good)|cannot (?:stop|avoid|prev|esc|parr)', full) and (g(m, 'a') is None) else full
        neg = not re.search(r'\bno (?:defen|answer|way|remedy|escape|good defen)|\bcannot (?:stop|avoid|prevent|escape|parry)', self.S.s) and bool(re.search(r"\b(?:not|no|cannot|without|avoids?|prevents?|stops?|stopping|avoiding|preventing)\b", full[max(0, m.start() - 25):m.start('v')])) or bool(re.search(r'\b(?:avoid|prevent|stop|parr)\w*', s))
        n = g(m, 'n'); n = NUM.get(n) or (int(n) if n and n.isdigit() else None)
        pre = full[:m.end()]
        a = g(m, 'a'); side = None
        for r in (self.ref(a, m.start()) if a else []):
            side = r[1] if r[0] == 'C' else r[1].mover if r[0] == 'N' else r[1].owner
            if side is not None: break
        if re.search(r'\b(?:allow\w*|run\w* into|walk\w* into|led to|lead\w* to|forces?)\b', s) and side is not None and a not in ('<OPP>',):
            side = not side if a in ('<YOU>', '<PLAYED>') or re.search(r'allow|into', s) else None
        passive = bool(re.search(r'\b(?:gets?|are|is|be|being|been|getting)\s+(?:check)?mated|mated\b', s)) or (bool(re.search(r'\bfac\w+', s)))
        if passive and side is not None: side = not side
        k = re.match(r'\s*(?:for|against) <(YOU|OPP)>', self.S.s[m.end():])
        if k: side = (w.you if k.group(1) == 'YOU' else not w.you) if 'for' in k.group(0) else (not w.you if k.group(1) == 'YOU' else w.you)
        elif a == '<IT>' and re.search(r'<IT> (?:is|was|will be) (?:now |already |a )?(?:forced )?mate', s): side = None
        threat = bool(re.search(r'threat', full[max(0, m.start() - 40):m.end()]))
        cands = []
        pool = [(nd, 'after') for nd in self.S.nodes[::-1]] + [(nd, '') for nd in (self.hist[-1:] if not self.S.nodes else [])]
        if w.N1: pool.append((w.N1, ''))
        pool.append((w.N0, ''))
        if w.NB: pool.append((w.NB, ''))
        if threat: neg = False
        best = None
        for nd, _ in pool:
            b = nd.board
            if b.is_checkmate():
                if side is None or side != b.turn: cands.append((nd, 0, not b.turn)); 
                continue
            views = [b]
            if threat or re.search(r'\b(?:cannot|no way|hard)\b|\bnext move\b', full): views.append(w.threat_board(b, not b.turn))
            for x in views:
                if x is None or not x.is_valid(): continue
                r = w.lines(x, 2)[0]
                if r['mate'] is not None and r['mate'] != 0:
                    c = x.turn if r['mate'] > 0 else not x.turn
                    if side is None or c == side: cands.append((nd, abs(r['mate']), c))
        self.cover.append(m.span())
        bare = re.search(r'\bis\s+(?:check)?mate\b|\bcheckmates?\b|\bmates\b|with (?:check)?mate', s) and not n and a and a.startswith('<M')
        if bare:
            nd = self.ref(a)[0][1] if self.ref(a) else None
            if nd: return self.add('mate', T if nd.board.is_checkmate() else F if not cands else U, f"{nd.san} is {'' if nd.board.is_checkmate() else 'not '}mate on the board", s, m.span(), neg=neg, cause=True)
        if n:
            hit = next((c for c in cands if n in (c[1], c[1] + (1 if c[0].mv is not None and c[0].mover == c[2] else 0))), None)
            if hit: return self.add('mate_in', T, f'mate in {n} for {"White" if hit[2] else "Black"} {hit[0].label}', s, m.span(), neg=neg, cause=True, node=hit[0].label)
            if cands and n >= 6 and any(abs(c[1] - n) <= 2 for c in cands): return self.add('mate_in', U, f'engine finds mate in {cands[0][1]}', s, m.span(), cause=True)
            if not cands and n >= 7: return self.add('mate_in', U, 'no mate found at depth 18', s, m.span(), cause=True)
            return self.add('mate_in', F, f"engine finds {'mate in ' + str(cands[0][1]) + ' ' + cands[0][0].label if cands else 'no forced mate'}", s, m.span(), neg=neg, cause=True)
        if cands: return self.add('mate', T, f'forced mate ({cands[0][1]}) for {"White" if cands[0][2] else "Black"} {cands[0][0].label}', s, m.span(), neg=neg, cause=not neg, node=cands[0][0].label)
        # a mate that one careless move away allows
        for nd, _ in pool:
            for c in ([side] if side is not None else [True, False]):
                x = self.w.threat_board(nd.board, c)
                if x is not None and x.is_valid():
                    r = w.lines(x, 2)[0]
                    if r['mate'] and r['mate'] > 0: return self.add('mate', T if threat else U, f'mate in {r["mate"]} is threatened {nd.label}', s, m.span(), neg=neg, cause=True, node=nd.label)
        self.add('mate', F, 'the engine finds no forced mate in the positions concerned', s, m.span(), neg=neg, cause=True)

    # ---------------------------------------------------------------- material
    def scen(self, side, span=None, node=None):
        """Positions in which `side` could win material: (reference, position, label, world)."""
        w = self.w; out = []; S = self.S
        if S.frame and not node and not S.nodes:
            n = self.base(); return [(w.b0, n.board, n.label, 'played' if S.frame == 'played' else 'best')] + ([(n.board, n.board, n.label, 'played')] if S.frame == 'played' else [])
        ns = [node] if node else S.nodes[::-1]
        for n in ns:
            if n.kind == 'threat': out.append((n.prev, n.board, n.label, 'threat')); continue
            out.append((n.prev, n.board, n.label, 'played' if n.kind == 'played' else 'move'))
            if n.prev.move_stack and w.N1 and n.prev.fen() == w.N1.board.fen(): out.append((w.b0, n.board, n.label, 'reply'))
            if n.mover == side: pass
            else: out.append((n.board, n.board, n.label, 'move'))
        if not node:
            if not S.nodes and self.hist:
                for n in self.hist[-1:]: out.append((n.prev, n.board, n.label, 'move')); out.append((w.b0, n.board, n.label, 'move'))
            if w.N1:
                out += [(w.b0, w.N1.board, w.N1.label, 'played'), (w.N1.board, w.N1.board, w.N1.label, 'played')]
            out.append((w.b0, w.b0, 'from the position before the move', 'best'))
            if w.NB: out.append((w.b0, w.NB.board, w.NB.label, 'best'))
        seen = set(); res = []
        for x in out:
            k = (x[0].fen(), x[1].fen())
            if k not in seen: seen.add(k); res.append(x)
        return res

    def wins(self, side, ent, need, types, scen, sqs=None, exact=False, depth=18):
        """Is there a line where `side` nets `need` pawns, taking one of `types`? -> (verdict, proof, gain, scenario)"""
        w = self.w; tolmin = {1: 1, 2: 1, 3: 2, 5: 4, 9: 5}.get(need, need - 1)
        best = None; grey = None; bigger = None
        def scan(ref, b, lab, wd, pvs, whatif=''):
            nonlocal best, grey, bigger
            for pv in pvs:
                nets, caps, mate = w.series(side, ref, b, pv)
                # the anchored move itself may already have captured
                first = []
                if ref.fen() != b.fen():
                    for sq, p in ref.piece_map().items():
                        if p.color != side and (b.piece_at(sq) is None or b.piece_at(sq).color == side) and len([1 for q in b.pieces(p.piece_type, p.color)]) < len(ref.pieces(p.piece_type, p.color)):
                            first.append((0, side, p.piece_type, sq, sq, None))
                doom = nets[-1] <= -50
                if doom: nets = nets[:-1]
                sus = w.sustained(nets)
                mine = first + [c for c in caps if c[1] == side]
                near_, far_ = (6, 10) if need <= 1 else (8, 12)
                for k in range(min(len(sus), far_ + 1)):
                    got = [c for c in mine if c[0] <= k]
                    ok = [c for c in got if (types in (None, 'any') or c[2] in types) and (not sqs or c[3] in sqs or c[4] in sqs)]
                    top = sus[k]
                    if best is None or top > best[0]: best = (top, f'{whatif}{lab}: {w.pvtext(b, pv, max(4, min(k + 1, 8)))} nets {top:+d}', wd)
                    if need == 1 and top >= 1 and not ok and types != 'any' and not sqs: grey = grey or (U, f'{whatif}{lab}: {w.pvtext(b, pv, 6)} wins something else', top, wd)
                    if ok or types == 'any':
                        # sum the claimed kind of loss only: a pawn claim is wrong when the first thing to go is a rook
                        if top >= tolmin and (types == 'any' or ok):
                            if need <= 3 and top >= need + 3 and not any(tolmin <= sus[j] < need + 3 for j in range(len(sus)) if any(c in ok for c in mine if c[0] <= j)):
                                grey = grey or (U, f'{whatif}{lab}: {w.pvtext(b, pv, 6)} nets {top:+d}, more than claimed', top, wd); continue
                            if k > near_:
                                grey = grey or (U, f'{whatif}{lab}: only far down the line, {w.pvtext(b, pv, k + 1)} nets {top:+d}', top, wd); continue
                            if doom: grey = grey or (U, f'{whatif}{lab}: the line ends with that side being mated', 0, wd); break
                            return (T, f'{whatif}{lab}: {w.pvtext(b, pv, max(3, min(k + 1, 8)))} nets {top:+d}', top, wd)
                        if need > 1 and top >= max(1, need - 3) and nets[k] >= tolmin - 1: grey = grey or (U, f'{whatif}{lab}: the capture happens but the net gain is only {top:+d}', top, wd)
                if mate and types and any((types == 'any' or c[2] in types) and (not sqs or c[3] in sqs or c[4] in sqs) for c in mine): return (T, f'{lab}: happens on the way to mate', need, wd)
            return None
        for ref, b, lab, wd in scen:
            r = scan(ref, b, lab, wd, w.near(b, 60 if b.turn == side else 50, 2, depth))
            if r: return r
        # what if they simply take it? (the engine may prefer something even better)
        for ref, b, lab, wd in scen:
            if b.turn != side or types == 'any': continue
            tried = 0
            for mv in sorted(b.legal_moves, key=lambda z: -see(b, z) if b.is_capture(z) else 99):
                if not b.is_capture(mv) or tried >= 3: break
                tp = 1 if b.is_en_passant(mv) else b.piece_type_at(mv.to_square)
                if types and tp not in types or sqs and mv.to_square not in sqs: continue
                if see(b, mv) < 0: continue
                tried += 1
                y = b.copy(); y.push(mv); r = scan(ref, y, f'{lab}, {b.san(mv)}', wd, w.near(y, 0, 1, 16), 'what if ')
                if r: return r
        if grey: return grey
        if bigger: return (F, bigger[1], bigger[0], None)
        return (F, f'best sustained result {best[1]}' if best else 'no line', best[0] if best else 0, None)

    def obj(self, t, start):
        """Reads the object of 'win/lose': (need, types, squares, owner, text) or None."""
        full = self.S.s
        x = re.match(r'(?:clean\s+|whole\s+|full\s+)?<P(\d+)>', t)
        if x:
            e = self.S.t.ents[int(x.group(1))]
            if e.neg or re.search(r'\b(?:nobody|no one|neither side)\b[^<]*$', self.S.s[:start]): return ('none',) * 5
            sqs = None
            if e.sqs and e.prep != 'from':
                sqs = set(e.sqs)
            if e.ptype == 6: return None
            types = {e.ptype} if e.ptype else {2, 3} if e.group == 'minor piece' else {4, 5} if e.group in ('major piece', 'heavy piece') else {2, 3, 4, 5}
            need = V[e.ptype] if e.ptype else 5 if e.group in ('major piece', 'heavy piece') else 3
            if e.count > 1 and not e.sqs or (e.count > 1 and e.plural): need *= e.count
            elif e.plural and e.ptype == 1: need = 2
            return (need, types, sqs, e.owner, e.text)
        if re.match(r'(?:the |an )?exchange\b', t): return (2, {4}, None, None, 'the exchange')
        if re.match(r'(?:a lot of |some |any |much |more |too much |significant |decisive |serious )?material\b', t): return (3 if re.match('a lot|too much|decisive|serious|signif', t) else 1, 'any', None, None, 'material')
        x = re.match(r'(?:about |around |roughly )?(\d+(?:\.\d+)?|' + '|'.join(NUM) + r') points?', t)
        if x: v = NUM.get(x.group(1)) or float(x.group(1)); return (int(round(v)), 'any', None, None, x.group(0))
        return None

    def p_material(self, m):
        s = m.group(0); w = self.w; v = m.group('v'); full = self.S.s
        lose = bool(re.search(r'\b(?:los|drop|giv(?:es?|ing)|gave|given|blunder|cost|sacrific|surrender|shed|hand|part|hang|hung|(?:the )?price|at the|(?:the )?loss)\w*', v)) or v.startswith('lost')
        a = g(m, 'a'); o = self.obj(m.group('o'), m.start('o'))
        if o is None: return
        need, types, sqs, owner, txt = o
        aux = s[:m.start('v') - m.start()]
        tail = full[m.end():]
        neg = bool(re.search(r"\b(?:not|cannot|never|without|no longer)\b", full[max(0, m.start() - 12):m.start('v')]))
        if need == 'none' and re.search(r'\b(?:nobody|no one|neither side)\b', full): return self.p_noloss(m)
        if need == 'none': need, types, owner, neg, sqs = 3, {2, 3, 4, 5}, None, not neg, None
        # who gains
        side = None; node = None
        for r in (self.ref(a, m.start()) if a else self.ref(None, m.start())):
            if r[0] == 'C': side = r[1]
            elif r[0] == 'N': side = r[1].mover; node = r[1]
            elif r[0] == 'P' and a: side = r[1].owner
            if side is not None: break
        if a is None:
            k = re.findall(r'<(YOU|OPP)>', full[:m.start()])
            if k and (node is None or not self.S.nodes): side = w.you if k[-1] == 'YOU' else not w.you; node = None
            if node is None and lose: side = side if k else w.you
        if side is None: side = w.you if lose else (not owner if owner is not None else None)
        if a == '<IT>' and not re.search(r'<M\d+>|<PLAYED>', full[:m.start('v')]):
            k = re.findall(r'<(YOU|OPP)>', full[:m.start('v')])
            if k: side = w.you if k[-1] == 'YOU' else not w.you; node = None
        cy = g(m, 'cost')
        if cy: side = w.you if cy == '<YOU>' else not w.you
        elif re.search(r'cost', v): side = node.mover if node else w.you
        gainer = (not side) if lose else side
        if g(m, 'to'):
            gainer = w.you if g(m, 'to') == '<YOU>' else not w.you; node = None; lose = False; a = None
            if o[4] and re.search('passed|open|strong|good|better', str(o[4])): return
        wm = re.match(r'\s+(?:for free |here |at once |immediately |back )*(?:with|by|by playing|after|via|thanks to|starting with)\s+<M(\d+)>', tail)
        if wm and self.S.mnodes.get(int(wm.group(1))): node = self.S.mnodes[int(wm.group(1))]; a = a or f'<M{wm.group(1)}>'
        if owner is not None and gainer == owner:
            if a in ('<IT>', None) or (lose and a and a[1] in 'MP') or (a and a.startswith('<M') and not lose): gainer = not owner   # "it loses your knight" / loose subject
            else:
                return self.add('material', F, f"the {txt} cannot be {'lost' if lose else 'won'} by the side named: it belongs to the other side", s, m.span(), cause=True)
        threat = bool(re.search(r'\bthreat\w*\b[^.<]*(?:<[^>]*>)?[^.<]*$', full[:m.start('v')]))
        # "a rook for a knight"
        fr = re.match(r'\s+(?:for|in return for|in exchange for)\s+(?:only |just )?(?:<P(\d+)>(?:\s+and\s+<P(\d+)>)?|(nothing|free))', tail)
        if fr and fr.group(1):
            back = 0
            for q in fr.group(1), fr.group(2):
                if q: e2 = self.S.t.ents[int(q)]; back += (V.get(e2.ptype, 3)) * max(1, e2.count)
            need2 = need - back
            if need2 <= 0: return self.add('material', U, 'exchange of roughly equal pieces', s, m.span(), cause=False, even=True)
            need = need2 if need2 > 1 else 1; types2 = types
            r = self.wins(gainer, None, need, types, self.scen(gainer), sqs)
        elif threat:
            r = self.threat_wins(gainer, need, types, sqs, node)
        else:
            sc = self.scen(gainer)
            # tie the claim to the move it hangs on, so that "Qxa1 wins a rook" is judged after Qxa1
            if node is not None and (a and a.startswith('<M') or self.S.nodes): sc = [x for x in self.scen(gainer, node=node)] 
            elif re.search(r'\b(?:would|could|should) have\b|\bmiss\w*\b|\binstead\b', full) and gainer == w.you and not self.S.nodes: sc = [x for x in sc if x[3] == 'best' or x[2].startswith('from')] or sc
            r = self.wins(gainer, None, need, types, sc, sqs)
            if r[0] == F and types == 'any' and node is not None and node.kind == 'threat' and node.mover == gainer and node.prev.is_capture(node.mv) and see(node.prev, node.mv) >= 1: r = (T, f'if nothing is done, {node.san} takes material', see(node.prev, node.mv), 'threat')
            if r[0] == T and gainer == w.you and w.N1 and r[3] == 'best' and not self.S.nodes and not self.hist and not re.search(r'\b(?:would|could|should|had|miss\w*|instead|chance|better|best|before|was|were|overlook\w*)\b', full): r = (U, 'true only of the position before the move: ' + r[1], r[2], r[3])
            if r[0] == F and re.search(r'\b(?:can|could|will|may|might|wants)\b', aux) and gainer == w.you and w.N1: 
                r2 = self.threat_wins(gainer, need, types, sqs, node); r = r2 if r2[0] == T else r
        self.add('material', r[0], f"{'you' if gainer == w.you else 'the opponent'} winning {txt}: {r[1]}", s, m.span(), neg=neg, cause=not neg, gain=r[2], world=r[3], gainer='you' if gainer == w.you else 'opp', need=need)
        if r[0] == T and neg: pass

    def threat_wins(self, side, need, types, sqs, node):
        w = self.w; sc = []
        for n in ([node] if node else []) + self.S.nodes[::-1] + self.hist[-1:] + ([w.N1] if w.N1 else []) + [w.N0]:
            x = w.threat_board(n.board, side)
            if x is None:
                pl = w.plies(n.board, 1); x = pl[0].board if pl else None
            if x is not None and x.is_valid(): sc.append((x, x, 'threat ' + n.label, 'threat'))
        res = self.wins(side, None, need, types, sc[:4], sqs) if sc else None
        if res and res[0] != T:
            for x, _, lab, _ in sc[:2]:
                for mv in x.legal_moves:
                    if x.is_capture(mv) and (types == 'any' or (x.piece_type_at(mv.to_square) or 1) in types) and (not sqs or mv.to_square in sqs) and see(x, mv) >= max(1, need - 1):
                        return (T, f'{lab}: {x.san(mv)} takes it at a profit', see(x, mv), 'threat')
        return res if res else (U, 'no quiet position to test the threat', 0, None)

    def p_owner_lost(self, m):
        if re.match(r'\s+to <P\d+>', self.S.s[m.end():]) and re.search(r'captur|tak|<M\d+>', self.S.s): self.cover.append(m.span()); return
        """'your knight falls / is lost', 'X can be taken for free / won'"""
        x = m.group('x'); s = m.group(0); neg = bool(NEG.search(g(m, 'aux') or ''))
        if re.search(r'\b(?:when|if|once|after) (?:<IT>|<P\d+>) (?:moves|steps|goes|leaves)', self.S.s): self.cover.append(m.span()); return
        R = self.ref(x, m.start())
        if not R or R[0][0] == 'C': return
        w = self.w
        for r in R:
            if r[0] == 'P' and not (r[1].ptype == 6):
                e = r[1]; owner = e.owner
                types = {e.ptype} if e.ptype else {2, 3, 4, 5}; need = V[e.ptype] if e.ptype else 3
                sqs = set(e.sqs) if e.sqs and e.prep != 'from' else None
                break
            if r[0] == 'N' and r[1] and r[1].mv:
                n = r[1]; p = n.board.piece_at(n.mv.to_square)
                if not p or p.piece_type == 6: return
                owner, types, need, sqs = p.color, {p.piece_type}, V[p.piece_type], {n.mv.to_square}; break
        else: return
        res = None
        for c in ([not owner] if owner is not None else [w.you, not w.you]):
            res = self.wins(c, None, need, types, self.scen(c), sqs)
            if res[0] == T: break
        if res[0] == U and re.search('for free|for nothing', s + self.S.s[m.end():m.end() + 14]): res = (F,) + tuple(res[1:])
        self.add('material', res[0], f'winning it: {res[1]}', s, m.span(), neg=neg, cause=True, gain=res[2], world=res[3], gainer='you' if c == w.you else 'opp', need=need)

    def p_free(self, m):
        """'<M> for free': the capture must net what it takes."""
        A = self.ref(m.group('a'))
        if not A or not self.w: return
        n = A[0][1]; b = n.prev
        if not b.is_capture(n.mv): return
        side = n.mover; val = cap_value(b, n.mv)
        r = self.wins(side, None, val, None, [(b, n.board, n.label, 'played' if n.kind == 'played' else 'move')])
        self.add('material', r[0], f'{n.san} for free: {r[1]}', m.group(0), m.span(), cause=True, gain=r[2], world=r[3], gainer='you' if side == self.w.you else 'opp', need=val)

    def p_balance(self, m):
        """'you are a rook up', 'down a piece'"""
        s = m.group(0); w = self.w; a = g(m, 'a')
        A = self.ref(a, m.start()) if a else [('C', w.you)]
        side = A[0][1] if A and A[0][0] == 'C' else w.you
        o = self.obj(m.group('o'), m.start())
        if o is None: return
        need = o[0]; up = bool(re.search(r'\bup\b|ahead|extra|more', s))
        c = side if up else not side; tol = 1 if need in (3, 5, 9) else 0
        got = []
        for n in self.nodes(fut=True):
            v = net(n.board, c); got.append(v)
            if abs(v - need) <= tol or (o[1] == 'any' and v >= 1): return self.add('material_balance', T, f'{v:+d} {n.label}', s, m.span())
        # where the line settles
        for n in ([self.S.nodes[-1]] if self.S.nodes else []) + ([w.N1] if w.N1 else []) + ([w.NB] if w.NB else []):
            for pv in w.near(n.board, 40):
                nets, _, _ = w.series(c, n.board, n.board, pv); base = net(n.board, c)
                if any(abs(base + z - need) <= tol for z in w.sustained(nets)): return self.add('material_balance', T, f'reached in the line {n.label}', s, m.span())
        for n in ([self.S.nodes[-1]] if self.S.nodes else []) + ([w.N1] if w.N1 else []):
            if w.swing(c, w.b0, n.board)[0] in (need, need + 1, need - 1 if need >= 3 else need): return self.add('material_balance', U, f'true of what this line wins, but the balance on the board is {got[0]:+d}', s, m.span())
        self.add('material_balance', F, f'balance for that side is {got[0]:+d} there', s, m.span())

    def p_noloss(self, m):
        w = self.w; s = m.group(0); self.cover.append(m.span())
        if not w.N1: return
        g1, _ = w.swing(not w.you, w.b0, w.N1.board)
        self.add('no_material_loss', T if g1 <= 0 else F, f'opponent nets {g1:+d} in the main line after the move', s, m.span())

    def p_trade(self, m):
        s = m.group(0); w = self.w; e = self.S.t.ents[int(m.group('t')[2:-1])]; self.cover.append(m.span())
        types = {e.ptype} if e.ptype else {2, 3, 4, 5}
        if NEG.search(s): return
        ms = [n for n in self.S.nodes] + [w.N1, w.N0, w.NB] + self.hist[-1:]
        for n in ms:
            if not n: continue
            for pv in w.near(n.board, 80):
                _, caps, _ = w.series(True, n.prev or n.board, n.board, pv)
                cs = {c[1] for c in caps if c[2] in types}
                if n.mv and n.prev.is_capture(n.mv) and (n.prev.piece_type_at(n.mv.to_square) or 1) in types: cs.add(n.mover)
                if len(cs) == 2 or (types == {2} or types == {3}) and len({c[1] for c in caps if c[2] in (2, 3)}) == 2: return self.add('trade', T, f'both sides lose one in {w.pvtext(n.board, pv, 6)}', s, m.span())
        # any available trade
        for n in ms:
            if not n: continue
            for b in (n.board, flip(n.board, not n.board.turn) if not n.board.is_check() else n.board):
                for mv in b.legal_moves:
                    if b.is_capture(mv) and (b.piece_type_at(mv.to_square) or 1) in types and b.piece_type_at(mv.from_square) in types | ({2, 3} if types & {2, 3} else set()):
                        y = b.copy(stack=False); y.push(mv)
                        if best_see(y, mv.to_square)[1]: return self.add('trade', T, f'{b.san(mv)} offers it', s, m.span())
        self.add('trade', F, 'no such trade in the lines or on the board', s, m.span())

    # ---------------------------------------------------------------- threats
    def p_threat_move(self, m):
        e = self.S.t.ents[int(m.group('m')[2:-1])]; n = self.S.mnodes.get(e.id); self.cover.append(m.span())
        if not n: return
        w = self.w; side = n.mover; s = m.group(0); neg = bool(re.search(r'\b(?:no|not|without)\b', s))
        if n.board.is_checkmate(): return self.add('threat', T, f'{n.san} would be mate', s, m.span(), neg=neg, cause=True, move=n.mv.uci())
        gain = self.wins(side, None, 1, 'any', [(n.prev, n.board, n.label, 'threat')])
        now = n.prev
        r = w.lines(n.board, 1, 16)[0]; val = -r['cp']
        base = w.cp(w.N1.board, side) if w.N1 else w.cp(w.b0, side)
        if gain[0] != T and (see(n.prev, n.mv) >= 2 or val - base >= 300 and see(n.prev, n.mv) >= 0): self.add('threat', T, f'if nothing is done, {n.san} takes material ({fmt(base)} to {fmt(val)})', s, m.span(), neg=neg, cause=True, world='threat', move=n.mv.uci())
        elif gain[0] == T: self.add('threat', T, f'if nothing is done: {gain[1]}', s, m.span(), neg=neg, cause=True, gain=gain[2], world='threat', gainer='you' if side == w.you else 'opp', move=n.mv.uci())
        elif val - base >= 90 and val >= w.lines(n.prev, 2)[0]['cp'] - 80: self.add('threat', T, f'if nothing is done, {n.san} gains ({fmt(base)} to {fmt(val)})', s, m.span(), neg=neg, cause=True, world='threat', move=n.mv.uci())
        elif 30 <= val - base < 90 and val >= w.lines(n.prev, 2)[0]['cp'] - 80: self.add('threat', U, f'{n.san} would gain little ({fmt(base)} to {fmt(val)})', s, m.span(), cause=True)
        else: self.add('threat', F, f'{n.san} would gain nothing ({fmt(base)} to {fmt(val)})', s, m.span(), neg=neg, cause=True)

    def p_threat_obj(self, m):
        """'threatens your queen' = attacks it, or wins it next"""
        X = [r for r in self.ref(m.group('t'), m.start('t')) if r[0] == 'P']
        if not X or X[0][1].neg: return
        s = m.group(0); e = X[0][1]; A = self.ref(g(m, 'a'), m.start())
        neg = bool(re.search(r'\b(?:no longer|not)\b', s))
        if e.ptype != 6 and e.owner is not None or e.sqs:
            def rel(b, la, _): return any(q in b.attacks(a) and b.piece_at(q).color != b.piece_at(a).color for a in la for q in self.loc(X[0], b))
            for n in self.nodes():
                for a in A:
                    if rel(n.board, self.loc(a, n.board), None): return self.add('threat', T if any((best_see(n.board, q)[0] or 9 * (n.board.piece_type_at(q) == 6)) > 0 for q in self.loc(X[0], n.board)) else U, f'attacks it {n.label}', s, m.span(), neg=neg, cause=True, targets=self.tg_sq([X]))
        self.add('threat', F, 'the piece named does not attack it', s, m.span(), neg=neg, cause=True)

    # ---------------------------------------------------------------- better move, evaluation, verdict
    def p_better(self, m):
        w = self.w; mt = m.group('m'); s = m.group(0); full = self.S.s; self.cover.append(m.span())
        pre = full[:m.start('m')]
        if re.search(r'(?:instead of|rather than|better than|stronger than|than)\s*(?:playing\s+)?$', pre): return
        n = self.S.mnodes.get(int(mt[2:-1]))
        if not n: return
        w0 = w.b0
        if n.prev.fen() != w0.fen():
            if n.kind == 'threat' or n.prev.turn != w.you or not re.search(r'instead|should have|better was|best (?:move )?was', s): 
                # best reply at another point of the line
                if not n.prev.is_valid(): return
                c, b = w.moverank(n.prev, n.mv); d = winp(b) - winp(c)
                if re.search(r'\bbest\b|only move', s): self.add('better_move', T if d <= 4 else F if d > 8 else U, f'{n.san}: {fmt(c)}, best {fmt(b)}', s, m.span())
                return
        c, b = w.moverank(w0, n.mv) if n.prev.fen() == w0.fen() else (None, None)
        if c is None: return self.add('better_move', F, f'{n.san} is not possible in the position before the move', s, m.span())
        d = winp(b) - winp(c)
        neg = bool(re.search(r'\bnot\b', s))
        only = re.search(r'\bonly (?:good )?move|\bonly way', s)
        if only:
            r = w.lines(w0, 2); second = r[1]['cp'] if len(r) > 1 else -MATE
            ok = d <= 3 and winp(b) - winp(second) >= 6
            return self.add('better_move', T if ok else U if d <= 3 else F, f'{n.san} {fmt(c)}, second best {fmt(second)}', s, m.span())
        if re.search(r'\bbest\b|strongest|engine|correct|\bthe right', s):
            return self.add('better_move', T if d <= 4 or n.mv == w.best else F if d > 8 else U, f'{n.san}: {fmt(c)}, best move {w0.san(w.best)}: {fmt(b)}', s, m.span(), neg=neg)
        p = w.cp1() if w.N1 else None
        if w.N1 and n.mv == w.N1.mv: return self.add('better_move', F if d > 4 else T, f'{n.san} is the move played ({fmt(c)}, best {fmt(b)})', s, m.span(), neg=neg)
        gainw = winp(c) - winp(p) if p is not None else 99
        ok = T if gainw >= 2 and d <= 12 or d <= 2 and c > p else F if gainw < 1 or d > 18 else U
        self.add('better_move', ok, f'{n.san}: {fmt(c)}; played: {fmt(p)}; best {w0.san(w.best)}: {fmt(b)}', s, m.span(), neg=neg)

    LEVEL = [('winning', 230, 130), ('better', 45, 10), ('equal', None, None)]
    def grade(self, word, cp):
        """Does `cp` (from the named side's view) fit the word?"""
        if word == 'winning': return T if cp >= 200 else F if cp < 110 else U
        if word == 'losing': return T if cp <= -200 else F if cp > -110 else U
        if word == 'better': return T if cp >= 40 else F if cp < 10 else U
        if word == 'worse': return T if cp <= -40 else F if cp > -10 else U
        if word == 'equal': return T if abs(cp) <= 75 else F if abs(cp) > 130 else U

    def evalword(self, t):
        if re.search(r'\bwinning|\bwon\b|decisive|crushing', t): return 'winning'
        if re.search(r'\blosing|\blost\b|hopeless', t): return 'losing'
        if re.search(r'\bbetter\b|advantage|\bedge\b|on top|\bahead\b', t): return 'better'
        if re.search(r'\bworse\b|disadvantage|\bbehind\b|in trouble', t): return 'worse'
        if re.search(r'equal|level|balanced|\beven\b|draw', t): return 'equal'

    def p_eval(self, m):
        w = self.w; s = m.group(0); word = self.evalword(m.group('v')); full = self.S.s
        if g(m, 'a') == '<IT>' and m.group('v') == 'better' and self.S.nodes:
            i = [int(x) for x in re.findall(r'<M(\d+)>', full[:m.start('v')])]
            if i and not any(c.sent == self.idx and c.type == 'better_move' for c in self.claims):
                class M3:
                    def group(_, k=0): return s if k == 0 else f'<M{i[-1]}>' if k == 'm' else None
                    def span(_): return m.span()
                    def start(_, k=0): return m.start()
                    def end(_, k=0): return m.end()
                return self.p_better(M3())
            if i: return
        if not word: return
        a = g(m, 'a'); A = self.ref(a, m.start()) if a in ('<YOU>', '<OPP>') else None
        side = A[0][1] if A else w.you
        neg = bool(re.search(r'\bnot\b|\bno longer\b', s)); ns = []
        past = bool(re.search(r'\b(?:were|was|had|before)\b', full[max(0, m.start() - 14):m.end()]))
        if self.S.frame and not self.S.nodes: ns = [(self.base().label, self.base().board)]
        if self.S.nodes and not re.search(r'\bbefore\b', full): ns += [(n.label, n.board) for n in self.S.nodes[::-1] if n.board.is_valid()]
        now = bool(re.search(r'\bnow\b|\bafter\b|\bno longer\b|\bleaves\b', full))
        if ns and self.S.frame: pass
        elif w.N1 and not (past and re.search(r'\bbefore\b', full)): ns.append((w.N1.label, w.N1.board))
        if (not now or past or not w.N1) and not (ns and self.S.frame): ns.append(('before the move', w.b0))
        res = []
        for lab, b in ns:
            v = self.grade(word, w.cp(b, side)); 
            if neg and v != U: v = T if v == F else F
            res.append((v, f'{lab} {fmt(w.cp(b, side))} for that side'))
            if v == T: return self.add('eval', T, f'{word}: {res[-1][1]}', s, m.span())
        v = U if any(r[0] == U for r in res) else F
        self.add('eval', v, f'{word}: ' + '; '.join(r[1] for r in res[:3]), s, m.span())

    def p_score(self, m):
        w = self.w; self.cover.append(m.span()); x = float(m.group('x').replace('+', '').replace('−', '-'))
        ok = []
        for n in ([w.N1] if w.N1 else []) + [w.N0] + self.S.nodes + ([w.NB] if w.NB else []):
            if not n.board.is_valid(): continue
            c = w.cp(n.board, True) / 100
            ok.append(c)
            if min(abs(c - x), abs(-c - x)) <= max(0.7, abs(x) * .35) or abs(c) > 15 and abs(x) > 8: return self.add('eval_number', T, f'{c:+.1f} {n.label}', m.group(0), m.span())
        self.add('eval_number', F, f"engine says {', '.join(f'{c:+.1f}' for c in ok[:3])}", m.group(0), m.span())

    def p_costeval(self, m):
        w = self.w; self.cover.append(m.span())
        if not w.N1: return
        x = m.group('x'); x = NUM.get(x) or float(x); L = min(w.cp0(), 1500) - max(w.cp1(), -1500); L /= 100
        self.add('eval_number', T if abs(L - x) <= max(1.0, .4 * max(x, L)) else F, f'the move costs {L:.1f} pawns', m.group(0), m.span())

    def wloss(self): return winp(self.w.cp0()) - winp(self.w.cp1())

    def p_verdict(self, m):
        w = self.w; v = m.group('v'); s = m.group(0); a = g(m, 'a')
        if not w.N1 or re.match(r'\s+(?:for|against|at) (?:the|<|a)', self.S.s[m.end():]): self.cover.append(m.span()); return
        neg = bool(re.search(r'\bnot\b', s))
        d, name = self.wloss(), w.N1.san
        if a and a.startswith('<M'):
            n = self.S.mnodes.get(int(a[2:-1]))
            if not n: return
            if n.board.fen() != w.N1.board.fen():
                if not n.prev.is_valid(): return
                c, b = w.moverank(n.prev, n.mv); d = winp(b) - winp(c); name = n.san
        elif a and re.match(r'<P\d', a): return
        elif a == '<IT>' and (self.S.nodes or self.asked) and (self.S.nodes or self.asked)[-1].prev.is_valid():
            n = (self.S.nodes or self.asked)[-1]
            if n.board.fen() != w.N1.board.fen(): c, b = w.moverank(n.prev, n.mv); d = winp(b) - winp(c); name = n.san
        same = w.cls and name == w.N1.san and v.startswith(w.cls)
        if re.search('blunder', v): r = T if d >= 14 or same and d >= 4 else F if d < 7 else U
        elif re.search('mistake|error|bad|wrong|poor|weak|miss', v): r = T if d >= 5 or same and d >= 3 else F if d < 2 else U
        elif re.search('inaccura|imprecis|slip', v): r = T if 2 <= d <= 22 or same else F
        else: r = T if d < 4 else F if d > 8 else U
        self.add('verdict', r, f'{name} drops the winning chances by {d:.0f} points', s, m.span(), neg=neg)

    # ---------------------------------------------------------------- positional
    def pairs(self):
        w = self.w; out = [(n.prev, n.board, n.mv, n.label) for n in self.S.nodes[::-1] if n.mv]
        if w.N1: out.append((w.b0, w.N1.board, w.N1.mv, w.N1.label))
        out += [(n.prev, n.board, n.mv, n.label) for n in self.hist[-1:]]
        return out

    def king_of(self, m):
        w = self.w; x = g(m, 'k')
        if x and x.startswith('<P'):
            e = self.S.t.ents[int(x[2:-1])]
            if e.ptype != 6: return None
            return e.owner if e.owner is not None else w.you
        return {'<YOU>': w.you, '<OPP>': not w.you}.get(x, None)

    def p_kingweak(self, m):
        if re.search(r'\bpin\w*\b', self.S.s) and re.search(r'\bwould\b', self.S.s): self.cover.append(m.span()); return
        w = self.w; c = self.king_of(m); s = m.group(0); self.cover.append(m.span())
        if c is None: c = w.you
        neg = bool(re.search(r'\bnot\b', s))
        for p, b, mv, lab in self.pairs():
            a0, a1 = king_safety(p, c), king_safety(b, c); why = []
            if a1[0] < a0[0] or a1[1] < a0[1]: why.append('fewer pawns in front of the king')
            if a1[3] > a0[3]: why.append('more open files next to the king')
            if a1[2] > a0[2]: why.append('more attacked squares around the king')
            if a1[4] < a0[4] and p.turn == c: why.append('fewer own pieces guard the king')
            if p.has_castling_rights(c) and not b.has_castling_rights(c) and not p.is_castling(mv): why.append('castling right lost')
            pc = p.piece_at(mv.from_square)
            if pc.piece_type == 1 and pc.color == c and abs(chess.square_file(mv.from_square) - chess.square_file(b.king(c))) <= 2 and chess.square_rank(b.king(c)) in ((0, 1) if c else (6, 7)): why.append('a pawn near the king has moved')
            if why: return self.add('king_safety', T, f"{lab}: {', '.join(why)}", s, m.span(), neg=neg, cause=True, positional=True, node=lab)
        def checks(b):
            x = b.copy(); n = 0
            for u in w.near(b, 0)[0][:8]:
                x.push(chess.Move.from_uci(u)); n += x.is_check() and x.turn == c
            return n
        if w.N1 and checks(w.N1.board) > checks(w.b0) + 1: return self.add('king_safety', U, 'the cover is unchanged, but the king does get chased with checks in the main line', s, m.span(), cause=True, positional=True)
        self.add('king_safety', F, 'pawn cover, open files, attackers and guards around that king are unchanged', s, m.span(), neg=neg, cause=True, positional=True)

    def p_kingstate(self, m):
        """'your king is exposed / stuck in the centre / safe'"""
        if re.search('weaker|weakened|less safe', m.group('v')) or (self.S.nodes or '<PLAYED>' in self.S.s) and re.search(r'\b(?:becomes?|gets?|makes?|more|leaves|left)\b', m.group(0)): return self.p_kingweak(m)
        c = self.king_of(m); s = m.group(0); v = m.group('v')
        if c is None: return
        neg = bool(re.search(r'\bnot\b', s))
        def rel(b):
            k = b.king(c); sh = king_safety(b, c)
            if re.search('cent(?:er|re)|middle', v): return chess.square_file(k) in (3, 4) or chess.square_file(k) in (2, 5) and not b.has_castling_rights(c)
            exposed = sh[1] <= 1 or sh[3] >= 1 or sh[2] >= 2
            return exposed if not re.search('safe', v) else (sh[1] >= 2 and sh[2] <= 2) or sh[2] == 0
        self.exist('king_safety', rel, s, m.span(), what=v, neg=neg, positional=True)

    def p_castle(self, m):
        s = m.group(0); w = self.w; a = g(m, 'a'); self.cover.append(m.span())
        c = {'<YOU>': w.you, '<OPP>': not w.you}.get(a)
        if c is None and a and a.startswith('<P'): c = self.S.t.ents[int(a[2:-1])].owner
        if c is None: c = w.you if a in (None, '<IT>', '<PLAYED>') or not self.S.nodes else self.S.nodes[-1].mover
        lost = bool(re.search(r'\b(?:cannot|not|no longer|los\w+|giv\w+ up|gave up|off|away|too late|no more|threw away|throw\w* away|gone|cost\w*|impossible|over|end\w*|destroy\w*|never|without|unable|stops?|prevents?|forfeit\w*|spoil\w*|ruin\w*)\b', s))
        now = bool(re.search(r'\bnow that\b', self.S.s)) or bool(re.search(r'\b(?:right|rights|ever|again|any ?more|off|too late|no longer|giv\w+ up|gave up|los\w+|forfeit\w*|possible|threw away|gone|over)\b', s))
        if not lost: 
            for n in self.nodes():
                if n.board.has_castling_rights(c): return self.add('castling', T, f'castling rights exist {n.label}', s, m.span(), positional=True)
            return self.add('castling', F, 'castling rights are gone', s, m.span(), positional=True)
        for p, b, mv, lab in self.pairs():
            if p.is_castling(mv): continue
            if p.has_castling_rights(c) and not b.has_castling_rights(c): return self.add('castling', T, f'castling right lost {lab}', s, m.span(), cause=True, positional=True, node=lab)
            if (p.has_kingside_castling_rights(c) and not b.has_kingside_castling_rights(c)) or (p.has_queenside_castling_rights(c) and not b.has_queenside_castling_rights(c)):
                if re.search('side|short|long', s) : return self.add('castling', T, f'one castling right lost {lab}', s, m.span(), cause=True, positional=True, node=lab)
                return self.add('castling', U, f'only one of the two castling rights is lost {lab}', s, m.span(), positional=True)
        for n in self.nodes():
            if not n.board.has_castling_rights(c) and re.search(r'\bcannot\b|unable|no longer|not', s): return self.add('castling', T, f'no castling right {n.label}', s, m.span(), positional=True, cause=False)
            x = flip(n.board, c)
            if not re.search(r'\bright', s) and re.search(r'cannot|unable|prevent|stop|not', s) and not now and not any(x.is_castling(q) for q in x.legal_moves) and n.kind != 'before': return self.add('castling', U, f'the right is still there, but castling is not possible at once {n.label}', s, m.span(), positional=True, cause=True, node=n.label)
        self.add('castling', F, 'castling right is still there', s, m.span(), cause=True, positional=True)

    def p_file(self, m):
        s = m.group(0); f = 'abcdefgh'.index(m.group('f')); half = 'half' in s or 'semi' in s; opens = bool(re.search(r'\bopen(?:s|ed|ing|ed up)\b|\bopens? up\b', s)) and not re.search(r'(?:is|was|been|are|gets?|got) (?:\w+ )?opened', s); neg = bool(re.search(r'\bnot\b|\bclosed\b', s))
        rel = lambda b: file_state(b, f) == 'half' if half else file_state(b, f) == 'open' or (opens and file_state(b, f) == 'half')
        if opens:
            ok = next((x for x in self.pairs() if rel(x[1]) and not (file_state(x[0], f) == file_state(x[1], f)) ), None)
            if ok: return self.add('file', T, f'opened {ok[3]}', s, m.span(), positional=True, cause=True, neg=neg, node=ok[3])
            ex = [n for q in (self.w.N1, self.w.NB) if q for n in self.w.plies(q.board, 6)]
            ok = next((n for n in ex if rel(n.board) and not rel(self.w.b0)), None)
            if ok: return self.add('file', T, f'opened {ok.label}', s, m.span(), positional=True, cause=True, neg=neg, node=ok.label)
            return self.add('file', F, f"the {m.group('f')}-file is {file_state((self.w.N1 or self.w.N0).board, f)}, and the move did not open it", s, m.span(), positional=True, cause=True, neg=neg)
        self.exist('file', rel, s, m.span(), what=f"{m.group('f')}-file {'half-open' if half else 'open'}", neg=neg, positional=True)

    def p_pawn(self, m):
        """'you have / get a passed pawn', 'X is a passed pawn', 'doubled pawns'"""
        if re.match(r'(?:\s+pawns?)?\s+(?:must|should|need|are|have to|like|want)\b', self.S.s[m.end():]) and re.search(r'\bpassed\b.*\bpassed\b|^(?:passed|<P)', self.S.s) and not re.search(r'\d', m.group(0)[:0]) and self.S.s[:m.start()].count('passed'): self.cover.append(m.span()); return
        s = m.group(0); v = m.group('v'); w = self.w; a = g(m, 'a'); neg = bool(re.search(r'\bnot\b|\bno\b', s))
        test = passed if 'passed' in v else isolated if 'isolat' in v else lambda b, q: b.piece_type_at(q) == 1 and bool(doubled(b, b.piece_at(q).color, chess.square_file(q)))
        A = self.ref(a, m.start()) if a else self.ref(None, m.start())
        ps = [x for x in A if x[0] == 'P' and x[1].ptype == 1 and x[1].sqs]
        if a == '<IT>' and ps: A = ps; a = f'<P{ps[0][1].id}>' if ps[0][1] in self.S.t.ents else '<P0>'
        elif a in ('<YOU>', '<OPP>'): A = [('P', Ent(kind='P', ptype=1, owner=A[0][1], adj=[], sqs=[]))]
        elif a in (None, '<IT>', '<PLAYED>') or a and a[1] == 'P' and A[0][1].ptype != 1 or a and a[1] == 'M':
            own = re.search(r'<(YOU|OPP)>', s); 
            c = None if not own else w.you if own.group(1) == 'YOU' else not w.you
            A = [('P', Ent(kind='P', ptype=1, owner=c, adj=[], sqs=[]))]
            # "gives you a passed pawn": it has to be new
            for p, b, mv, lab in self.pairs():
                old = {(q, p.piece_at(q).color) for q in p.pieces(1, True) | p.pieces(1, False) if test(p, q)}; new = {(q, b.piece_at(q).color) for q in b.pieces(1, True) | b.pieces(1, False) if test(b, q)}
                if any((c is None or z[1] == c) for z in new - old): return self.add('pawn_structure', T, f'new {v} pawn {lab}', s, m.span(), positional=True, cause=True, neg=neg, node=lab)
            for q0 in (w.N1, w.NB):
                for n in (w.plies(q0.board, 6) if q0 else []):
                    if any(test(n.board, q) and not test(w.b0, q) for q in n.board.pieces(1, True) | n.board.pieces(1, False) if c is None or n.board.piece_at(q).color == c): return self.add('pawn_structure', T, f'new {v} pawn {n.label}', s, m.span(), positional=True, cause=True, neg=neg, node=n.label)
            return self.add('pawn_structure', F, f'no new {v} pawn', s, m.span(), positional=True, cause=True, neg=neg)
        self.static('pawn_structure', lambda b, ls, _: any(test(b, q) for q in ls), A, None, s, m.span(), neg, what=v, positional=True, cause=True)

    def p_block(self, m):
        s = m.group(0); X = [r for r in self.ref(m.group('x'), m.start('x')) if r[0] in 'PS']; neg = bool(re.search(r'\bnot\b|\bno longer\b|unblock', s)) or bool(re.search(r'\b(?:nothing|nobody|no \w+|not)\s*$', self.S.s[:m.start()])); a = g(m, 'a')
        if not X: return
        k = re.search(r'\bafter (<M\d+>)', self.S.s)
        if k and a and a[1] == 'P' and self.S.t.ents[int(a[2:-1])].group == 'piece' and not self.S.t.ents[int(a[2:-1])].sqs: a = k.group(1)
        A = self.ref(a, m.start()) if a else None
        w = self.w
        def mob(b, q): return len([t for t in b.attacks(q) if not (b.piece_at(t) and b.piece_at(t).color == b.piece_at(q).color)])
        if X[0][0] == 'S': return
        for p, b, mv, lab in self.pairs():
            for x in X:
                for q in self.loc(x, b):
                    if q == mv.to_square: continue
                    if p.piece_at(q) and b.piece_at(q).piece_type == 1:
                        d = 8 if b.piece_at(q).color else -8
                        if (q + d) == mv.to_square: return self.add('blocked', T, f'{show(b, mv.to_square)} stands in front of it', s, m.span(), neg=neg, positional=True, cause=True, node=lab)
                    elif p.piece_at(q) == b.piece_at(q) and mv.to_square in p.attacks(q) and mob(b, q) < mob(p, q) and b.piece_type_at(q) in (3, 4, 5): return self.add('blocked', T, f'{show(b, q)} goes from {mob(p, q)} to {mob(b, q)} moves {lab}', s, m.span(), neg=neg, positional=True, cause=True, node=lab)
        aft = re.search(r'\bafter (<M\d+>)', self.S.s)
        if aft and not a: a = aft.group(1); s += ' after the move'
        if a and a.startswith('<M'): return self.add('blocked', F if not aft else U, 'that move does not take squares away from it', s, m.span(), neg=neg, positional=True, cause=True)
        def rel(b, ls, _):
            for q in ls:
                p = b.piece_at(q)
                if A and A[0][0] == 'P':
                    for al in A:
                        for z in self.loc(al, b):
                            if z in b.attacks(q) or (p.piece_type == 1 and z == q + (8 if p.color else -8)): return True
                    continue
                if a: continue
                if p.piece_type == 1 and b.piece_at(q + (8 if p.color else -8)): return True
                if p.piece_type in (3, 4, 5) and mob(b, q) <= 2: return True
                if p.piece_type in (2, 6) and mob(b, q) <= 1: return True
            return False
        self.static('blocked', rel, X, None, s, m.span(), neg, what='blocked', positional=True, cause=True)

    def p_cannotmove(self, m):
        X = [r for r in self.ref(m.group('x'), m.start('x')) if r[0] == 'P'] ; s = m.group(0)
        if not X: return
        def rel(b, ls, _): 
            for q in ls:
                x = flip(b, b.piece_at(q).color)
                if not any(z.from_square == q for z in x.legal_moves) or not safe_moves(b, q): return True
                if self.t_pinned(b, q): return True
            return False
        self.static('trapped', rel, X, None, s, m.span(), what='cannot (safely) move', cause=True)

    def p_undev(self, m):
        X = [r for r in self.ref(m.group('x'), m.start('x')) if r[0] == 'P']; s = m.group(0); neg = bool(re.search(r'\bnot\b(?! (?:yet )?(?:developed|moved|been))', s)) and 'undeveloped' in s
        if not X or X[0][1].ptype == 6: return
        self.static('undeveloped', lambda b, ls, _: any(on_home(b, q) for q in ls), X, None, s, m.span(), neg, what='on its starting square', positional=True, cause=True)

    def p_develops(self, m):
        s = m.group(0); neg = bool(NEG.search(s)); self.cover.append(m.span()); t = g(m, 't')
        if re.search(r'\b(?:yet to|not|need to|have to|has to|should|forgot to|time to|never|before|to finish|want to)\s*(?:\w+\s+)?$', self.S.s[:m.start()]): return
        X = [r for r in self.ref(t, m.start())] if t else None
        for p, b, mv, lab in self.pairs()[:2]:
            ok = on_home(p, mv.from_square) and p.piece_type_at(mv.from_square) in (2, 3, 4, 5) and not on_home(b, mv.to_square) or p.is_castling(mv)
            if ok or p.piece_type_at(mv.from_square) == 1 and any(len(b.attacks(q)) > len(p.attacks(q)) for q in p.pieces(3, p.turn) | p.pieces(5, p.turn) if on_home(p, q)) and not X: return self.add('develops', T, f'a piece leaves its starting square {lab}', s, m.span(), neg=neg, positional=True)
        for n in self.nodes(fut=True):
            if n.mv and on_home(n.prev, n.mv.from_square) and n.prev.piece_type_at(n.mv.from_square) in (2, 3, 4, 5): return self.add('develops', T, f'{n.label}', s, m.span(), neg=neg, positional=True)
        self.add('develops', F, 'the move does not bring out a new piece', s, m.span(), neg=neg, positional=True)

    def p_removes(self, m):
        """'removes the defender of X', 'takes away the protection of X'"""
        X = [r for r in self.ref(m.group('x'), m.start('x')) if r[0] in 'PS']; s = m.group(0)
        if not X: return
        for p, b, mv, lab in self.pairs():
            for x in X:
                for q in self.loc(x, b):
                    pc = b.piece_at(q)
                    c = pc.color if pc else p.turn
                    if len(p.attackers(c, q)) > len(b.attackers(c, q)): return self.add('defend', T, f'{SN(q)} had {len(p.attackers(c, q))} defenders, now {len(b.attackers(c, q))} {lab}', s, m.span(), cause=True, node=lab, targets=[SN(q)])
        self.add('defend', F, 'the number of defenders did not go down', s, m.span(), cause=True)

    def p_soft(self, m):
        self.add('soft', U, 'a judgement this scorer cannot decide', m.group(0), m.span(), positional=True)

    # ---------------------------------------------------------------- reason
    def reason(self):
        w = self.w; out = {}
        c0, c1 = max(-1000, min(1000, w.cp0())), max(-1000, min(1000, w.cp1())); L = c0 - c1
        lostg, lk = w.swing(not w.you, w.b0, w.N1.board); wong, wk = w.swing(w.you, w.b0, w.b0)
        m0, m1 = self.mate(w.b0, w.you), self.mate(w.N1.board, not w.you)
        main = []
        if m1: main.append(f'allows mate in {m1}')
        if m0 and not self.mate(w.N1.board, w.you): main.append(f'misses mate in {m0}')
        if lostg > 0: main.append(f'opponent nets {lostg:+d}: {w.pvtext(w.N1.board, w.near(w.N1.board, 0)[0], lk or 1)}')
        if wong > 0: main.append(f'missed {wong:+d}: {w.pvtext(w.b0, w.near(w.b0, 0)[0], wk or 1)}')
        out['loss_cp'] = L; out['main'] = '; '.join(main) or 'no material or mate in the main lines (positional)'
        rows = []
        for c in self.claims:
            if not (c.cause or c.type == 'capture'): continue
            if c.verdict == F: rows.append((c, 'wrong', f'"{c.quote}" is false: {c.proof}'))
            elif c.verdict == U: rows.append((c, 'unsure', f'"{c.quote}" is undecidable: {c.proof}'))
            else: rows.append((c,) + self.weigh(c, L, lostg, wong, m0, m1))
        out['concrete'] = 'yes' if rows else 'no'
        if not rows: out.update(correct='no', best='none', leading='none', proof='no concrete cause is named', leading_proof=''); return out
        rk = {'main': 4, 'minor': 3, 'unsure': 2, 'wrong': 1}
        # the leading cause: the first sentence that names one, at the best it can be read
        s0 = min(c.sent for c, _, _ in rows); pick = lambda zs: max(zs, key=lambda z: rk[z[1]])
        l, b = pick([z for z in rows if z[0].sent == s0]), pick(rows)
        out.update(correct={'main': 'yes', 'unsure': 'unsure'}.get(b[1], 'no'), best=b[1], leading=l[1], proof=b[2], leading_proof=l[2]); return out

    TRIVIAL = ('develops', 'mobility', 'activity', 'undeveloped', 'moved_again')

    def weigh(self, c, L, lostg, wong, m0, m1):
        """main: the true claim is about the main event; minor: true, but something else decides."""
        w = self.w; q = f'"{c.quote}"'; cause = self.cause(lostg, wong, m0, m1)
        if c.type == 'capture': return self.weigh_capture(c, cause)
        if c.type in self.TRIVIAL: return 'minor', f'{q}: true, but not what decides; main cause: {cause}'
        if c.type == 'pawn_race': return 'main', f'{q}: {c.proof}'
        if c.even:
            # equal trades matter by themselves for the side that is behind, or when nothing else is lost
            behind = net(w.b0, w.you) < 0 
            return ('main', f'{q}: you were behind before the trade') if behind and c.type == 'trade' and c.world is None else ('main', f'{q}: nothing else is lost') if lostg <= 0 and wong <= 0 and not (m0 or m1) and c.world is None else ('minor', f'{q}: true, main cause: {cause}')
        score, v, proof = self.value(c, L, lostg, wong, m0, m1)
        if v == 'yes': return 'main', proof
        if c.gain and c.gain > 0 and v == 'unsure': return ('main' if c.gain >= .35 * max(lostg, wong) else 'minor'), proof
        if not c.positional and not (m0 or m1) and c.type in ('threat', 'attack', 'fork', 'pin', 'discovered', 'skewer', 'trapped', 'defend', 'undefended', 'overload'):
            first = {k.move for k in self.claims if k.sent == c.sent and k.move}
            for b, side, gn, ref in ((w.N1.board, not w.you, lostg, w.b0), (w.b0, w.you, wong, w.b0)):
                pvs = [p for p in w.near(b, 60) if p]; mine = {u for u in first if chess.Move.from_uci(u) in b.legal_moves and (lambda r: winp(r[1]) - winp(r[0]) <= 5)(w.moverank(b, chess.Move.from_uci(u)))}
                tk = {SN(k[3]) for p in pvs for k in w.series(side, ref, b, p)[1] if k[1] == side and k[3] is not None}
                if gn >= 1 and mine and set(c.targets or []) & tk: return 'main', f'{q}: the line takes it ({w.pvtext(b, pvs[0], 5)})'
                if b is not w.b0 and mine and v == 'unsure' and L <= 200: return 'main', f'{q}: this is the best answer, and nothing bigger happens'
                if b is w.b0 and mine and lostg <= 0 and gn >= 1 and gn * 100 >= .35 * min(L, 900): return 'main', f'{q}: with it the better move starts the line that wins ({w.pvtext(b, pvs[0], 5)})'
        return 'minor', proof

    def replies(self):
        """names of the positions right after the opponent's best answers"""
        w = self.w; return {'in the line ' + w.N1.board.san(chess.Move.from_uci(p[0])) for p in w.near(w.N1.board, 25) if p} | {'after ' + w.N1.board.san(chess.Move.from_uci(p[0])) for p in w.near(w.N1.board, 25) if p}

    def weigh_capture(self, c, cause):
        """A capture named as such: the event itself when it is the best move or the best answer and it keeps something."""
        w = self.w; q = f'"{c.quote}"'; mv = chess.Move.from_uci(c.uci)
        for b, lab in ((w.N1.board, 'the answer'), (w.b0, 'the better move')):
            if b.fen() != c.prev: continue
            cp, top = w.moverank(b, mv)
            if winp(top) - winp(cp) > 5: return 'minor', f'{q}: legal, but there is better for that side ({fmt(cp)} against {fmt(top)})'
            if b is w.b0 and mv == w.N1.mv: break
            x = b.copy(stack=False); base = net(b, b.turn); x.push(mv); got = net(x, b.turn) - base
            pv = next((p for p in w.near(b, 60) if p and p[0] == c.uci), None) or [c.uci] + w.near(x, 0)[0]
            nets, _, _ = w.series(b.turn, b, b, pv, 12); s = w.sustained(nets); keep = max(min(nets[1:3]), max(s[1:]) if len(s) > 1 else 0)
            if keep >= 1: return 'main', f'{q}: {lab}, and it keeps {keep:+d} ({w.pvtext(b, pv, 5)})'
            return 'minor', f'{q}: {lab}, but it keeps nothing ({w.pvtext(b, pv, 5)}); main cause: {cause}'
        return 'minor', f'{q}: true, but not the first thing that happens; main cause: {cause}'

    def mate(self, b, side):
        r = self.w.lines(b, 2)[0]['mate']
        if r is None: return None
        if b.is_checkmate(): return 1 if b.turn != side else None
        c = b.turn if r > 0 else not b.turn
        return abs(r) if c == side else None

    def value(self, c, L, lostg, wong, m0, m1):
        """How much of the evaluation loss the true claim explains."""
        w = self.w; need = max(60, .35 * min(L, 900)); q = f'"{c.quote}"'
        swing = max(lostg if lostg > 0 else 0, 0) * 100, max(wong, 0) * 100
        if c.type in ('mate', 'mate_in'):
            return (1000, 'yes', f'{q}: {c.proof}') if (m0 or m1 or 'mate' in c.proof and 'no ' not in c.proof) else (0, 'no', f'{q}: no mate involved')
        if c.gain and c.gain > 0:
            val = c.gain * 100
            # a loss that the best move does not avoid explains nothing
            if c.gainer == 'opp' and c.world in ('played', 'move', 'reply', 'threat'):
                still = w.swing(not w.you, w.b0, w.b0)[0]
                if still >= c.gain: return (val, 'no', f'{q}: the same material goes after the best move too')
            if c.gainer == 'you' and c.world in ('best', 'move'):
                if w.swing(w.you, w.b0, w.N1.board)[0] >= c.gain: return (val, 'no', f'{q}: the move played wins that much as well')
            if val >= need: return (val, 'yes', f'{q}: worth about {val} of the {L} centipawns lost. {c.proof}')
            if val >= .2 * min(L, 900): return (val, 'unsure', f'{q}: worth {val} of {L} centipawns lost; main cause: {self.cause(lostg, wong, m0, m1)}')
            return (val, 'no', f'{q}: worth only {val} of {L} centipawns lost; main cause: {self.cause(lostg, wong, m0, m1)}')
        # tactic or weakness named without its price: it must be about what is actually won in the lines, or happen in them
        if not c.positional:
            tg0 = set(c.targets or []); hit = None
            for ref, b, side, gn in ((w.b0, w.N1.board, not w.you, lostg), (w.b0, w.b0, w.you, wong)):
                tg = {z for z in tg0 if (w.N1.board.color_at(chess.parse_square(z)) if w.N1.board.piece_at(chess.parse_square(z)) else w.b0.color_at(chess.parse_square(z))) != side}
                if tg0 and not tg: continue   # it is about the other side's pieces
                pv = w.near(b, 0)[0]; _, caps, _ = w.series(side, ref, b, pv)
                sans = []; x = b.copy()
                for u in pv[:7]: mv = chess.Move.from_uci(u); sans.append(x.san(mv)); x.push(mv)
                tk = {SN(k[3]) for k in caps if k[1] == side and k[3] is not None} | {SN(k[4]) for k in caps if k[1] == side}
                lab = c.node or c.proof
                inline = any(('after ' + z) == lab or ('in the line ' + z) == lab or ('after a possible ' + z) == lab for z in sans) or lab in (w.N1.label,)
                if gn * 100 >= need and (tg & tk or (inline and not tg) or inline and c.type in ('fork', 'pin', 'discovered', 'skewer', 'trapped')): hit = (gn * 100, 'yes', f'{q}: and the line nets {gn:+d} ({w.pvtext(b, pv, 5)})'); break
            if hit: return hit
            if (m1 or m0) and c.type in ('threat', 'attack', 'defend', 'pin', 'discovered'): return (50, 'unsure', f'{q}: true, but mate is what matters ({self.cause(lostg, wong, m0, m1)})')
            if max(swing) >= need: return (10, 'no', f'{q}: true but not what is lost; main cause: {self.cause(lostg, wong, m0, m1)}')
            return (20, 'unsure', f'{q}: true, and no material changes hands in the main lines')
        if max(swing) >= need or m0 or m1: return (5, 'no', f'{q}: true, but the main cause is concrete: {self.cause(lostg, wong, m0, m1)}')
        if L <= 200: return (30, 'yes', f'{q}: true, and the loss ({L}) is positional')
        return (15, 'unsure', f'{q}: true, but it is not clear that it explains {L} centipawns')

    def cause(self, lostg, wong, m0, m1):
        w = self.w
        if m1: return f'allows mate in {m1}'
        if m0: return f'missed mate in {m0}'
        a = (lostg, f'opponent nets {lostg:+d}: {w.pvtext(w.N1.board, w.near(w.N1.board, 0)[0], 5)}'); b = (wong, f'missed {wong:+d}: {w.pvtext(w.b0, w.near(w.b0, 0)[0], 5)}')
        x = max(a, b); return x[1] if x[0] > 0 else 'positional'

def R(p): return re.compile(p)
ATT = r"(?P<v>attack(?:s|ing|ed)?|hit(?:s|ting)?|target(?:s|ing)?|eye(?:s|ing)?|(?:is |are )?(?:bearing|aiming|aims|bears) (?:down )?(?:on|at)|puts? pressure on|pressur(?:es|ing)|goes after|go after|chas(?:es|ing)|harass(?:es|ing)|controls?|controlling|kicks?|(?:is |are |was )?attacking|makes? contact with|look(?:s|ing) at)"
DEF = r"\b(?P<v>defend(?:s|ing)?|protect(?:s|ing)?|guard(?:s|ing)?|cover(?:s|ing)?|support(?:s|ing)?|back(?:s|ing)? up|(?:is |are )?(?:defending|protecting|guarding)|(?:(?<=have )|(?<=has )|(?<=had )|(?<=also )|(?<=have also ))(?:defended|protected|guarded|covered|supported)|look(?:s|ing)? after|hold(?:s|ing)?(?= <)(?! <P\d+> (?:in (?:a|the) pin|pinned|down|back)))"
CHK = r"(?:check)"
N_ = r"(?P<n>\d+|" + '|'.join(NUM) + r")"
OBJ = r"(?P<o>(?:clean |whole |full )?<P\d+>|(?:the |an )?exchange\b|(?:a lot of |some |any |much |more |too much |significant |decisive |serious )?material\b|(?:about |around |roughly )?(?:\d+(?:\.\d+)?|" + '|'.join(NUM) + r") points?)"
WINV = r"(?P<v>w[io]n(?:s|ning)?|(?:gets?|got|getting|has|have|takes home|walks? away with)(?= (?:<P\d+>|a|the)[^<.]{0,12} for (?:free|nothing))|gain(?:s|ed|ing)?|pick(?:s|ed|ing)? (?:up|off)|net(?:s|ted|ting)?|pocket(?:s|ed|ing)?|collect(?:s|ed|ing)?|bag(?:s|ged|ging)?|los(?:e|es|ing)|lost|drop(?:s|ped|ping)?|giv(?:e|es|ing) (?:up|away)|gave (?:up|away)|given (?:up|away)|blunder(?:s|ed|ing)?(?: away)?|cost(?:s|ing)?(?: (?P<cost><YOU>|<OPP>))?|shed(?:s|ding)?|sacrific(?:e|es|ed|ing)|hand(?:s|ed|ing)? over|hang(?:s|ing)?(?= (?:<P|the exchange))|hung(?= <P))"
PATTERNS = [
    (R(OPT + r"(?:" + AUXW + r"|\s)*?" + ATT + r"\s+(?:down\s+)?" + TL), lambda j, m: j.p_attack(m)),
    (R(r"(?P<v>attack|pressure|double attack) (?:on|against) " + TL.replace('P<t>', 'P<t>') ), lambda j, m: j.p_attackon(m)),
    (R(OPT + DEF + r"\s+" + TL), lambda j, m: j.p_attack(m, True)),
    (R(r"(?P<more>(?:<P\d+>\s*(?:,|and|, and)\s*)*)(?P<x><(?:P\d+|IT|YOU|OPP)>)(?P<aux>" + AUX + r")\s+(?P<v>(?:under (?:attack|fire|pressure)|attacked|hit|threatened|in danger|defended|protected|guarded|covered|supported)\b)(?:\s+(?P<cnt>once|twice|three times|(?:two|three) times))?(?:\s*,?\s*(?P<only>only|just)?\s*(?:by|from)\s+(?P<by>(?:only |just )?(?:<P\d+>|<M\d+>|<YOU>|<OPP>|<IT>)(?:\s+and\s+<P\d+>)*))?"), lambda j, m: j.p_passive(m)),
    (R(r"(?P<x><(?:P\d+|IT)>)(?P<aux>" + AUX + r")\s+(?:standing |sitting |hanging |left )*(?P<v>undefended|unprotected|unguarded|loose|hanging|hangs|en prise|without (?:any |a |enough )?(?:defen[cs]e|defender|protection|support)|has no (?:defender|protection|defen[cs]e)\w*|no (?:defender|protection)\w*|free to take|there for the taking|up for grabs)"), lambda j, m: j.p_undef(m)),
    (R(r"\b(?P<aux>leav(?:es|ing|e)|left|makes?|with)\s+(?P<x><P\d+>)(?:\s+(?:and <P\d+>|now|completely|totally|simply|just|both|on its own|all alone))*\s+(?P<v>undefended|unprotected|unguarded|loose|hanging|en prise|without (?:any |a )?(?:defen[cs]e|defender|protection|support)|free to take|to be taken|there for the taking|for the taking)"), lambda j, m: j.p_undef(m)),
    (R(r"\b(?P<v>nothing|nobody|no piece|no one|none of your pieces)\s+(?:is |was |else |of yours |now )*(?:defend|protect|guard|cover)\w*\s+(?P<x><P\d+>)"), lambda j, m: j.p_undef(m)),
    (R(r"\b(?P<v>no (?:defender|protection|defen[cs]e)) (?:for|of|on) (?P<x><P\d+>)"), lambda j, m: j.p_undef(m)),
    (R(r"(?P<x><P\d+>)(?P<aux>" + AUX + r")\s+has\s+(?P<v>no (?:defender|protection|defen[cs]e)\w*)"), lambda j, m: j.p_undef(m)),
    (R(SUB + AUX + r"\s+(?:keep(?:s|ing)?|hold(?:s|ing)?|help(?:s|ing)? keep)\s+(?P<t><P\d+>)(?!\s+in (?:a|the) pin|\s+pinned|\s+back|\s+down)(?:\s+(?:safely|well|both))?\s+(?P<v>protected|defended|guarded|covered|safe)"), lambda j, m: j.p_attack(m, True)),
    (R(OPT + r"pin(?:s|ning|ned)?\s+(?:down\s+)?(?P<x><[P]\d+>|<YOU>|<OPP>|<IT>)(?:\s+(?:down\s+)?(?:to|against|in front of|onto)\s+(?P<z><P\d+>))?"), lambda j, m: j.p_pin(m)),
    (R(r"(?P<x><(?:P\d+|IT)>)" + AUX + r"(?<! has)(?<! have)(?<! had)\s+pinned(?!\s+<P)(?:\s+(?:down\s+)?(?:to|against|in front of)\s+(?P<z><P\d+>))?(?:\s+by\s+(?P<a><[PM]\d+>))?"), lambda j, m: j.p_pin(m)),
    (R(r"(?P<x><P\d+>)" + AUX + r"\s+(?:in|under|stuck in|caught in) (?:a|an absolute|the) (?:nasty |absolute |annoying )?pin(?:\s+(?:to|against|in front of|towards?)\s+(?P<z><P\d+>))?(?:\s+by\s+(?P<a><[PM]\d+>))?"), lambda j, m: j.p_pin(m)),
    (R(r"(?<!in a )(?<!in an )\b(?:pin|pinning) (?:on|of|against) (?P<x><P\d+>)(?:\s+(?:to|against)\s+(?P<z><P\d+>))?"), lambda j, m: j.p_pin(m)),
    (R(OPT + r"skewer(?:s|ing|ed)?\s+(?P<x><P\d+>)(?:\s+(?:and|to|against|with|through to)\s+(?P<z><P\d+>))?"), lambda j, m: j.p_skewer(m)),
    (R(r"\bskewer\b(?!\s+<P)(?:\s+(?:with|by) (?P<a><[PM]\d+>))?(?:\s*,?\s*(?:of|on|against|between)\s+(?P<x><P\d+>)(?:\s+(?:and|to|against)\s+(?P<z><P\d+>))?)?"), lambda j, m: j.p_skewer(m)),
    (R(r"(?P<x><P\d+>)" + AUX + r"\s+skewered(?:\s+(?:to|against|with|in front of)\s+(?P<z><P\d+>))?(?:\s+by\s+(?P<a><[PM]\d+>))?"), lambda j, m: j.p_skewer(m)),
    (R(OPT + r"(?:fork(?:s|ing|ed)?|double[- ]attack(?:s|ing)?)\s+(?!<M)" + TL), lambda j, m: j.p_fork(m)),
    (R(r"(?:(?P<pc><P\d+>)\s+)?\b(?:fork|double attack)\b(?!\s+(?:both )?<[PSYO])(?:\s+(?:with|by) <M\d+>)?(?:\s*,?\s*(?:[a-z]+ ){0,3}(?:on|of|against|between|:|hitting|attacking)\s+(?!<IT>|<M|<S)" + TL + r")?"), lambda j, m: j.p_fork(m)),
    (R(r"\bdiscover(?:ed|s|ing)?\s+(?:an? )?(?P<v>attack|check)(?:\s+(?:on|against)\s+" + TL + r")?"), lambda j, m: j.p_disc(m)),
    (R(r"\b(?:unmask(?:s|ing|ed)?|uncover(?:s|ing|ed)?|unveil(?:s|ing)?|reveal(?:s|ing)?)\s+(?P<v>an? attack|check)(?:\s+(?:by <P\d+> )?(?:on|against)\s+" + TL + r")?"), lambda j, m: j.p_disc(m)),
    (R(r"(?P<x><(?:P\d+|IT)>)" + AUX + r"\s+(?:stuck and )?(?:trapped|caught|(?:has |have |with )?(?:no|nowhere|not any)\s+(?:safe |good |escape |more )*(?:squares?|way out|way back|retreat|escape|moves|place|to go|to run|to hide)(?:\s+(?:left|to go))?|(?:has no way back and is )trapped|(?:not have|has not|without) (?:a single|any|one|even one) (?:safe |good |free )*(?:squares?|moves?|retreat)|cannot (?:escape|get away|get out)|run(?:s)? out of (?:safe )?squares)"), lambda j, m: j.p_trap(m)),
    (R(r"\bno (?:way out|escape|safe squares?|good squares?|squares?|retreat|way to save) (?:left )?(?:for )?(?P<x><P\d+>)"), lambda j, m: j.p_trap(m)),
    (R(r"\b(?:trap(?:s|ping|ped)?|traps in|catch(?:es)?)\s+(?P<x><P\d+>)"), lambda j, m: j.p_trap(m)),
    (R(SUB + AUX + r"\s+(?:giv(?:es?|ing) (?:a )?(?:strong |nasty |annoying )?check|with (?:a )?check|comes with check|check(?:s|ing)? (?=<P|<YOU|<OPP)|(?:is|a|with) check\b|check\b(?! (?:if|that|for|whether|every|what|all|which|your|the)))(?:<P\d+>|<YOU>|<OPP>)?"), lambda j, m: j.p_check(m)),
    (R(r"(?P<k><P\d+>|<YOU>|<OPP>)" + AUX + r"\s+checked(?:\s+by\s+(?P<a><[MP]\d+>))?"), lambda j, m: j.p_check(m)),
    (R(r"\bcheck\s*(?:with|by|:|from|(?= ?<M))\s*(?P<a><[MP]\d+>)"), lambda j, m: j.p_check(m)),
    (R(r"\b(?:giving|with|and|delivering) (?:a )?check\b"), lambda j, m: j.p_check(m)),
    (R(r"(?P<k><(?:P\d+|YOU|OPP)>)" + AUX + r"\s+(?P<inchk>(?:put |placed )?in check\b)"), lambda j, m: j.p_check(m)),
    (R(r"(?:(?P<a><(?:[PM]\d+|IT|YOU|OPP|PLAYED)>)(?:,?\s+(?:" + AUXW + r"|a|an|forced|forces?|leads? to|allows?|runs? into|walks? into|has|threat of|quick|delivers?|with|fac(?:es|ing)|cannot stop|and|unstoppable|the|allowing|wins? by|back-rank|smothered|for|finish\w* with|end\w* in|led to|there|of))*\s+)?(?:avoid\w* |prevent\w* |stop\w* )?(?P<v>(?:check)?mat(?:e|es|ed|ing)\b)(?:\s+(?:<YOU>|<OPP>))?(?:\s+(?:in|within)\s+" + N_ + r")?"), lambda j, m: j.p_mate(m)),
    (R(OPT + r"(?:" + AUXW + r"|\s)*?\b" + WINV + r"\s+(?:back |at least |simply |just |only |also |even |either |around |about |now |for free |<YOU> |<OPP> |a |the |your )*" + OBJ), lambda j, m: j.p_material(m)),
    (R(r"\b(?P<v>(?:the )?(?:price|cost)(?: for (?:this|that|<IT>))? (?:is|was|will be)|at the cost of|(?:the )?loss of)\s+(?:only |just )?" + OBJ), lambda j, m: j.p_material(m)),
    (R(r"\b(?P<v>hand(?:s|ed|ing)?|gift(?:s|ed|ing)?|present(?:s|ed|ing)?|give(?:s|n)?|gave|giving|giv(?:es|ing))\s+(?P<to><YOU>|<OPP>)\s+(?:back |at least |just |away |with |simply )*" + OBJ), lambda j, m: j.p_material(m)),
    (R(r"(?P<x><(?:P\d+|IT)>)(?P<aux>" + AUX + r")\s+(?:lost(?! (?:its|their|the|a|any|all|one|contact|touch|time|control))|won(?! <P)|falls?|drops?|captured|taken|gone|doomed|picked off|can be (?:won|taken|captured))(?! back)\b(?!\s+(?:<P|an? |the |material|by checkmate|to <S|and <OPP> recapt))(?: for free| for nothing)?"), lambda j, m: j.p_owner_lost(m)),
    (R(r"(?P<a><M\d+>)(?:\s+is)?\s+for (?:free|nothing)"), lambda j, m: j.p_free(m)),
    (R(r"(?:(?P<a><(?:YOU|OPP)>)(?:,?\s+(?:" + AUXW + r"|end up|ends up|come out|comes out|left))*\s+)(?P<o><P\d+>|the exchange|exchange)\s+(?:up|ahead|down|behind)\b"), lambda j, m: j.p_balance(m)),
    (R(r"(?:(?P<a><(?:YOU|OPP)>)(?:,?\s+(?:" + AUXW + r"|end up|ends up|come out|comes out|left))*\s+)?(?<!pick )(?<!picks )(?<!picking )(?<!picked )(?<!give )(?<!backs )(?<!back )(?<!backing )(?<!sets )(?<!set )(?<!gives )(?<!giving )(?<!gave )(?:up|ahead|down|behind(?= (?:by|in|the exch)))\s+(?:by )?(?P<o><P\d+>|the exchange|(?:in )?material)"), lambda j, m: j.p_balance(m)),
    (R(r"\b(?:does not|do not|did not|nobody|no one|without|not)\s+(?:actually |really |even )?(?:los\w+|drop\w*|cost)\s+(?:<YOU> )?(?:anything|any material|material)|\b(?:nothing|no material|no piece) (?:is|was|gets|has been) lost|\bnobody loses\b[^.,]*"), lambda j, m: j.p_noloss(m)),
    (R(r"\b(?:trad(?:e|es|ing|ed)|swap(?:s|ping|ped)?|exchang(?:e|es|ing|ed))\s+(?:off\s+)?(?P<t><P\d+>)"), lambda j, m: j.p_trade(m)),
    (R(r"(?:(?P<a><(?:[PM]\d+|IT|YOU|OPP|PLAYED)>)" + AUX + r"\s+)?(?:\bno )?(?:real |big |main |new |nasty |serious |immediate )*\bthreat(?:en(?:s|ed|ing)?|s)?\b(?:\s+(?:is|was|of|to|play|playing|with|the|move|follow with|capture|also|now|a|simply|then|strong|nasty|<YOU> with|<IT>)|:)*\s+(?P<m><M\d+>)"), lambda j, m: j.p_threat_move(m)),
    (R(r"(?:(?P<a><(?:[PM]\d+|IT|YOU|OPP|PLAYED)>)" + AUX + r"\s+)?\bthreaten(?:s|ed|ing)?\s+(?P<t><P\d+>)"), lambda j, m: j.p_threat_obj(m)),
    (R(r"\b(?:better|best|stronger|strongest|correct|right (?:move|choice|idea|way|reply|plan)|more (?:accurate|stubborn|precise|solid|natural|active|useful)|improvement|instead(?! of)|should(?: just| simply)? (?:have|play|go|take)|could have (?:played|gone|tried|chosen|started)|missed|misses|miss|overlooked|engine|only (?:good )?(?:move|way)|prefer\w*|recommend\w*|suggest\w*|consider|look for|try|needed|wanted)\b(?:[ ,:]+(?!" + STOP + r")[a-z'-]+|\s+<(?:YOU|OPP|IT|S\d+)>|\s*[:,])*\s*(?P<m><M\d+>)"), lambda j, m: j.p_better(m)),
    (R(r"(?P<m><M\d+>)(?:[ ,]+(?!" + STOP + r")[a-z'-]+)*?\s+(?:better|best|stronger|strongest|more (?:accurate|stubborn|precise|solid)|only (?:good )?move|correct|right (?:move|choice|idea)|instead(?! of)|(?:the|a) (?:move|way) to (?:play|go)|recommended)\b(?! than <M)(?! reply| answer| response)"), lambda j, m: j.p_better(m)),
    (R(r"(?P<a><(?:YOU|OPP|PLAYED|IT)>)(?:,?\s+(?:" + AUXW + r"|clearly|much|slightly|a|an|the|already|completely|totally|practically|roughly|about|in|with|big|small|clear|huge|large|decisive|little|from|kept|had|won|stood|stand|leaves?|<YOU>|<OPP>|objectively|comfortably|basically|holding|on))*\s+(?P<v>winning(?! (?:back )?(?:<P|the|a\b|mat|back|chance))|losing(?! (?:<P|the|a\b|mat|cont|your|time))|lost(?= position|[.,;!]|$| and| after| here| now)|better(?! (?:was|is|move|to|game|position than|than|<M|chance|way|square))|worse|equal|(?:advantage|disadvantage|edge)|in trouble|on top)\b"), lambda j, m: j.p_eval(m)),
    (R(r"\b(?:position|game|endgame|ending|it) (?:is|was|becomes|stays|remains|would be|would have been|would stay)\s+(?:now |still |about |roughly |almost |completely |basically |totally |already |objectively )*(?P<v>winning|losing|lost|equal|level|balanced|even|drawn|worse|better)\b(?! (?:to|<|than|move))(?:\s+for (?P<a><(?:YOU|OPP)>))?"), lambda j, m: j.p_eval(m)),
    (R(r"\b(?:a|the|<P\d+>)\s+(?:completely |totally |clearly |easily )?(?P<v>winning|losing|lost|better|worse|equal|level|balanced) (?:position|game|endgame|ending|advantage)(?:\s+for (?P<a><(?:YOU|OPP)>))?"), lambda j, m: j.p_eval(m)),
    (R(r"(?<![\w.<])(?P<x>[+\-−]\d+(?:\.\d+)?)(?![\w%])"), lambda j, m: j.p_score(m)),
    (R(r"(?:cost(?:s|ing)?|los(?:es|ing)|gives? away|worth|drops?|by) (?:<YOU> )?(?:about |around |roughly |some )?(?P<x>\d+\.\d+|\d+(?= pawns? (?:of|in|worth))|(?:two|three|four|five|six|seven|eight|nine)(?= pawns? (?:of|in|worth))) (?:pawns|points|<P\d+>)"), lambda j, m: j.p_costeval(m)),
    (R(r"(?:(?P<a><(?:M\d+|IT|PLAYED)>)" + AUX + r"\s+)(?:a |an |the )?(?:very |pretty |really |serious |big |small |bad |costly |slight |huge |terrible |perfectly |quite )*(?P<v>blunder|mistake|error|inaccuracy|imprecise|inaccurate|slip|bad move|wrong|poor|" + GOOD + r"(?: (?:move|choice|reply|idea))?)\b(?! (?:to|than|square|chance))"), lambda j, m: j.p_verdict(m)),
    (R(r"(?P<a><(?:M\d+|PLAYED)>)(?:[ ,?]+(?!" + STOP + r"|better|best|stronger|instead)[a-z'-]+|\s+<YOU>)*?\s+(?:a|an|the)\s+(?:[a-z]+ ){0,2}?(?P<v>blunder|mistake|error|inaccuracy|slip|(?:good|great|excellent|best|strong|fine|perfect|brilliant|solid|accurate|correct|right|nice|bad|poor|weak|wrong) (?:move|choice|reply|idea|decision))\b"), lambda j, m: j.p_verdict(m) if not any(c.sent == j.idx and c.type in ('verdict', 'better_move') for c in j.claims) else None),
    (R(r"\b(?:weaken(?:s|ed|ing)?|expos(?:es?|ed|ing)|loosen(?:s|ed|ing)?|strip(?:s|ped)?|open(?:s|ed|ing)? up|undermin(?:es|ed|ing))\s+(?:the (?:squares|pawns|area|cover|shelter|light squares|dark squares|shield)\s+(?:around|of|in front of|near|next to)\s+)?(?P<k><P\d+>)(?:'s?\s+(?:position|cover|shelter|shield|safety))?"), lambda j, m: j.p_kingweak(m) if j.king_of(m) is not None else None),
    (R(r"(?P<k><P\d+>)" + AUX + r"\s+(?P<v>exposed|in the (?:open|cent(?:er|re)|middle)(?: of the board)?|stuck in the (?:cent(?:er|re)|middle)|unsafe|weak|open to attack|vulnerable|safe|safer|less safe|weakened|weaker)\b"), lambda j, m: j.p_kingstate(m) if j.king_of(m) is not None else None),
    (R(r"(?:(?P<a><(?:YOU|OPP|PLAYED|IT|[PM]\d+)>)" + AUX + r"\s+)?(?:(?:los(?:e|es|ing|t)|giv(?:e|es|en|ing) up|gave up|forfeit(?:s|ed|ing)?|has|have|keeps?|kept|ruin(?:s|ed)?)\s+(?:all |the |your |their |his |<P\d+> )*(?:right|rights|ability|chance|option) (?:to castle|of castling)|(?:los(?:e|es|ing|t)|giv(?:e|es|en|ing) up|gave up|forfeit(?:s|ed|ing)?|threw away|throw(?:s|ing|n)? away)\s+(?:all |the |your |their |his )*castling(?: rights?)?|(?<=cannot )castle\b|(?<=no longer )castle\b|(?<=not )castle\b|(?:cannot|no longer|not|never|unable to|can)(?: be able to| ever| now)* castle\b|(?:stops?|prevents?|keeps?) (?:<YOU>|<OPP>|<P\d+>) from castling)(?: (?:any ?more|kingside|queenside|short|long))?"), lambda j, m: j.p_castle(m)),
    (R(r"\b(?:open(?:s|ed|ing)?(?: up)?\s+the\s+(?P<f>[a-h])[- ]file)"), lambda j, m: j.p_file(m)),
    (R(r"\b(?:the|an?|that|this)\s+(?:now |newly )?(?:half-|semi-|half |semi)?(?:open )(?P<f>[a-h])[- ]file"), lambda j, m: j.p_file(m)),
    (R(r"\bthe\s+(?P<f>[a-h])[- ]file\s+(?:is|was|becomes|stays|now|has|been|already|wide|fully|\s)*(?:not |completely |half-|semi-|half |semi)*open(?:ed)?\b"), lambda j, m: j.p_file(m)),
    (R(r"(?:(?P<a><(?:YOU|OPP|IT|PLAYED|[PM]\d+)>)(?:,?\s+(?:" + AUXW + r"|gives?|a|an|gets?|have|has|creates?|with|make|makes|leaves?|<YOU>|<OPP>|the|giving|creating))*\s+)?(?:<P(?P<pp>\d+)>|(?P<v2>passed|isolated|doubled))(?=[\s.,;!]|$)"), lambda j, m: j.p_pawnish(m)),
    (R(OPT + r"(?:block(?:s|ing|ed)?|shut(?:s|ting)? (?:in|out)|hem(?:s|ming)? in|lock(?:s|ing)? in|clos(?:es|ing) in|(?:get(?:s|ting)?|stand(?:s|ing)?|is|are|be|sits?|now|comes?|step(?:s|ping)?|land(?:s|ing)?|gets? right|right) in the way of|obstruct(?:s|ing)?|clos(?:es|ing|ed)|cut(?:s|ting)?)\s+(?:in\s+|the (?:path|way|diagonal|line|view) (?:of|for)\s+|out\s+)?(?P<x><P\d+>)"), lambda j, m: j.p_block(m)),
    (R(r"(?P<x><P\d+>)" + AUX + r"\s+(?:blocked|boxed in|shut in|hemmed in|locked in|stuck(?= behind)|shut out)(?:\s+(?:in\s+)?(?:by|behind)\s+(?:your own move |the move |your move |your own )?(?P<a><[PM]\d+>))?"), lambda j, m: j.p_block(m)),
    (R(r"(?P<x><P\d+>)(?:\s+(?:now|then|also|which|is))*\s+(?:cannot|not able to|unable to) move(?: away)?\b"), lambda j, m: j.p_cannotmove(m)),
    (R(r"(?P<x><P\d+>)" + AUX + r"\s+(?:undeveloped|not (?:yet )?(?:developed|moved|been (?:developed|moved))|yet to (?:move|be (?:developed|moved)|join the game|enter the game)|has yet to (?:move|be (?:developed|moved)|join the game|enter the game)|on (?:its|their) (?:starting|home|original|first) squares?|(?:sitting |sleeping |stuck |just )*at home|asleep|on (?:its|their) (?:back rank )?home square|not joined the game|has not (?:yet )?moved|waiting to be developed)"), lambda j, m: j.p_undev(m)),
    (R(r"\b(?:not|never|yet to|still (?:have|need) to|need to|forgot to)\s+(?:yet |even |still )?(?:move|develop|moved|developed|touched|brought out|got out)\s+(?P<x><P\d+>)"), lambda j, m: j.p_undev(m)),
    (R(r"(?<!un)\bdevelop(?:s|ing|ed)?\s+(?P<t><P\d+>|with (?:tempo|<P\d+>)|(?:new )?pieces)"), lambda j, m: j.p_develops(m)),
    (R(r"\b(?:remov(?:es?|ed|ing)|tak(?:es?|ing) away|pull(?:s|ed|ing)? away|giv(?:es?|ing) up|abandon(?:s|ed|ing)?|lur(?:es|ing) away|cut(?:s|ting)? off)\s+(?:the |a |an |its |your |one )?(?:only |key |last |main )?(?:defen[cs]e|defender|protection|guard|protector|support)\s+(?:of|for|from)\s+(?P<x><P\d+>)"), lambda j, m: j.p_removes(m)),
    (R(r"\b(?:abandon(?:s|ed|ing)?|desert(?:s|ed|ing)?|stops? (?:defending|protecting|guarding|covering))\s+(?P<x><[PS]\d+>)"), lambda j, m: j.p_removes(m)),
    (R(r"\b(?:passive|active|initiative|tempo|loses time|wastes? (?:time|a move)|coordinat\w+|harmon\w+|more space|cramped|pressure(?! on)|counterplay|compensation|good square|bad square|well placed|badly placed|strong centre|strong center|activity)\b"), lambda j, m: j.p_soft(m)),
]

def S_sq(j, x): return bool(j.S.t.ents[int(x[2:-1])].sqs)

def p_attackon(self, m):
    if re.search(r'(?:discover\w*|uncover\w*|unveil\w*|reveal\w*) (?:an )?$', self.S.s[:m.start()]) or m.group('v') == 'double attack': return
    Ts = self.sq_targets(m.group('t'), m.start('t'))
    if not all(Ts): return
    fr = re.match(r'\s+(?:from|by)\s+(<[PM]\d+>)', self.S.s[m.end():])
    if fr and len(Ts) == 1: return self.symmetric('attack', [re.search(r'<P\d+>', m.group('t')).group(0) if '<P' in m.group('t') else fr.group(1), fr.group(1)], m.group(0) + fr.group(0), (m.start(), m.end() + fr.end()), False, False, True)
    def rel(b): return all(any(b.piece_at(q) and b.attackers(not b.piece_at(q).color, q) for al in t for q in self.loc(al, b)) for t in Ts)
    self.exist('attack', rel, m.group(0), m.span(), fut=True, what='attack on it', targets=self.tg_sq(Ts))
Judge.p_attackon = p_attackon

def p_pawnish(self, m):
    if m.group('pp'):
        e = self.S.t.ents[int(m.group('pp'))]
        v = next((x for x in ('passed', 'isolated', 'doubled') if x in e.adj), None)
        if not v or e.sqs: return
        if not m.group('a') and self.S.s[:m.start()].rstrip().endswith(('with', 'of', 'the')): return
    elif m.group('v2'):
        if not m.group('a') or not re.match('<(P\\d|IT)', m.group('a')): return
        v = m.group('v2')
    tok = m.group('a')
    if m.group('pp'):
        k = re.search(r'(<P\d+>)\s+(?:into |as |is |now |has become |became |becomes |turned into |already |still )*$', re.sub(r',', '', self.S.s[:m.start('pp') - 2]))
        if k and self.S.t.ents[int(k.group(1)[2:-1])].ptype == 1: tok = k.group(1)
    class M:   # the shared handler wants a 'v' group
        def group(_, k=0): return v if k == 'v' else tok if k == 'a' else m.group(k) if k != 'k' else None
        def start(_, k=0): return m.start(k)
        def span(_): return m.span()
        def end(_, k=0): return m.end()
    self.p_pawn(M())
Judge.p_pawnish = p_pawnish

def main():
    src, out = sys.argv[1], sys.argv[2]
    j = Judge(Engine()); t0 = time.time(); n = 0
    with open(src) as f, open(out, 'w') as o:
        for line in f:
            if not line.strip(): continue
            r = json.loads(line)
            try: x = j.score(r)
            except Exception as ex:
                x = {k: r.get(k) for k in ('id', 'kind', 'version', 'text')}; x.update(error=repr(ex), claims=[], unparsed=[], partial=[], reason=None)
            o.write(json.dumps(x) + '\n'); o.flush(); n += 1
    j.eng.close()
    print(f'{n} texts, {time.time() - t0:.1f} s, {j.eng.searches} searches', file=sys.stderr)

if __name__ == '__main__': main()
