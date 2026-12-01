import sys,json,collections
rows=[json.loads(l) for f in sys.argv[1:] for l in open(f) if l.strip()]
rows=[r for r in rows if 'size' in r]
for bound in ['hq','grip']:
  R=[r for r in rows if r['bound']==bound and r['listed']>0]
  A=[r for r in rows if r['bound']==bound]
  if not A: continue
  n=len(R)
  def c(f): return sum(1 for r in R if f(r))
  print(f"== {bound}: turn starts {len(A)}, with a seen list {n}, games {len(set(r['game'] for r in A))}")
  print(f"  bug: today 0 and true>=2: {c(lambda r:r['today']==0 and r['trueSeen']>=2)};  (a) 0 and true>=2: {c(lambda r:r['aSure']==0 and r['trueSeen']>=2)};  (b) <0.5 and true>=2: {c(lambda r:r['bExp']<0.5 and r['trueSeen']>=2)}")
  print(f"  today < true: {c(lambda r:r['today']<r['trueSeen'])}; (a) < true: {c(lambda r:r['aSure']<r['trueSeen'])}; (a) > today: {c(lambda r:r['aSure']>r['today'])}")
  print(f"  mean seen-list {sum(r['listed'] for r in R)/max(n,1):.2f}, true {sum(r['trueSeen'] for r in R)/max(n,1):.2f}, today {sum(r['today'] for r in R)/max(n,1):.2f}, (a) {sum(r['aSure'] for r in R)/max(n,1):.2f}, (b) {sum(r['bExp'] for r in R)/max(n,1):.2f}")
  print(f"  SOUNDNESS today>true: {c(lambda r:r['today']>r['trueSeen'])}; (a)>true: {c(lambda r:r['aSure']>r['trueSeen'])}; (a)<today: {c(lambda r:r['aSure']<r['today'])}; (a) agendas>true agendas seen? n/a")
  print(f"  (b) |err| mean {sum(abs(r['bExp']-r['trueSeen']) for r in R)/max(n,1):.2f}; (b) over true by >=1: {c(lambda r:r['bExp']-r['trueSeen']>=1)}, under by >=1: {c(lambda r:r['trueSeen']-r['bExp']>=1)}")
  if bound=='hq':
    O=[r for r in R if 'oddsToday' in r]
    if O:
      e=lambda k: sum(abs(r[k]-r['oddsTrue']) for r in O)/len(O)
      print(f"  agenda odds vs truth, mean |err|: today {e('oddsToday'):.3f}, (a) {e('oddsA'):.3f}, (b) {e('oddsB'):.3f}; mean odds today {sum(r['oddsToday'] for r in O)/len(O):.3f} (a) {sum(r['oddsA'] for r in O)/len(O):.3f} (b) {sum(r['oddsB'] for r in O)/len(O):.3f} true {sum(r['oddsTrue'] for r in O)/len(O):.3f}")
  P=[r for r in A if 'pickA' in r]
  if P:
    print(f"  counterfactual picks asked {len(P)}: fresh pick==played {sum(1 for r in P if r.get('played')==r['pick'])}; (a) changes pick {sum(1 for r in P if r['pickA']!=r['pick'])}, (b) {sum(1 for r in P if r['pickB']!=r['pick'])}")
    for r in P:
      if r['pickA']!=r['pick'] or r['pickB']!=r['pick']: print('   ',r['game'],'T',r['turn'],'today',r['today'],'a',r['aSure'],'b',r['bExp'],'true',r['trueSeen'],'|',r['pick'],'->',r['pickA'],'/',r['pickB'])
