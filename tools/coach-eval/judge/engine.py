"""Stockfish with a disk cache. One process, one thread; a file lock keeps two judge runs from searching at the same time."""
import chess, chess.engine, sqlite3, json, os, fcntl, atexit
HERE = os.path.dirname(os.path.abspath(__file__))
DEPTH = 18
MATE = 100000

class Engine:
    def __init__(self, path='/usr/games/stockfish', cache=None):
        self.path = path
        self.db = sqlite3.connect(cache or os.path.join(HERE, 'cache.sqlite'), timeout=60)
        self.db.execute('create table if not exists c(k text primary key, v text)')
        self.eng = None
        self.lock = open(os.path.join(HERE, 'engine.lock'), 'w')
        self.searches = 0
        atexit.register(self.close)

    def close(self):
        if self.eng:
            try: self.eng.quit()
            except Exception: pass
            self.eng = None

    def _start(self):
        self.eng = chess.engine.SimpleEngine.popen_uci(self.path)
        self.eng.configure({'Threads': 1, 'Hash': 128})

    def analyse(self, board, multipv=1, moves=None, depth=DEPTH):
        """-> list of {'cp': score for the side to move (mates are +-(MATE-n)), 'mate': n or None, 'pv': [uci]} best first."""
        if board.is_game_over():
            if board.is_checkmate(): return [{'cp': -MATE, 'mate': 0, 'pv': []}]
            return [{'cp': 0, 'mate': None, 'pv': []}]
        fen = ' '.join(board.fen().split()[:5])
        mv = sorted(m.uci() for m in moves) if moves else []
        k = f"{fen}|{multipv}|{depth}|{','.join(mv)}"
        for q in range(multipv, 4):   # a wider search of the same position also answers a narrower question
            r = self.db.execute('select v from c where k=?', (f"{fen}|{q}|{depth}|{','.join(mv)}",)).fetchone()
            if r: return json.loads(r[0])
        for attempt in (0, 1):
            if not self.eng: self._start()
            fcntl.flock(self.lock, fcntl.LOCK_EX)
            try:
                b = chess.Board(board.fen())
                info = self.eng.analyse(b, chess.engine.Limit(depth=depth, time=12), multipv=multipv,
                                        root_moves=[chess.Move.from_uci(m) for m in mv] or None)
                break
            except chess.engine.EngineError:
                self.eng = None
                if attempt: raise
            finally:
                fcntl.flock(self.lock, fcntl.LOCK_UN)
        self.searches += 1
        out = []
        for i in info:
            if 'score' not in i: continue
            s = i['score'].pov(board.turn)
            out.append({'cp': s.score(mate_score=MATE), 'mate': s.mate(), 'pv': [m.uci() for m in i.get('pv', [])]})
        self.db.execute('insert or replace into c values(?,?)', (k, json.dumps(out)))
        self.db.commit()
        return out
