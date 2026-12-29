/** F404: how often a resource trash that also costs HQ cards (Pessoa, Manuel) reads or takes a tag punisher. ARGS "tree=srcb3 from=<seed>" SHARD i/n */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (n: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${n}=(\\S+)`))?.[1], at = `${process.cwd()}/${arg('tree') ?? 'srcb3'}`;
const mods: any[] = [];
for (const m of ['core/index', 'ai/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'ai/evaluate', 'ai/handValues', 'ai/pricing']) mods.push(await import(`${at}/${m}.ts`));
const [C, A, D, P, L, E, H, Q] = mods;
const B = (await import(`${at}/core/engine/actions/basic.ts`)) as any, { CARDS } = (await import(`${at}/ai/cards/index.ts`)) as any;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), from = Number(arg('from') ?? 53900000);
const pool = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const pun = (code: string) => CARDS[code]?.tagUse?.from === 'hq' && CARDS[code]?.tagUse?.clock !== false;
const titles = new Set(Object.keys(CARDS).filter(c => { try { return pun(c); } catch { return false; } }).map(c => C.getCardDefinition(c).title));
const corps = pool.filter((d: any) => d.side === 'corp' && Object.keys(d.cards).some(t => titles.has(t))), runners = pool.filter((d: any) => d.side === 'runner' && (/Pessoa/.test(d.identity) || Object.keys(d.cards).some(t => /Manuel Lattes/.test(t))));
const jobs = runners.flatMap((r: any, i: number) => corps.map((c: any, j: number) => ({ r, c, seed: from + i * 100 + j }))).filter((_: any, i: number) => i % of === k);
console.log('jobs', jobs.length, 'runners', runners.map((r: any) => r.id).join(), 'corps', corps.length);
for (const { r, c, seed } of jobs) {
  const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, c, r)), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') });
  const o: any = { runner: r.id, corp: c.id, seed, picks: 0, tagged: 0, cost: 0, held: 0, read: 0, asked: 0, took: 0, tookHeld: 0 };
  let n = 0;
  while (!g.state.winner && n++ < 3000) {
    const s = g.state, p = C.activePrompt(s), mine = C.actingSide(s) === 'corp' && !s.priority?.holder;
    if (mine) { o.picks++; if (s.runner.tags > 0) { o.tagged++;
      const res = s.runner.rig.resources.map((x: any) => B.resourceTrashHqCost(s, x)), m = Math.max(0, ...res), held = s.corp.hq.filter((x: any) => pun(x.cardCode));
      if (m > 0) { o.cost++; if (held.length) { o.held++;
        const low = Q.asSide('corp', () => H.inDecision(s, 'corp', () => s.corp.hq.map((x: any) => ({ x, v: E.keepValue(s, x) })).sort((a: any, b: any) => a.v - b.v).slice(0, m))); if (low.some((l: any) => pun(l.x.cardCode))) o.read++; } } } }
    const hq = s.corp.hq, cost = p && JSON.stringify(p).includes('resource-trash-cost');
    if (!g.step()) break;
    if (cost) { o.asked++; const now = new Set(g.state.corp.hq.map((x: any) => x.instanceId)), gone = hq.filter((x: any) => !now.has(x.instanceId)); if (hq.some((x: any) => pun(x.cardCode))) o.tookHeld++; if (gone.some((x: any) => pun(x.cardCode))) o.took++; }
  }
  console.log(JSON.stringify(o));
}
