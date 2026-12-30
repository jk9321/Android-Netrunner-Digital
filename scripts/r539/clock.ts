/* One tree a process: a whole game's Runner time and its moves' hash. TREE, SEEDS="seed:corp,..." */
const T=process.env.TREE!,L=async(m:string):Promise<any>=>import(`../../${T}/${m}`);
const core=await L('core'),ai=await L('ai'),pl=await L('ai/playout'),D=await L('data/decks'),P=await L('data/testDecks/standardPool');
const by=(id:string)=>P.STANDARD_POOL_DECKS.find((d:any)=>d.id===id);
for(const x of process.env.SEEDS!.split(',')){const [seed,vs]=x.split(':');
 for(let q=0;q<Number(process.env.REP??2);q++){
 const g:any=new pl.GameRunner({...core.createInitialGameState(D.deckGameSetup(Number(seed),by(vs),by('std-the-emerald-tablet'))),stops:{corp:'ai',runner:'ai'}},{corp:ai.createAgent('corp','normal'),runner:ai.createAgent('runner','normal')});
 let r=0,n=0,h=0;while(!g.state.winner){const t=performance.now();if(!g.step())break;if(g.last.player==='runner')r+=performance.now()-t;n++;for(const ch of JSON.stringify(g.last))h=(Math.imul(h,31)+ch.charCodeAt(0))|0;}
 console.log(T,seed,'pass',q,'rms',Math.round(r),'moves',n,'hash',h);}}
