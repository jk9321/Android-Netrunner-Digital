import json,sys,glob,math,collections as K
R=[];S=K.Counter()
for f in glob.glob(sys.argv[1],recursive=True):
  for l in open(f):
    r=json.loads(l)
    if 'stat' in r:S.update(r['stat'])
    else:R.append(r)
# NINE=only / NINE=out: boards whose guessed ice does something at its rez, alone or left out (a true board with two guesses is filed by its first)
NINE={'30055','33043','33060','33108','33117','34034','34127','35041','35079'}
import os
w=os.environ.get('NINE')
if w:R=[r for r in R if (r['code'] in NINE)==(w=='only')]
print(dict(S))
FORMS=[f for f in 'GA' if R and f in R[0]['arms']]
def se(X,f):
  g=K.defaultdict(float)
  for r in X:g[r['g']]+=f(r)
  n=len(X);m=sum(g.values())/n;c=K.Counter(r['g'] for r in X)
  return m,2*math.sqrt(sum((v-m*c[k])**2 for k,v in g.items()))/n
for s in ['true','L1','L2','L3','L4','L5']:
  X=[r for r in R if r['set']==s]
  if len(X)<2:print(s,len(X));continue
  print(s,'boards',len(X),'games',len({r['g'] for r in X}),'illegal',{f:sum(r['arms'][f]['illegal'] for r in X) for f in FORMS})
  for f in ['off',*FORMS]:
    a=[r['arms'][f] for r in X];n=len(a)
    d='' if f=='off' else ' '.join(f"{k} {'%+.3f ± %.3f'%se(X,lambda r:r['arms'][f][k]-r['arms']['off'][k])}" for k in ('pts','dead','cr','grip'))
    df=sum(any(r['arms'][f][k]!=r['arms']['off'][k] for k in('runs','pts','cr','grip','rig','dead')) for r in X)
    on=[o for x in a for o in x['on']]
    print(f"  {f:4s} at {sum(x['at'] for x in a):4d} runs {sum(len(x['runs']) for x in a):4d} dead {sum(x['dead'] for x in a):3d} pts {sum(x['pts'] for x in a)/n:.3f} differ {df:4d} | {d} | begun on a guess {len(on)} left {sum(o['left'] for o in on)} left+jacked {sum(o['left'] and o['jacked'] for o in on)} flips {sum(x['flips'] for x in a)} ms {sum(x['ms'] for x in a)/n:.0f}")
if S.get('games'):
  X=[r for r in R if r['set']=='true'];per=S['turnsWith']/S['games'];print('turns with a guess a game',round(per,3),'guess on',round(S['guesses']/max(1,S['looks']),3),'right',round(S['right']/max(1,S['guesses']),3),'after guard',round(S['afterGuard']/max(1,S['guesses']),3))
  for f in FORMS:
    m,e=se(X,lambda r:r['arms'][f]['pts']-r['arms']['off']['pts']);print(f,'points a game',round(m*per,3),'±',round(e*per,3),'changed picks a game',round(S[f]/max(1,S['picksGames']),2))
