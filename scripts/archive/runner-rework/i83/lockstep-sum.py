# I83 bar 2: sums one core-lockstep run (FOLLOW=1 CORP=1 TIMES=1) by the brief's classes: deals with a change, changed
# steps by side and kind, Corp steps whose moved columns include the reply's (through the reply sample) and the rest,
# picks moved, human files. Usage: python3 lockstep-sum.py <dir with out/>
import json, glob, collections, sys
rows = []
for f in glob.glob(sys.argv[1] + '/out/**/*.txt', recursive=True):
    for l in open(f, errors='ignore').read().split('\n'):
        i = l.find('{"kind"')
        if i >= 0:
            try: rows.append(json.loads(l[i:]))
            except Exception: pass
deals = [r for r in rows if r['kind'] == 'deal']
hum = [r for r in rows if r['kind'] == 'human']
errs = [r for r in rows if r['kind'] == 'error']
ch = [(r, c) for r in deals for c in (r.get('changed') or [])]
print(f"deals {len(deals)} (with a changed step {sum(1 for r in deals if r.get('changed'))}), errors {len(errs)}")
by = collections.Counter(f"{c['side']}:{c['kind']}" for _, c in ch)
moved = collections.Counter(f"{c['side']}:{c['kind']}" for _, c in ch if 'pick' in c['cols'])
for k in sorted(by): print(f"  {k:14} changed {by[k]:5}  pick moved {moved[k]:4}")
corp = [c for _, c in ch if c['side'] == 'corp']
viaReply = [c for c in corp if 'reply' in c['cols']]
other = [c for c in corp if 'reply' not in c['cols']]
print(f"Corp steps: {len(corp)}; with the reply's column {len(viaReply)} (picks moved {sum('pick' in c['cols'] for c in viaReply)}); without {len(other)} (picks moved {sum('pick' in c['cols'] for c in other)}), their columns: {dict(collections.Counter(','.join(c['cols']) for c in other))}")
print(f"human files {len(hum)}: differing decisions {sum(r.get('diffs', 0) for r in hum)} (Corp {sum(r.get('diffsSide', {}).get('corp', 0) for r in hum)}, Runner {sum(r.get('diffsSide', {}).get('runner', 0) for r in hum)})")
