/**
 * One recorded board's Corp decision on this tree and on the tree at OLD: the pick, the look-ahead's candidate values
 * (diagnostics onCandidates, top lines), the order's ranking, and the steal/run odds per server in each tree. For tracing
 * a moved Corp pin (f279 T2 #12 after the steal-odds fix).
 *   OLD=/tmp/headwt REPORT=report-107 AT=12 [STATE=<board.json>] [AFTER='[<action>, ...]'] npx vite-node scripts/gameplan/pick-trace.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import * as aiNow from '../../src/ai';
import * as diagNow from '../../src/ai/diagnostics';
import * as evNow from '../../src/ai/effectValues';
import * as hvNow from '../../src/ai/handValues';
import * as evalNow from '../../src/ai/evaluate';
import * as tpNow from '../../src/ai/turnPlanner';

type Mods = { ai: typeof aiNow; diag: typeof diagNow; ev: typeof evNow; hv: typeof hvNow; evl: typeof evalNow; tp: typeof tpNow };
const OLD = process.env.OLD as string;
const oldMods: Mods = {
  ai: await import(`${OLD}/src/ai/index.ts`),
  diag: await import(`${OLD}/src/ai/diagnostics.ts`),
  ev: await import(`${OLD}/src/ai/effectValues.ts`),
  hv: await import(`${OLD}/src/ai/handValues.ts`),
  evl: await import(`${OLD}/src/ai/evaluate.ts`),
  tp: await import(`${OLD}/src/ai/turnPlanner.ts`),
};
const nowMods: Mods = { ai: aiNow, diag: diagNow, ev: evNow, hv: hvNow, evl: evalNow, tp: tpNow };
let s: GameState;
if (process.env.STATE) s = JSON.parse(readFileSync(process.env.STATE, 'utf8'));
else {
  const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${process.env.REPORT ?? 'report-107'}.json`, 'utf8'));
  s = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (let i = 0; i < Number(process.env.AT ?? 12); i++) s = executeAction(s, report.moves[i]);
}
const all = () => [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])];
const name = (id?: string) => { const c = all().find(k => k.instanceId === id); return c ? cardDef(c).title : id ?? ''; };
const show = (a: GameAction) => {
  const x = a as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  return `${a.type} ${name(x.cardInstanceId)}${x.targetServerId ? ' ->' + x.targetServerId : x.asNewRemote ? ' ->new' : ''}`;
};
console.log(`turn ${s.turnNumber} ${s.activePlayer} c${s.corp.clicks} $${s.corp.credits}; Runner $${s.runner.credits}; HQ ${s.corp.hq.map(c => cardDef(c).title).join(', ')}`);
for (const [id, sv] of Object.entries(s.corp.servers)) console.log(`${id}: ice ${sv.ice.map(i => name(i.instanceId) + (i.isRezzed ? '' : '(u)')).join(' > ') || '-'}; root ${sv.root.map(c => name(c.instanceId)).join(', ') || '-'}`);
for (const [label, m] of [['old', oldMods], ['now', nowMods]] as const) {
  m.hv.clearHandCaches();
  const odds = Object.keys(s.corp.servers).map(id => `${id} run ${m.ev.runSuccess(s, id).toFixed(3)} steal ${m.ev.stealOdds(s, id).toFixed(3)}`).join('; ');
  console.log(`\n[${label}] ${odds}`);
  const rows: string[] = [];
  const pick = m.diag.withDiagnostics(d => {
    d.onOrder = (_st, ranked) => rows.push('order: ' + ranked.slice(0, 8).map(r => show(r.action)).join(' | '));
    d.onCandidates = (side, values, actions) => {
      if (side !== 'corp' || rows.some(r => r.startsWith('cands'))) return;
      const pairs = values.map((v, i) => [v, show(actions[i])] as const).sort((a, b) => b[0] - a[0]).slice(0, 8);
      rows.push('cands: ' + pairs.map(([v, a]) => `${a} ${v.toFixed(2)}`).join(' | '));
    };
    d.onDecided = step => rows.push('decided: ' + step);
    d.onPlayoutLine = (pk, played, why) => rows.push(`playoutLine: pick ${pk ? show(pk) : '-'} played ${show(played)} (${why})`);
    return m.ai.createAgent('corp', 'normal').chooseAction(structuredClone(s));
  });
  for (const a of (process.env.AFTER ? JSON.parse(process.env.AFTER) : []) as GameAction[]) {
    const s1 = executeAction(s, a);
    const v = m.tp.corpDecisionView(s1);
    m.hv.clearHandCaches();
    const out = m.hv.inDecision(v, 'corp', () => {
      const o = Object.keys(v.corp.servers).map(id => `${id} run ${m.ev.runSuccess(v, id).toFixed(3)} steal ${m.ev.stealOdds(v, id).toFixed(3)}`).join('; ');
      return `${o}; corp leaf ${m.evl.evaluate(v, 'corp').toFixed(2)}`;
    });
    console.log(`after ${show(a)} (Corp frame): ${out}`);
  }
  rows.filter(r => !r.startsWith('order: END')).slice(0, 8).forEach(r => console.log(r));
  console.log('pick: ' + show(pick as GameAction));
}
