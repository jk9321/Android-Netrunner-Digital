# Summary of departures.ts rows: actual vs uniform, by who played the Corp and where the card went (T1 mulligans left out)
import sys, json, collections
rows = [json.loads(l) for f in sys.argv[1:] for l in open(f) if l.strip()]
rows = [r for r in rows if r['turn'] > 1]
groups = collections.defaultdict(list)
for r in rows:
    groups[(r['corpBy'], r['place'])].append(r)
    groups[(r['corpBy'], 'ALL')].append(r)
def m(xs): return sum(xs) / len(xs) if xs else float('nan')
print('corpBy place | n | agenda left: actual vs uniform over the HQ cards that fit | with a seen card that fits: n, a seen card left actual vs uniform | with a seen agenda that fits: n, a seen agenda left actual vs uniform')
for k in sorted(groups):
    R = groups[k]
    S = [r for r in R if r['seenCould'] > 0]
    SA = [r for r in R if r['seenCouldAgendas'] > 0]
    print(f"{k[0]:5} {k[1]:11} | {len(R):3} | {m([r['agenda'] for r in R]):.2f} vs {m([r['couldAgendas']/r['could'] for r in R]):.2f} | {len(S):3}, {m([r['wasSeen'] for r in S]):.2f} vs {m([r['seenCould']/r['could'] for r in S]):.2f} | {len(SA):3}, {m([r['wasSeen'] and r['agenda'] for r in SA]):.2f} vs {m([r['seenCouldAgendas']/r['could'] for r in SA]):.2f}")
