"""Blind files for readers, and their grades counted.

python3 blind.py reasons <cases.json> <old.jsonl> <new.jsonl> <dir> [parts]   A/B files, RUBRIC.md
python3 blind.py claims  <cases.json> <old scored.jsonl> <new scored.jsonl> <dir>   judge output, RUBRIC.md
python3 blind.py live    <cases.json> <old.jsonl> <new.jsonl> <dir>           A/B files, RUBRIC_LIVE.md
python3 blind.py score   <cases.json> <dir>                                   counts every grades_*.json

Give readers the dir's reading/ folder and the rubric only. key/ says which text is which.
"""
import collections as C, glob, json, os, random, re, sys

SAMPLE = 70  # claims the judge accepted, per version, read as well: it can miss a false one

def lines(f): return [json.loads(l) for l in open(f) if l.strip()]
def load(f): return json.load(open(f))
def dump(o, f): os.makedirs(os.path.dirname(f), exist_ok=True); json.dump(o, open(f, 'w'), indent=1, ensure_ascii=False)

def context(c, kind='explain'):
    d = dict(fen_before=c['fen'], side_to_move='white' if c['fen'].split()[1] == 'w' else 'black',
             opponent_last_move=(c.get('previous') or {}).get('san'), best=c['best_san'], line_after_best=' '.join(c['best_pv']))
    if kind != 'hint':  # a hint is shown before the move, so its reader must not see the move either
        d.update(played=c['san'], line_after_played=' '.join([c['san']] + c['reply_pv']),
                 centipawns_for_player_before=c['mover_cp_before'], after_played=c['mover_cp_after'])
    return d

def pairs(cases, old, new, out, name, parts):
    cs = {c['id']: c for c in load(cases)}
    t = {v: {(r['id'], r['kind']): r for r in lines(f)} for v, f in (('old', old), ('new', new))}
    ids = sorted(set(t['old']) & set(t['new']) & {(i, k) for i in cs for k in ('explain', 'hint', 'followup')})
    bad = [v for v in t for i in ids if not t[v][i]['text'].strip()]
    if bad: sys.exit(f'empty answers: {dict(C.Counter(bad))}. Fix the run first; do not have them graded.')
    random.shuffle(ids); key, rows = [], []
    for n, i in enumerate(ids):
        a, b = random.sample(['old', 'new'], 2)
        key.append(dict(n=n, case=i[0], kind=i[1], A=a, B=b))
        rows.append(dict(n=n, kind=i[1], **context(cs[i[0]], i[1]), question=t['old'][i].get('question'), A=t[a][i]['text'], B=t[b][i]['text']))
    dump(key, f'{out}/key/{name}.json')
    for p in range(parts): dump(rows[p::parts], f'{out}/reading/{name}_{p}.json')
    print(len(rows), 'pairs')

def claims(cases, old, new, out):
    cs = {c['id']: c for c in load(cases)}; pool, total = [], {}
    for v, f in (('old', old), ('new', new)):
        qs = [(v, r, q) for r in lines(f) for q in r['claims']]
        flagged = [q for q in qs if q[2]['verdict'] != 'TRUE']; ok = [q for q in qs if q[2]['verdict'] == 'TRUE']
        total[v] = dict(claims=len(qs), flagged=len(flagged)); pool += flagged + random.sample(ok, min(SAMPLE, len(ok)))
    random.shuffle(pool)
    dump(dict(total=total, items=[dict(n=n, version=v, case=r['id'], judge=q['verdict']) for n, (v, r, q) in enumerate(pool)]), f'{out}/key/claims.json')
    rows = [dict(n=n, **context(cs[r['id']]), full_text=r['text'], sentence=q.get('sentence'), claim=q['quote']) for n, (v, r, q) in enumerate(pool)]
    for p in (0, 1): dump(rows[p::2], f'{out}/reading/claims_{p}.json')
    print(total, len(rows), 'to read')

def score(cases, out):
    cs = {c['id']: c for c in load(cases)}
    grades = lambda name: [g for f in sorted(glob.glob(f'{out}/reading/grades_{name}_[0-9]*.json')) for g in load(f)]
    for name in ('reasons', 'live'):
        if not (g := grades(name)): continue
        key = {k['n']: k for k in load(f'{out}/key/{name}.json')}
        rows = [(key[r['n']], {key[r['n']][s]: r[s] for s in 'AB'}, 'same' if r['better'] == 'same' else key[r['n']][r['better']]) for r in g]
        groups = C.defaultdict(list)
        for k, r, b in rows:
            groups['all ' + k['kind']].append((r, b))
            if name == 'reasons': groups[cs[k['case']]['classification']].append((r, b))
        for label, rs in sorted(groups.items()):
            print(label, len(rs), 'better', dict(C.Counter(b for _, b in rs)))
            for v in ('old', 'new'):
                x = [r[v] for r, _ in rs]
                if name == 'live': print('  ', v, 'false sentences', sum(q['false'] for q in x), 'texts with one', sum(q['false'] > 0 for q in x), 'reason', dict(C.Counter(q['reason'] for q in x)))
                else: print('  ', v, dict(C.Counter(x)))
    if g := grades('claims'):
        key = load(f'{out}/key/claims.json'); by = {k['n']: k for k in key['items']}
        for v in ('old', 'new'):
            for flagged in (True, False):
                x = [r['grade'] for r in g if by[r['n']]['version'] == v and (by[r['n']]['judge'] != 'TRUE') == flagged]
                print(v, 'flagged by the judge' if flagged else 'sample of the accepted', dict(C.Counter(x)))
            own = [(by[r['n']]['judge'] == 'TRUE', r['grade'] == 'false') for r in g if by[r['n']]['version'] == v]
            wrong, missed, read = sum(f and not ok for ok, f in own), sum(f and ok for ok, f in own), sum(ok for ok, _ in own)
            n, accepted = key['total'][v]['claims'], key['total'][v]['claims'] - key['total'][v]['flagged']
            print(v, f"found by the judge {wrong} of {n} = {1000 * wrong / n:.1f} per 1,000: a floor, not the rate")
            if read:  # most accepted claims go unread, so the misses in the sample stand for the rest
                draws = sorted(random.betavariate(missed + .5, read - missed + .5) for _ in range(20000))
                est = [1000 * (wrong + accepted * p) / n for p in (missed / read, draws[500], draws[-500])]
                print(v, 'estimated rate {:.0f} per 1,000 (95%: {:.0f} to {:.0f})'.format(*est), f'from {missed} missed in {read}')

if __name__ == '__main__':
    random.seed(int(os.environ.get('SEED', '1'))); mode, a = sys.argv[1], sys.argv[2:]
    if mode == 'reasons': pairs(*a[:4], 'reasons', int(a[4]) if len(a) > 4 else 5)
    elif mode == 'live': pairs(*a[:4], 'live', 2)
    elif mode == 'claims': claims(*a[:4])
    elif mode == 'score': score(*a[:2])
    else: sys.exit(__doc__)
