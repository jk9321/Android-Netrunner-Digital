/* eslint-disable */
// R-23: the arms' deals where one Runner dies by damage and the other doesn't: the dying game played again (WHICH=new: srcr's Runner, old: srcor's), the
// other tree's Runner asked beside it at every Runner choice. Prints the first differing pick, the differing picks of the last two Runner turns, and the death.
import { readFileSync } from 'node:fs';
const load = async (at: string) => { const g = (m: string) => import(`${process.cwd()}/${at}/${m}.ts`) as any; return { C: await g('core/index'), A: await g('ai/index'), D: await g('data/decks'), P: await g('data/testDecks/standardPool'), L: await g('ai/playout'), V: await g('ai/valueModel') }; };
const T: any = { now: await load('srcor'), fix: await load('srcr') }; const { C, D, P, L } = T.now;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), which = process.env.WHICH ?? 'new';
const back = (d: any) => P.STANDARD_HELD_BACK.includes(d.id), side = (x: string) => P.STANDARD_POOL_DECKS.filter((d: any) => d.side === x && !back(d));
const deals = side('corp').flatMap((corp: any) => side('runner').map((runner: any) => ({ corp, runner }))).flatMap((d: any) => Array.from({ length: 8 }, () => d));
const seeds = (JSON.parse(readFileSync(`/tmp/dc/${which}.json`, 'utf8')) as number[][]).filter(x => !x[1]).map(x => x[0]).filter((_, i) => i % of === k);
const name = (s: any, i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i ?? ''; };
const f = (s: any, a: any) => !a ? '-' : [a.type, name(s, a.cardInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map((x: string) => name(s, x)).join('+'), a.choice?.optionId ?? '', ...(a.trashFirst ?? []).map((x: string) => '-' + name(s, x))].filter(Boolean).join(' ');
for (const seed of seeds) {
  const { corp, runner } = deals[seed % 10000]; for (const n of ['now', 'fix']) T[n].V.clearBuildTargets();
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const own = which === 'new' ? 'fix' : 'now', oth = own === 'fix' ? 'now' : 'fix';
  const g: any = new L.GameRunner(s0, { corp: T.now.A.createAgent('corp', 'normal'), runner: T[own].A.createAgent('runner', 'normal') }), b = T[oth].A.createAgent('runner', 'normal');
  const diffs: any[] = [], line: any[] = []; let asked = 0;
  while (!g.state.winner && line.length < 3000) {
    const s = g.state; let o: any; if (C.actingSide(s) === 'runner') { asked++; try { o = b.chooseAction(structuredClone(s)); } catch (e) { o = null; } } else b.observe?.(s);
    if (!g.step()) break; const a = g.last;
    line.push([s.turnNumber, a.player, f(s, a), s.runner.grip.length, s.runner.credits, s.runner.clicks]);
    if (o && a.player === 'runner' && JSON.stringify(o) !== JSON.stringify(a)) diffs.push([s.turnNumber, line.length - 1, f(s, o), f(s, a), s.runner.grip.length, s.runner.credits, s.runner.clicks, s.runner.tags]);
  }
  const s = g.state, last = s.turnNumber;
  console.log(JSON.stringify({ seed, corp: corp.id, runner: runner.id, why: s.winReason, turn: last, active: s.activePlayer, run: s.activeRun?.server ?? null, score: [s.corp.score, s.runner.score], asked, nd: diffs.length, first: diffs[0], late: diffs.filter(d => d[0] >= last - 3), end: line.slice(-14).map(x => x.join('|')) }));
}
