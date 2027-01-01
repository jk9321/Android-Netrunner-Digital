"""R-554 reader. python3 read.py <dir or file>...   Counts only deals with a card to put down; card less hold is the result, card less money beside it, fixed before the run."""
import json,sys,pathlib,collections
R={};skip=0;bad=0
for a in sys.argv[1:]:
    p=pathlib.Path(a)
    for f in ([p] if p.is_file() else sorted(p.rglob('*.txt'))):
        for l in open(f,errors='ignore'):
            i=l.find('{"seed":')
            if i<0: continue
            try:r=json.loads(l[i:])
            except ValueError:continue
            bad+=r.get('bad',0)
            if r.get('skip'): skip+=1
            elif 'base' in r: R[r['seed']]=r
R=list(R.values());w=lambda o:o['win']=='runner'
def m(v,k=100):
    n=len(v)
    if n<2:return 'n/a'
    a=sum(v)/n;s=(sum((x-a)**2 for x in v)/(n-1)/n)**.5;return f"{k*a:+.2f} ± {2*k*s:.2f}"
def line(S,a,b):
    return f"wins {m([w(r[a])-w(r[b]) for r in S])} | deaths {m([r[a]['death']-r[b]['death'] for r in S])} | stolen by T5 {m([r[a]['p5']-r[b]['p5'] for r in S],1)} by T10 {m([r[a]['p10']-r[b]['p10'] for r in S],1)} | point lead {m([(r[a]['rp']-r[a]['cp'])-(r[b]['rp']-r[b]['cp']) for r in S],1)}"
DMG=('flower','ca-phe','reapality','i-ship-it')
print(len(R),'deals counted,',skip,'had no card,',bad,'second unique copies left out; installs of held cards before the turn they are free (must be 0):',sum(r['hold']['ownTill'] for r in R),'times barred',sum(r['hold']['barred'] for r in R),'of them a credit click or a pass instead (over a third = hold is hobbled):',sum(r['hold']['idle'] for r in R))
n=len(R) or 1
print('deals whose arms did not meet turn 3 on the same board (must be 0):',sum(any(r[a]['at']!=r['base']['at'] or r[a]['got']!=r['base']['got'] for a in('card','money','hold')) for r in R))
for a in('base','card','money','hold'):
    g=lambda k:sum(r[a][k] for r in R)/n
    print(f"{a:6} wins {100*sum(w(r[a]) for r in R)/n:.1f} deaths {100*g('death'):.1f} runs/game {g('runs'):.1f} (to T5 {g('r5'):.1f}) installs {g('inst'):.1f} credits {g('cr'):.1f} hand {g('hand'):.1f} | these cards installed by itself: within 3 turns {g('own3'):.2f}, ever {g('own'):.2f} of {sum(len(r[a]['got']) for r in R)/n:.2f}")
for a,b in(('card','hold'),('card','money'),('card','base'),('money','base'),('hold','base')): print(f"\n{a} - {b}\n  all     ",line(R,a,b))
for arm in('hold','money'):
 print(f'\ncard - {arm}, parts')
 for lab,f in(('1 card',lambda r:len(r['card']['got'])==1),('2 cards',lambda r:len(r['card']['got'])==2),('damage Corps',lambda r:any(x in r['corp'] for x in DMG)),('the rest',lambda r:not any(x in r['corp'] for x in DMG)),('money arm never installs them',lambda r:r['money']['own']==0),('first half',lambda r:r['seed']%2==0),('second half',lambda r:r['seed']%2==1)):
    S=[r for r in R if f(r)];print(f"  {lab:30}{len(S):5}",line(S,'card',arm))
 for t in sorted({t for r in R for t in r['card']['got']}):
    S=[r for r in R if t in r['card']['got']];print(f"  with {t:25}{len(S):5}",line(S,'card',arm))
