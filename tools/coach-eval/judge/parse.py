"""Turn a sentence into a tagged string: pieces <P0>, moves <M1>, squares <S2>, sides <YOU>/<OPP>, pronouns <IT>."""
import re, chess
from boardfacts import TYPE as NAME

FIG = {'♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♙': '', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N', '♟': ''}

def clean(t):
    for a, b in FIG.items(): t = t.replace(a, b)
    t = t.replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"').replace('…', '...').replace('\u00a0', ' ')
    t = t.replace('—', ' - ').replace('–', '-').replace('**', '').replace('__', '').replace('`', '').replace('*', '')
    return re.sub(r'[ \t]+', ' ', t)

PS_ = r"(?:(?:your|their|the|the opponent's|your opponent's) )?(?:king|queen|rook|bishop|knight|pawn) on [a-h][1-8]"
def appose(t):
    """'a loose piece (knight on f6)' names the knight: put the name where the general word stands."""
    t = re.sub(r'\btakes? (the|your|its|their) king (out of|away from|off) the (middle|cent)', r'brings \1 king \2 the \3', t)
    t = re.sub(r'\ban? (rook|bishop|knight|pawn|queen) \([x×](\d)\)', r'\2 \1s', t); t = re.sub(r'\b(rook|bishop|knight|pawn|queen) \([x×](\d)\)', r'\2 \1s', t)
    the = lambda x: x if re.match(r'(?:your|their|the) ', x) else 'the ' + x
    def many(m): 
        ps = [the(x) for x in re.split(r', (?:and )?| and ', m.group('ps'))]; return ' and '.join([', '.join(ps[:-1]), ps[-1]] if len(ps) > 1 else ps) + (m.group('tail') or '')
    L = r'\((?P<ps>' + PS_ + r'(?:(?:, (?:and )?| and )' + PS_ + r')*)\)'
    t = re.sub(r'\b(?:two|three|both|several|2|3) (?:\w+ )?(?:pieces|targets|things|men)(?P<tail> at once| at the same time)? ' + L, many, t)
    def one(m):
        adj = m.group('adj') or ''; return the(re.sub(r'^(?:the )?', '', m.group('ps'))) if not adj else 'the ' + adj + re.sub(r'^(?:the |your |their )', '', m.group('ps'))
    t = re.sub(r'\b(?:an?|the|one|another|its|your|their)? ?\b(?P<adj>(?:loose|threatened|attacked|undefended|unprotected|unguarded|hanging|trapped|pinned|free|weak|endangered|badly protected) )?(?:piece|man|target|material|unit|something)\b(?: of yours)? ' + r'\((?P<ps>' + PS_ + r')\)', lambda m: (' ' if m.group(0)[0] == ' ' else '') + one(m), t)
    t = re.sub(r'\b(takes? back|recaptures?|taking back|recapturing) \((?:the )?(?:\w+) on ([a-h][1-8])\)', r'\1 on \2', t)
    t = re.sub(r' \((check|checkmate|mate)\)', r' with \1', t); t = re.sub(r' \((a )?(passed pawn|pin|fork|skewer|discovered attack|back-rank mate|trade)\)', r', a \2', t)
    return re.sub(r' \((' + PS_ + r')\)', lambda m: ', ' + the(m.group(1)), t)

def sentences(t):
    t = appose(clean(t))
    out = []
    for line in re.split(r'\n+', t):
        line = line.strip(' -•#>')
        if not line: continue
        line = re.sub(r'(?<![a-hA-Z\d.])(\d+)\.\s*(\.\.)?\s*(?=[KQRBNO0a-h])', lambda m: m.group(1) + ('…' if m.group(2) else '·'), line)
        line = re.sub(r'\b(e\.g|i\.e|vs|etc)\.', lambda m: m.group(0).replace('.', '·'), line)
        for s in re.split(r'(?<=[.!?;])["\')\]]*\s+(?=[A-Z"\'(0-9a-z])', line):
            s = s.strip()
            if s: out.append(s)
    return out

PIECE = r'(?:king|queen|rook|bishop|knight|pawn|minor piece|major piece|heavy piece|piece)'
OWN = (r"your opponent's own|your opponent's|the opponent's|opponent's|the enemy's|white's|black's|the enemy|an enemy|enemy|an opposing|the opposing|opposing|"
       r"your own|your|their own|their|his own|his|her|my|our|its own|its|one of your|one of their|one of white's|one of black's|both your|both of your|both their")
ART = r"the other|the same|the|an|a|this|that|another|two|three|both|one|either|no|any|some|every|which"
ADJ = (r'undefended|unprotected|unguarded|loose|hanging|threatened|endangered|pinned|trapped|passed|isolated|doubled|backward|extra|free|whole|full|advanced|strong|active|good|bad|weak|'
       r'important|valuable|light-squared|dark-squared|light-square|dark-square|undeveloped|attacking|defending|defended|protected|remaining|last|own|black|white|enemy|clean|exposed|stuck|'
       r'blocked|overloaded|overworked|central|kingside|queenside|back-rank|new|poor|lone|entire|big|single|outside|connected|far-advanced|dangerous|castled|uncastled|'
       r'centralized|attacked|unsupported|vulnerable|key|powerful|passive|nice|useful|opposing|well-placed|misplaced|cornered|invading|checking|capturing|more valuable|other|promoted|sleeping|second|first|'
       r'exposed|healthy|crucial|knight\'s|king\'s|queen\'s')
RX_P = re.compile(
    r"(?<![\w<-])(?:(?P<own>" + OWN + r")\s+|(?P<art>" + ART + r")\s+)?(?P<adj>(?:(?:" + ADJ + r")(?:,)?\s+)*)"
    r"(?:(?P<presq>[a-h][1-8])[- ]|(?P<prefile>[a-h])-|(?<=[a-z] )(?P<prefile2>[b-h]) )?(?P<adj2>(?:(?:" + ADJ + r")\s+)*)"
    r"(?P<pc>" + PIECE + r")(?P<pl>s)?(?![\w'-])"
    r"(?P<post>(?:\s*,)?(?:\s+(?:that is|that's|which is|standing|sitting|placed|stuck|still|now|currently|back|over|sat|posted|parked|all alone|there))*\s+(?P<prep>on|at|from|in)\s+(?:the\s+)?(?:square\s+)?(?P<sq>[a-h][1-8])(?![\w-])(?P<sqs>(?:(?:,| and|, and| or)\s+(?:on\s+)?[a-h][1-8](?![\w-]))*)"
    r"|\s+on\s+the\s+(?P<onfile>[a-h])[- ]file)?")

RX_SAN = re.compile(r"(?<![\w<])(?:(?P<no>\d+)\s?(?P<dots>[·…])\s?|(?P<dd>\.\.\.))?(?P<san>(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[KQRBN][a-h][1-8]-[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8](?==[QRBN]))(?:=[QRBN])?|O-O(?:-O)?|0-0(?:-0)?)(?P<suf>[+#]*)[!?]*(?!\w)")
RX_BARE = re.compile(r"(?<![\w<-])(?:(?P<no>\d+)\s?(?P<dots>[·…])\s?|(?P<dd>\.\.\.))?(?P<san>[a-h][1-8])(?P<suf>[+#]*)[!?]*(?![\w-])")

BARE_PRE = re.compile(r"(?:\b(?:play|plays|played|playing|runs into|run into|ran into|running into|walks into|walked into|time for|after|move|with|was|is|like|reply|answer|try|consider|instead|prefer|preferred|and then|then|missed|by|chose|choose|better|best|of|than|or|instead of|push|pushing|by playing|idea|threatening|threatens|threat|met by|follow with|followed by|have|because|why|gives? (?:your |the )?opponent|gives? him|gives? them)\s*[:,]?\s*[\"']?|<M\d+>[,]?\s+(?:and\s+|then\s+)?|^\s*[\"']?|[.:(]\s*)$")
BARE_NOT = re.compile(r"\b(?:on|to|from|at|square|the|pawn|rook|knight|bishop|queen|king|and|control|controls|attack|attacks|defend|defends|cover|covers|guard|guards|square|squares|towards?)\s*$")
BARE_POST = re.compile(r"^\s*(?:,|\.|:|$|\)|-|was\b|is\b|would\b|wins?\b|loses?\b|lets?\b|allows?\b|leaves?\b|weakens?\b|drops?\b|gives?\b|hangs?\b|keeps?\b|and\b|instead\b|followed\b|then\b|threatens?\b|attacks?\b|because\b|also\b|does\b|creates?\b|opens?\b|blocks?\b|develops?\b|forks?\b|hits?\b|pins?\b|skewers?\b|traps?\b|uncovers?\b|discovers?\b|reveals?\b|unveils?\b|carries\b|turned\b|stands\b|obstructs?\b|exposes?\b|kicks?\b|chases?\b|comes\b|has\b|had\b|can\b|could\b|also\b|just\b|simply\b|not\b|nets?\b|picks?\b|costs?\b|spoils?\b|ruins?\b|removes?\b|counts\b|closes?\b|shuts?\b|gets?\b|loosens?\b|takes?\b|to\b|here\b|looks\b|makes\b|defends\b|protects\b|<)")

CONTR = [(r"\bcan't\b", 'cannot'), (r"\bwon't\b", 'will not'), (r"n't\b", ' not'), (r"\b(you|they|we)'re\b", r'\1 are'), (r"\b(you|they|we|i)'ve\b", r'\1 have'),
         (r"\b(you|they|we|i|it|he|she|that|opponent)'ll\b", r'\1 will'), (r"\b(you|they|we|i|he|she|it)'d\b", r'\1 would'), (r"\b(it|that|there|he|she|here|what|nothing|nobody|which|who|where)'s\b", r'\1 is'),
         (r"\bcan not\b", 'cannot'), (r"\bcheck-mate\b", 'checkmate'), (r"\bmate-in-", 'mate in '), (r"\bdouble-attack", 'double attack')]
NUM = {'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10}

class Ent(dict):
    __getattr__ = dict.get

class Tagged:
    def __init__(self, sent, you, played=None, best=None, prior=()):
        self.src, self.you, self.ents, self.prior = sent, you, [], prior
        self.s = self._run(sent, played, best)

    def add(self, kind, **k):
        self.ents.append(Ent(kind=kind, id=len(self.ents), **k)); return f"<{kind}{len(self.ents) - 1}>"

    def side(self, w):
        w = (w or '').lower()
        if w in ('white', "white's", "one of white's"): return True
        if w in ('black', "black's", "one of black's"): return False
        if re.search(r'opponent|enemy|opposing|their|his\b|her\b', w): return not self.you
        if re.search(r'\byour\b|\bmy\b|\bour\b', w): return self.you
        return None

    def _san(self, m):
        g = m.groupdict(); san = g['san'].replace('0', 'O')
        side = None
        if g.get('dots') == '…' or g.get('dd'): side = False
        elif g.get('dots') == '·': side = True
        e = dict(side=side, san=san, chk='+' in g['suf'], mate='#' in g['suf'], text=m.group(0).replace('·', '. ').replace('…', '...'), from_san=True)
        r = re.fullmatch(r'([KQRBN]?)([a-h]?)([1-8]?)([x-]?)([a-h][1-8])(?:=([QRBN]))?', san)
        if san.startswith('O'): e.update(castle='q' if san.count('O') == 3 else 'k', ptype=6)
        else:
            e.update(ptype={'': 1, 'K': 6, 'Q': 5, 'R': 4, 'B': 3, 'N': 2}[r[1]], to=chess.parse_square(r[5]), ff=r[2] or None, fr=r[3] or None, cap=r[4] == 'x' or None,
                     promo={'Q': 5, 'R': 4, 'B': 3, 'N': 2}.get(r[6]))
        return self.add('M', **e)

    def _piece(self, m):
        g = m.groupdict(); adj = ((g['adj'] or '') + ' ' + (g['adj2'] or '')).replace(',', ' ').split()
        owner = self.side(g['own'])
        if owner is None:
            if 'white' in adj: owner = True
            elif 'black' in adj: owner = False
            elif 'enemy' in adj or 'opposing' in adj: owner = not self.you
        sqs = [g['sq'] or g['presq']] if (g['sq'] or g['presq']) else []
        sqs += re.findall(r'[a-h][1-8]', g['sqs'] or '')
        pc = g['pc']
        art = (g['art'] or '').lower()
        n = 2 if art in ('two', 'both') or (g['own'] or '').startswith('both') else 3 if art == 'three' else len(sqs) if len(sqs) > 1 else 1
        f = g['prefile'] or g['prefile2'] or g['onfile']
        if not g['own'] and not art and not adj and not sqs and not f and pc == 'piece' and not g['pl']: pass
        if len(sqs) > 1 and not g['pl']:
            pass
        return self.add('P', ptype=NAME.get(pc), group=pc if pc not in NAME else None, owner=owner, sqs=[chess.parse_square(x) for x in sqs], prep=g['prep'], adj=adj, plural=bool(g['pl']),
                        count=n, file='abcdefgh'.index(f) if f else None, art=art, own=(g['own'] or '').lower(), neg=art == 'no', text=m.group(0).strip())

    def _run(self, s, played, best):
        s = RX_SAN.sub(self._san, s)
        def bare(m):
            pre, post = s0[:m.start()], s0[m.end():]
            strong = m.group('no') or m.group('dd') or m.group('suf')
            if not strong:
                if BARE_NOT.search(pre.lower()): return m.group(0)
                weak = not BARE_PRE.search(re.sub(r'<M\d+>', lambda k: k.group(0), pre.lower().replace('<m', '<M'))) or not BARE_POST.search(post)
                if weak:
                    if re.match(r'[^.;,]{0,25}\bsquare\b', post) or re.match(r'\s*(?:-|pawn|square|and\b|or\b|,? (?:e|d|c)[45]\b)|\s+(?:king|queen|rook|bishop|knight)', post) or re.search(r'\b(?:of|(?<!runs )(?<!run )(?<!ran )(?<!running )(?:protect|defend|guard|cover|control)(?:s|ing|ed)?|into|over|around|onto|via|through|like|as|for the|weak|near|behind|between)\s*$', pre.lower()): return m.group(0)
                    t = self._san(m); self.ents[-1]['weak'] = True; return t
            return self._san(m)
        s0 = s; s = RX_BARE.sub(bare, s)
        s = re.sub(r'(?!<[MPS]\d+>)[A-Z]', lambda m: m.group(0).lower(), s)
        s = re.sub(r'<m(\d+)>', r'<M\1>', s)
        for a, b in CONTR: s = re.sub(a, b, s)
        s = re.sub(r"\b(your|the opponent's|your opponent's|their|white's|black's|the) king's (?:own )?(protection|cover|shelter|safety|shield|defen[cs]es?|position|pawn cover|pawn shield)", r'\2 of \1 king', s)
        s = re.sub(r'\b(is|are|was|were) the (?:only |main |single |one )?(?:piece|one|pieces|ones|unit) (?:that is |which is |that |which )?(?=(?:defend|attack|guard|protect|cover|support|pinn|fork|hold|block|threaten)\w*)', r'\1 ', s)
        s = re.sub(r'\b(?:not (?:a single|one|any) (?:of (?:your|their) )?pieces?|no (?:single )?piece(?: of (?:the same side|yours|theirs|his|your own|either side))?|none of (?:your|their|the) pieces)\b(?= (?:is |are |was )?(?:defend|protect|guard|cover|support|look))', 'nothing', s)
        s = RX_P.sub(lambda m: self._piece(m) + (' ' if m.group(0).endswith(' ') else ''), s)
        s = re.sub(r"(?<![\w<])([a-h][1-8])(?:[- ]square)?(?![\w])", lambda m: self.add('S', sq=chess.parse_square(m.group(1)), text=m.group(1)), s)
        s = re.sub(r"\bthe square (?=<S)", '', s)
        # "your rook stands on f1"
        def on(m):
            e = self.ents[int(m.group(1))]
            if e.sqs or e.neg: return m.group(0)
            e['sqs'] = [self.ents[int(m.group(2))].sq]; e['prep'] = 'on'; e['text'] += ' ' + m.group(0)[m.group(0).index('>') + 1:m.group(0).rindex('<')].strip() + ' ' + self.ents[int(m.group(2))].text; return f'<P{m.group(1)}>'
        s = re.sub(r"<P(\d+)>(?:\s+(?:is|are|was|were|stands?|stood|sits?|sat|remains?|stays?|now|still|currently|standing|sitting|placed|already|there|here))+\s+on\s+<S(\d+)>", on, s)
        s = re.sub(r'\b(takes?|taking|took) (<P\d+>|<S\d+>) (?=into (?:account|consideration))', r'consider \2 ', s)
        s = re.sub(r'<P(\d+)>(?: at once| at the same time| simultaneously)?\s*[,:]\s*(?=<P\d+> and)', lambda m: '' if self.ents[int(m.group(1))].count == 2 and not self.ents[int(m.group(1))].sqs and self.ents[int(m.group(1))].group else m.group(0), s)
        # "left a rook unprotected on g5", "developed your knights to c6 and f5"
        def adj_on(m):
            e = self.ents[int(m.group(1))]
            if e.sqs or e.neg or e.plural: return m.group(0)
            e['sqs'] = [self.ents[int(m.group(3))].sq]; e['prep'] = 'on'; e['text'] += ' on ' + self.ents[int(m.group(3))].text; return f'<P{m.group(1)}> {m.group(2)}'
        s = re.sub(r"<P(\d+)> ((?:completely |totally |simply |just )?(?:unprotected|undefended|unguarded|hanging|loose|trapped|pinned|en prise|without (?:any )?(?:protection|a defender|support))) on <S(\d+)>", adj_on, s)
        def dev(m):
            e = self.ents[int(m.group(2))]; q = [self.ents[int(x)].sq for x in re.findall(r'<S(\d+)>', m.group(3))]
            if e.sqs or e.neg or len(q) > 1 and not e.plural: return m.group(0)
            e['sqs'] = q; e['prep'] = 'on'; e['text'] += ' to ' + ' and '.join(chess.square_name(z) for z in q)
            return f'{m.group(1)}<P{m.group(2)}>'
        if not re.search(r'\b(?:would|could|should|had|if|instead|better|can|will)\b', s):
            for _ in range(3): s = re.sub(r"(\b(?:developed|brought out|brought|placed|put|had moved)\s+(?:<P\d+>\s*(?:,|and)\s*)*)<P(\d+)> (?:out )?(?:to|on|onto) (<S\d+>(?:(?:, | and |, and )<S\d+>)*)(?! with)", dev, s)
        # sides
        s = re.sub(r"\b(?:your opponent|the opponent|opponent|the other side|your rival|they|he|she|the enemy|him|them|the other player)\b(?!')", '<OPP>', s)
        s = re.sub(r"\b(?:you|we|yourself|us|me|i)\b(?!')", '<YOU>', s)
        s = re.sub(r"\bwhite\b(?!')", '<YOU>' if self.you else '<OPP>', s)
        s = re.sub(r"\bblack\b(?!')", '<OPP>' if self.you else '<YOU>', s)
        s = re.sub(r"\bthis move\b|\bthe move you (?:played|chose|made)\b|\byour move\b|\bwhat <YOU> played\b|\bthe move played\b|\bthe played move\b|\byour choice\b", '<PLAYED>', s)
        for k in re.finditer(r'<(YOU|OPP)> (?:has |have |had )?(?:just |simply |now )?(?:leaves?|left|leaving|hangs?|hung) <P(\d+)>', s):
            e = self.ents[int(k.group(2))]
            if e.owner is None: e['owner'] = self.you == (k.group(1) == 'YOU')
        s = self._moves(s)
        return s

    def _moves(self, s):
        E = self.ents
        def ent(t): return E[int(re.search(r'\d+', t).group(0))]
        def subj(t): return self.you if t == '<YOU>' else (not self.you) if t == '<OPP>' else None
        def lastside(pre):
            m = re.findall(r'<(YOU|OPP)>', pre)
            # only if nothing but auxiliaries stands between
            k = re.search(r'<(YOU|OPP)>(?:\s+(?:can|could|will|would|may|might|must|should|have|has|had|to|now|then|just|simply|also|instead|play|plays|played|playing|be|able|threatens?|wants?|is|are|and|not|cannot|try|tries|go|goes|gone|reply|by|answer|immediately|always|did|do|does|still|threatening|going|get|gets|chance|a|the|next|here|first|safely|even|with|moves?|moving|puts?|brings?|push(?:es)?|slides?|jumps?|decides?|respond|attack with|develop|time|for|continues?|continuing|probably|likely|starts?|starting|possibility|of|option|idea|chance|chooses?|respond|responds|in))*\s*$', pre)
            return (self.you if k.group(1) == 'YOU' else not self.you) if k else None
        ADV = r'(?:\s+(?:from(?= (?:tak|captur|grabb))|gets|get|got|getting|being|been|now|then|just|simply|also|can|could|will|would|may|might|must|should|have|has|be|to|immediately|always|safely|directly|here|back|already|next|only|still|cannot|not|never|is|are|was|able|threatens|wants|going|free|first|even|about))*'
        CAP = r'(?:takes?|taking|took|taken|captures?|capturing|captured|grabs?|grabbing|grabbed|snaps? off|recaptures?|recapturing|eats?|removes?|removing|snatch(?:es|ing)?|chops?)'
        def owner_or(p, pre, base=None):
            o = p.owner if p.owner is not None else base
            return o if o is not None else lastside(pre)
        # "take your bishop with cxd5"
        def f_withm(m):
            t, w = ent(m.group('t')), ent(m.group('w'))
            if t.kind != 'P' or t.neg or not t.ptype or w.capt: return m.group(0)
            w['capt'] = t.ptype; w['cap'] = True
            if t.owner is not None and w.side is None: w['side'] = not t.owner
            return f"{m.group('w')} capturing {m.group('t')}"
        s = re.sub(r'\b' + CAP + r'\s+(?P<t><P\d+>)\s+(?:with|by|by playing)\s+(?P<w><M\d+>)', f_withm, s)
        # "<P> gives check on <S>"
        s = re.sub(r'(<P\d+>)((?:\s+(?:can|could|will|now|then|also|would))*)\s+(?:gives?|giving|give|delivers?)\s+(?:a )?check\s+on\s+(<S\d+>)', lambda m: f'{m.group(1)}{m.group(2)} goes to {m.group(3)} with check', s)
        # "taking <P/S> with <P>"
        def f_with(m):
            t, w = ent(m.group('t')), ent(m.group('w'))
            side = owner_or(w, m.string[:m.start()])
            to = t.sq if t.kind == 'S' else (t.sqs[0] if t.sqs else None)
            fr = w.sqs[0] if w.sqs else None
            tt = t.ptype if t.kind == 'P' else None
            if t.kind == 'P' and t.owner is not None and side is None: side = not t.owner
            return self.add('M', side=side, ptype=w.ptype, fro=fr, file=w.file, to=to, cap=True, capt=tt, capg=t.group, capowner=t.owner, neg=bool(re.search(r'\b(?:not|cannot|never)\b', m.group(0))), text=m.group('raw') or '')
        s = re.sub(r'(?P<raw>\b' + CAP + r'(?:\s+(?:back|on))*\s+(?P<t><[PS]\d+>)(?:\s+for free)?\s+(?:with|using)\s+(?P<w><P\d+>))', f_with, s)
        # "<P> can be taken by <P>"
        def f_by(m):
            t, w = ent(m.group('t')), ent(m.group('w')); side = owner_or(w, '')
            if side is None and t.owner is not None: side = not t.owner
            neg = bool(re.search(r'\b(?:not|cannot|never)\b', m.group(0)))
            return self.add('M', side=side, ptype=w.ptype, fro=w.sqs[0] if w.sqs else None, file=w.file, to=t.sqs[0] if t.sqs else None, cap=True, capt=t.ptype, capg=t.group, capowner=t.owner, neg=neg, text=m.group(0), words=True)
        s = re.sub(r'(?P<t><P\d+>)' + ADV + r'\s+(?:taken|captured|grabbed|recaptured)\s+(?:for free )?by\s+(?P<w><P\d+>)', f_by, s)
        # "<P> takes <P/S>"
        def f_takes(m):
            w, t = ent(m.group('w')), ent(m.group('t'))
            if w.neg: return m.group(0)
            side = owner_or(w, '')
            if t.kind == 'P' and t.owner is not None and side is None: side = not t.owner
            to = t.sq if t.kind == 'S' else (t.sqs[0] if t.sqs else None)
            if t.kind == 'P' and t.group == 'piece' and not t.sqs: return m.group(0)
            neg = bool(re.search(r'\b(?:not|cannot|never)\b', m.group(0)))
            free = ' for free' if re.search('for free|for nothing', m.group(0)) else ''
            return self.add('M', side=side, ptype=w.ptype, fro=w.sqs[0] if w.sqs else None, file=w.file, to=to, cap=True, capt=t.ptype if t.kind == 'P' else None, capowner=t.owner if t.kind == 'P' else None, neg=neg, text=m.group(0),
                            words=True) + free
        s = re.sub(r'(?P<w><P\d+>)' + ADV + r'\s+' + CAP + r'(?:\s+(?:back|on))*\s+(?P<t><[PS]\d+>)(?: for free| for nothing)?', f_takes, s)
        # "<P>(from S) to <S>", "moves <P> to <S>", "<P> goes to <S>"
        VB = r'(?:\s*,?\s*(?:now|then|just|simply|also|can|could|will|would|may|might|must|should|cannot|be|had to|has to|needs to|to|back|away|out|over|up|forward|down|straight|in|moved|moves|moving|move|goes|go|going|went|or|jumps?|jumping|hops?|hopping|steps?|stepping|retreats?|retreating|slides?|sliding|comes?|coming|lands?|landing|drops? back|swings?|advances?|advancing|pushed|pushes|push|runs?|heads?|heading|travels?|brought|placed|played|developed|all the way|enters?|dives?|drops?|lifts?|marches))*'
        def f_to(m):
            w, t = ent(m.group('w')), ent(m.group('t'))
            if w.neg or w.plural: return m.group(0)
            side = owner_or(w, m.string[:m.start()])
            neg = bool(re.search(r'\b(?:cannot|not)\b', m.group(0)))
            fro = w.sqs[0] if w.sqs else E[int(m.group('fr'))].sq if m.group('fr') else None
            return self.add('M', side=side, ptype=w.ptype, group=w.group, fro=fro, file=w.file, to=t.sq, text=m.group(0), neg=neg, words=True, art=w.art, own=w.own)
        s = re.sub(r'(?P<w><P\d+>)(?:' + VB + r'\s+from\s+<S(?P<fr>\d+)>)?' + VB + r'\s+(?:to|onto|into|on|with check to)\s+(?P<t><S\d+>)', f_to, s)
        # developing/putting X on S already matched by RX_P as "piece on sq"; turn it into a move after a placing verb
        def f_put(m):
            w = ent(m.group('w'))
            if w.prep != 'on' or len(w.sqs) != 1: return m.group(0)
            side = owner_or(w, m.string[:m.start()])
            return self.add('M', side=side, ptype=w.ptype, file=None, to=w.sqs[0], text=m.group(0), words=True)
        s = re.sub(r'\b(?:putting|put|puts|placing|places?|plac(?:e|ing)|parks?|plants?|planting|landing)\s+(?P<w><P\d+>)', f_put, s)
        # castling
        def f_castle(m):
            t = m.group(0); fl = 'q' if re.search('queen|long', t) else 'k' if re.search('king|short', t) else '?'
            return self.add('M', side=lastside(m.string[:m.start()]), castle=fl, ptype=6, text=t, words=True, bareword=fl == '?')
        s = re.sub(r"(?<!right to )(?<!cannot )(?<!not )(?<!longer )(?<!able to )(?<!before )\b(?:castl(?:e|es|ed|ing)(?:\s+(?:on the\s+)?(?:kingside|king side|queenside|queen side|short|long))|(?:kingside|queenside|short|long) castl(?:es?|ing))\b", f_castle, s)
        # "<YOU> can take <P>" / "take on S": capture with unknown piece
        def f_take(m):
            t = ent(m.group('t')); pre = m.string[:m.start()]; side = lastside(pre)
            if t.kind == 'P' and (t.neg or (not t.sqs and t.group)): return m.group(0)
            if t.kind == 'P' and side is None and t.owner is not None: side = not t.owner
            k = re.search(r'<M(\d+)>(?:,?\s+(?:simply|just|also|even|then|now|and|which|thereby|so))*\s+$', pre)
            if k and t.kind == 'P' and re.match(r'grab|snatch|eat', m.group(0)): return 'wins ' + m.group('t') + (m.group('free') or '')
            if k and E[int(k.group(1))].cap and t.kind == 'P':
                if False: return 'wins ' + m.group('t') + (m.group('free') or '')
                E[int(k.group(1))]['capt'] = t.ptype; return 'capturing ' + m.group('t') + (m.group('free') or '')
            to = t.sq if t.kind == 'S' else (t.sqs[0] if t.sqs else None)
            free = ' for free' if m.group('free') else ''
            neg = bool(re.search(r'\b(?:not|cannot|never)\s*(?:\w+\s+)?$', pre))
            return self.add('M', side=side, to=to, cap=True, capt=t.ptype if t.kind == 'P' else None, capowner=t.owner if t.kind == 'P' else None, text=m.group(0), words=True, neg=neg, adj=t.adj) + free
        s = re.sub(r'\b' + CAP + r'(?:\s+(?:back|on))*\s+(?P<t><[PS]\d+>)(?P<free>\s+for free| for nothing)?', f_take, s)
        # "takes it (with the bishop)": the last piece named, on its square
        def f_it(m):
            pre = m.string[:m.start()]; side = lastside(pre); ids = [int(x) for x in re.findall(r'<[PM](\d+)>', pre)]
            if m.group('subj'): side = E[int(m.group('subj'))].owner; ids = ids or []
            src = [E[i] for i in ids[::-1]] + list(self.prior)[::-1]
            if m.group('subj'): src = [z for z in src if z.id != int(m.group('subj'))]
            w = E[int(m.group('w'))] if m.group('w') else E[int(m.group('subj'))] if m.group('subj') else None
            if w is not None and w.owner is not None: side = w.owner
            ts = [z for z in src if (z.kind == 'M' and z.to is not None and (side is None or z.side != side)) or (z.kind == 'P' and z.sqs and z.prep != 'from' and (z.owner is None or z.owner != side))][:3]
            if not ts: return m.group(0)
            if side is None and ts[0].owner is not None: side = not ts[0].owner
            return self.add('M', side=side, ptype=w.ptype if w else None, fro=w.sqs[0] if w and w.sqs else None, file=w.file if w else None, tos=[z.to if z.kind == 'M' else z.sqs[0] for z in ts], cap=True,
                            text=m.group(0), words=True, neg=bool(re.search(r'\b(?:cannot|not|never)\b', pre[-14:] + m.group(0)))) + (' for free' if m.group('free') else '')
        s = re.sub(r'(?:<P(?P<subj>\d+)>(?:\s+(?:can|could|will|would|just|simply|then|now|also))*\s+)?\b(?:takes?|took|captures?|captured|recaptures?|grabs?|taking|capturing) (?:it|that knight|that bishop)\b(?! away)(?:\s+with\s+<P(?P<w>\d+)>)?(?P<free> for free| for nothing)?', f_it, s)
        # pronouns used as subjects
        s = re.sub(r"\b(?:it|this|that|which|the move|that move|the capture|the reply|doing so|these|those)(?=\s+(?!<)\w)", '<IT>', s)
        s = re.sub(r"\b(?:hits|attacks|forks|pins|wins|defends|protects|taking|takes|capture|capturing|win|save|saves|protect|defend|trap|traps|attack|with|by|on|against|leaves|of|loses|losing|lose) (it|that|this)\b", lambda m: m.group(0)[:-len(m.group(1))] + '<IT>', s)
        return s

if __name__ == '__main__':
    import sys
    for x in sentences(' '.join(sys.argv[1:])):
        t = Tagged(x, True); print(t.s)
        for e in t.ents: print('  ', dict(e))
