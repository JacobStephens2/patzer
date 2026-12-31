"""usage: summary.py scored.jsonl [more.jsonl ...] outdir   -> summary.txt, summary.json, false_claims.txt, unparsed.txt"""
import json, sys, os, random
from collections import defaultdict, Counter
def wilson(k, n, z=1.96):
    if not n: return (0, 0)
    p = k / n; d = 1 + z * z / n; c = p + z * z / (2 * n); r = z * ((p * (1 - p) + z * z / (4 * n)) / n) ** .5
    return (max(0, (c - r) / d), min(1, (c + r) / d))
def boot(rows, f, B=1000):
    """Interval over texts, because claims inside one text are not independent."""
    rnd = random.Random(1); v = sorted(f([rows[rnd.randrange(len(rows))] for _ in rows]) for _ in range(B)); return v[int(.025 * B)], v[int(.975 * B) - 1]
def pc(k, n):
    a, b = wilson(k, n); return f'{100 * k / n:5.1f}% ({100 * a:.1f}-{100 * b:.1f}, {k}/{n})' if n else 'n/a'
def block(name, xs):
    out = [f'== {name}: {len(xs)} texts']; J = {'texts': len(xs)}
    ok = [x for x in xs if not x.get('skipped') and not x.get('error')]
    if len(ok) < len(xs): out.append(f'   NOT SCORED: {len(xs) - len(ok)} ' + str(dict(Counter(x.get("skipped") or 'crash: ' + str(x.get("error")) for x in xs if x not in ok))))
    if not ok: return out, J
    rows = [(len(x['claims']), sum(c['verdict'] == 'FALSE' for c in x['claims']), sum(c['verdict'] == 'UNDECIDABLE' for c in x['claims'])) for x in ok]
    n, f, u = map(sum, zip(*rows))
    r1 = lambda r: 1000 * sum(z[1] for z in r) / max(1, sum(z[0] for z in r)); r2 = lambda r: 100 * sum(z[1] for z in r) / len(r)
    b1, b2 = boot(rows, r1), boot(rows, r2); k = sum(z[1] > 0 for z in rows)
    out += [f'   claims {n}, false {f}, undecidable {u} ({100 * u / max(1, n):.1f}%)', f'   false per 1,000 claims   {r1(rows):.1f} ({b1[0]:.1f}-{b1[1]:.1f})', f'   false per 100 texts      {r2(rows):.1f} ({b2[0]:.1f}-{b2[1]:.1f})', f'   texts with a false claim {pc(k, len(ok))}']
    ns = sum(len({c['sent'] for c in x['claims']}) for x in ok) + sum(len(x['unparsed']) for x in ok); un = sum(len(x['unparsed']) for x in ok); pa = sum(len(x['partial']) for x in ok)
    ad = sum(len(x.get('advice') or []) for x in ok); out.append(f'   general advice sentences {ad} (not claims about the board; left out of the rates below)')
    out.append(f'   unparsed chess sentences {pc(un, ns)}; sentences with a chess verb left unread {pc(pa, ns)}')
    rs = [x['reason'] for x in ok if x.get('reason')]
    c = sum(r['concrete'] == 'yes' for r in rs); y = sum(r['correct'] == 'yes' for r in rs); q = sum(r['correct'] == 'unsure' for r in rs)
    out += [f'   concrete reason          {pc(c, len(rs))}', f'   correct concrete reason  {pc(y, len(rs))}; unsure {pc(q, len(rs))}']
    if rs and rs[0].get('best'):
        for f, name in (('best', 'best-matching cause anywhere'), ('leading', 'leading cause')):
            k = Counter(r[f] for r in rs); out.append(f'   {name}:'); J[f] = dict(k)
            for z, lab in (('main', 'correct (the main event)'), ('minor', 'true but minor'), ('wrong', 'wrong'), ('unsure', 'undecided'), ('none', 'none named')): out.append(f'      {lab:26}{pc(k[z], len(rs))}')
    J.update(claims=n, false=f, undecidable=u, false_per_1000=r1(rows), false_per_1000_ci=b1, false_per_100_texts=r2(rows), false_per_100_texts_ci=b2, texts_with_false=k, unparsed=un, partial=pa, sentences=ns, reasons=len(rs), concrete=c, correct=y, unsure=q)
    return out, J
def main():
    xs = [json.loads(l) for p in sys.argv[1:-1] for l in open(p) if l.strip()]; d = sys.argv[-1]; os.makedirs(d, exist_ok=True)
    G = defaultdict(list)
    for x in xs: G[(x.get('version') or '-', x.get('kind') or '-')].append(x)
    L, J = [], {}
    for v in sorted({k[0] for k in G}):
        a, j = block(f'version {v}, all kinds', [x for k, z in G.items() if k[0] == v for x in z]); L += a; J[v] = {'all': j}
        for k in sorted(G):
            if k[0] == v: a, j = block(f'version {v}, {k[1]}', G[k]); L += a; J[v][k[1]] = j
    T = defaultdict(Counter)
    for x in xs:
        for c in x['claims']: T[c['type']][c['verdict']] += 1
    L.append('== by claim type (true / false / undecidable)'); L += [f"   {t:18}{c['TRUE']:6}{c['FALSE']:6}{c['UNDECIDABLE']:6}" for t, c in sorted(T.items())]
    L.append('Intervals are 95%: Wilson for shares, bootstrap over texts for claim rates.')
    open(f'{d}/summary.txt', 'w').write('\n'.join(L) + '\n'); json.dump(J, open(f'{d}/summary.json', 'w'), indent=1); print('\n'.join(L))
    with open(f'{d}/false_claims.txt', 'w') as o:
        for x in xs:
            for c in x['claims']:
                if c['verdict'] == 'FALSE': o.write(f"[{x.get('version') or '-'}/{x.get('kind')}] {x['id']}  {x.get('fen', '')}  played {x.get('san')}\n  text : {c['sentence']}\n  claim: {c['type']}: {c['quote']}\n  proof: {c['proof']}\n\n")
    with open(f'{d}/unparsed.txt', 'w') as o:
        for x in xs:
            for s in x.get('advice') or []: o.write(f"{x['id']}\tADVICE\t{s}\n")
            for s in x['unparsed']: o.write(f"{x['id']}\tNO CLAIM\t{s}\n")
            for p in x.get('partial') or []: o.write(f"{x['id']}\tUNREAD {','.join(p['words'])}\t{p['sentence']}\n")
    with open(f'{d}/reasons.txt', 'w') as o:
        for x in xs:
            r = x.get('reason')
            if r: o.write(f"{x['id']}  best={r.get('best')} leading={r.get('leading')}\n  text : {x['text']}\n  best : {r['proof']}\n  lead : {r.get('leading_proof')}\n  main : {r['main']} (loss {r['loss_cp']} cp)\n\n")
main()
