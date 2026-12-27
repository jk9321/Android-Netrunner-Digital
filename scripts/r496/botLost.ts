/** R-500: every Botulus that leaves the rig in games of the tree in src/, with its counters, its host and the log lines of that step. Same deals as picksLost. Measurement only. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '50020000')), per = Number(arg('per', '8')), rest = !!arg('rest', ''), max = Number(arg('max', '1000000'));
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool };
}
const B = await load('src'), F = B;
const open = (B.pool.STANDARD_POOL_DECKS as any[]).filter(d => !/KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name));
// KhusYUM is held back: its games are counted, never named or shown (hidden below)
const [ids, nrdb, nsg, startup] = await Promise.all(['identityDecks', 'nrdb', 'nsgSamples', 'startupPool'].map(m => import(`../../src/data/testDecks/${m}`)));
const all = [ids, nrdb, nsg, startup].flatMap(m => Object.values(m).filter(Array.isArray).flat()) as any[];
const trashers = [...new Map(all.filter(d => d?.side === 'corp' && d.cards && (d.cards.Retribution || d.cards['Trust Operation'])).map(d => [d.id, d])).values()];
const held = (B.pool.STANDARD_POOL_DECKS as any[]).find(d => /KhusYUM/i.test(d.name));
const corps = [...open.filter(d => d.side === 'corp'), ...trashers];
const runners = [...open.filter(d => d.side === 'runner' && (d.cards.Botulus || /umbrella/i.test(d.id))), held];
const deals = Array.from({ length: per }).flatMap(() => runners.flatMap(runner => corps.map(corp => ({ corp, runner }))));
for (let i = shard, done = 0; i < deals.length && done < max; i += shards, done++) {
  const { corp, runner } = deals[i], seed = from + i, hide = runner === held;
  const a = { corp: B.ai.createAgent('corp', 'normal'), runner: B.ai.createAgent('runner', 'normal') };
  const g = new B.playout.GameRunner({ ...B.core.createInitialGameState(B.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, a);
  const lost: any[] = [];
  for (let m = 0; m < 20000 && !g.state.winner; m++) {
    const was = g.state, had = was.runner.rig.programs.filter((c: any) => c.cardCode === '30004').map((c: any) => ({ id: c.instanceId, virus: c.tokens?.virus ?? 0, on: c.hostedOnId }));
    const n = was.log?.length ?? 0;
    if (!g.step()) break;
    const now = g.state;
    for (const c of had) if (!now.runner.rig.programs.some((x: any) => x.instanceId === c.id)) {
      const srv: any = Object.values(was.corp.servers).find((s: any) => s.ice.some((x: any) => x.instanceId === c.on)), ice = srv?.ice.find((x: any) => x.instanceId === c.on);
      const stays = Object.values(now.corp.servers).some((s: any) => s.ice.some((x: any) => x.instanceId === c.on));
      lost.push({ t: was.turnNumber, by: was.activePlayer, run: !!was.activeRun, virus: c.virus, rezzed: !!ice?.isRezzed, subs: ice ? B.core.cardDef(ice).text?.split('[subroutine]').length - 1 : 0, ice: hide ? '' : ice && B.core.cardDef(ice).title, server: srv?.id, root: srv?.root.length, stays, log: hide ? '' : (now.log ?? []).slice(n).map((l: any) => l.text ?? l.message ?? l) , rig: hide ? '' : was.runner.rig.programs.map((x: any) => `${B.core.cardDef(x).title} ${JSON.stringify(x.tokens ?? {})}`) });
    }
  }
  console.log(JSON.stringify({ game: 1, seed: hide ? 0 : seed, corp: hide ? '' : corp.id, runner: hide ? 'held' : runner.id, turns: g.state.turnNumber, lost }));
}
