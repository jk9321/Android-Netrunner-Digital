/**
 * R-D Part 0, item 3 (plan r-d/plan-draft.md section 5): single-board traces. Measurement only (part0-lib.ts tree).
 *   R198   U7b pin 1 (g1 3121 T17, HQ, Brân 1.0 with Botulus hosted): the fixture's window, Brân rezzed, the Runner's
 *          decision; the walk's ice facts for Brân (Botulus, subroutines, anyBreaker), its best line, its best breach line
 *          and the engine's legal actions there. Is the hosted Botulus missing from the options, or priced out?
 *
 *   ARGS="WHICH=R198" npx vite-node scripts/runner-rework/rd/part0-traces.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { loadTree, makeTree, r2 } from './part0-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const WHICH = (process.env.WHICH ?? 'R198').split(',');

export function forcedBreach(t: any, B: any, server: string, wary: boolean) {
  const { runLine: RL, walkView, walkWorth, inRun, traversal } = t;
  const opts = inRun.inRunOptions(B, undefined, wary);
  const best = RL.runLine(B, server, opts);
  const q = walkView.gatherRun(B, server, opts);
  if (typeof q === 'string') return { best, refused: q };
  const outside = walkWorth.outsidePrice(B, q, opts);
  const pool = q.locked ? q.pool : Math.max(0, q.pool - outside.credits);
  const start = { ...q.first, pool, damage: 0, core: 0, discard: 0, bounced: [], noSteal: false, labels: [] };
  const breaches = new Map();
  const worth = (e: any) => walkWorth.endWorth(B, q, opts, outside, start.pool, e, 0, breaches);
  const forced = (e: any) => (e.kind === 'breach' && !e.noSteal && !opts.noBreach ? worth(e) : worth(e) - 1e6);
  const LINED = {
    of: (v: number, end: any) => ({ v, line: [], end }),
    value: (x: any) => x.v,
    runner: (a: any, b: any) => (b.v > a.v ? b : a),
    corp: (a: any, b: any) => (b.v < a.v ? b : a),
    chance: (p: number, yes: any, no: any) => (p <= 0 ? no : p >= 1 ? yes : { v: p * yes.v + (1 - p) * no.v, line: no.line, end: no.end }),
    step: (st: any, x: any) => ({ v: x.v, line: [st, ...x.line], end: x.end }),
  };
  const walk = new traversal.Traversal(RL.runnerReading(LINED, q, forced, walkWorth.flatlineLoss(B) - 1e6, new Map()), q.board, [q.target]);
  const en = q.entry;
  const fb = en.kind === 'start' ? walk.fromRunStart(start) : en.kind === 'movement' ? walk.fromMovement(start, en.pos, en.after) : en.kind === 'server' ? walk.fromServer(start) : walk.fromIce(start, en.pos);
  const parts = fb.end ? walkWorth.endParts(B, q, opts, outside, start.pool, fb.end) : undefined;
  return { best, q, opts, outside, forced: { v: fb.v > -5e5 ? fb.v : fb.v + 1e6, reaches: fb.end?.kind === 'breach', line: fb.line, end: fb.end, parts } };
}
export const P = (p: any) => (p ? Object.entries(p).map(([k, v]) => `${k} ${r2(v as number)}`).join(', ') : '-');
export const L = (line: any[]) => line.map((x: any) => JSON.stringify(x)).join(' > ');

async function main() {
  const t = await loadTree(makeTree(process.env.TROOT ?? 'node_modules/.cache/rd-part0-traces'));
  const { core, handValues, pricing } = t;
  const wary = true;
  const asRunner = <T>(B: any, fn: () => T): T => handValues.inDecision(B, 'runner', () => pricing.asSide('runner', fn));

  if (WHICH.includes('R198')) {
    const p = JSON.parse(readFileSync('tests/fixtures/u7b/pin1-bran-3121-t17.json', 'utf8'));
    let s = core.executeAction(structuredClone(p.state), { type: 'REZ_CARD', player: 'corp', cardInstanceId: p.ice });
    let n = 0;
    // The Corp's prompts and passes until the Runner acts (the Corp's agent answers its own)
    const corp = t.ai.createAgent('corp', 'normal');
    while (n++ < 20 && s.activeRun && core.actingSide(s) !== 'runner') s = core.executeAction(s, corp.chooseAction(s));
    console.log(`\n==== R-198: pin 1 (3121 T17 HQ Brân), after the rez: phase ${s.activeRun?.phase} pos ${s.activeRun?.icePosition}; Runner ${s.runner.credits} cr ${s.runner.clicks} clk, score ${s.runner.score}-${s.corp.score}`);
    const sv = s.corp.servers.hq;
    console.log(`  HQ ice (innermost first): ${sv.ice.map((c: any) => `${core.cardDef(c).title}${c.isRezzed ? '' : '(u)'}[${c.instanceId}]${(c.hostedCards ?? []).map((h: any) => `{hosts ${core.cardDef(h).title} ${h.instanceId} ${JSON.stringify(h.tokens ?? {})}}`).join('')}`).join(', ')}`);
    const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
    console.log(`  rig: ${rig.map((c: any) => `${core.cardDef(c).title}[${c.instanceId}]${JSON.stringify(c.tokens ?? {})}${c.hostedOn ? ` on ${c.hostedOn}` : ''}`).join(', ')}`);
    const legal = core.getLegalActions(s, 'runner');
    console.log(`  legal: ${legal.map((a: any) => `${a.type}${a.cardInstanceId ? ` ${a.cardInstanceId}` : ''}${a.abilityIndex !== undefined ? `#${a.abilityIndex}` : ''}`).join(', ')}`);
    // Step the engine to the encounter if still at approach
    const r = asRunner(s, () => forcedBreach(t, s, 'hq', wary));
    if (r.refused) console.log(`  refused ${r.refused}`);
    else {
      const ice = r.q.board.target?.ice ?? r.q.target?.ice;
      for (const w of r.q.target.ice) console.log(`  walk ice ${w.id}: rezzed ${w.rezzed} bioroid ${w.bioroid} breakClicks ${JSON.stringify(w.breakClicks)} anyBreaker ${w.anyBreaker} botulus ${JSON.stringify(w.botulus)} types ${JSON.stringify(w.types)} subs ${w.subs.length}: ${JSON.stringify(w.subs.map((x: any) => x.label ?? x.does ?? x)).slice(0, 400)}`);
      void ice;
      console.log(`  walk rig: ${JSON.stringify(r.q.rig.map((c: any) => `${core.cardDef(c).title}:${c.instanceId}`))}; first.virus ${JSON.stringify(r.q.first.virus)}; clicks ${r.q.clicks}; entry ${JSON.stringify(r.q.entry)}`);
      console.log(`  best: worth ${r2(r.best.worth)} ${r.best.end?.kind ?? r.best.refused} | ${L(r.best.line)}\n    parts ${P(r.best.parts)}`);
      console.log(`  best BREACH: worth ${r2(r.forced.v)} ${r.forced.reaches ? 'breach' : `NONE (${r.forced.end?.kind})`} | ${L(r.forced.line)}\n    parts ${P(r.forced.parts)}`);
    }
    asRunner(s, () => {
      const ao = t.effectValues.agendaOdds(s);
      const cw = t.runs.counterWorth ? t.runs.counterWorth : undefined;
      console.log(`  HQ ${s.corp.hq.length} cards (real: ${s.corp.hq.map((c: any) => core.cardDef(c).title).join(', ')}); odds ${r2(ao.odds)} points ${r2(ao.points)} unseen ${ao.unseen}; hqAgendaOdds ${r2(t.runs.hqAgendaOdds(s, ao.odds))}; serverValue(hq) ${r2(t.runs.serverValue(s, 'hq'))}; flatlineWorth ${r2(t.walkWorth.flatlineLoss(s))}`);
      void cw;
    });
    // The agent's pick, then the engine moved on with the agent's answers (a short play-out of the encounter)
    const R = t.ai.createAgent('runner', 'normal');
    let g = structuredClone(s);
    for (let k = 0; k < 12 && g.activeRun && !g.winner; k++) {
      const side = core.actingSide(g);
      const a = side === 'runner' ? R.chooseAction(g) : corp.chooseAction(g);
      console.log(`  play ${side}: ${JSON.stringify(a)} (phase ${g.activeRun?.phase})`);
      g = core.executeAction(g, a);
    }
    console.log(`  after: run ${g.activeRun ? 'on' : 'over'}; log tail: ${(g.log ?? []).slice(-6).map((m: any) => m.message ?? m).join(' | ')}`);
  }
  if (WHICH.includes('R202')) await r202(t);
  if (WHICH.includes('R200')) r200(t);
}

/** A human file replayed to the Corp's approach-ice window (turn, server, ice title), its recorded answer played, then the recorded moves until the Runner acts. */
export function toWindow(t: any, file: string, T: number, server: string, title: string): { s: any; next: any[] } | undefined {
  const { core } = t;
  const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}.json`, 'utf8'));
  let s = core.createInitialGameState(t.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const moves = report.moves as any[];
  let i = 0;
  for (; i < moves.length; i++) {
    const run = s.activeRun;
    const ice = run && run.phase === 'approach_ice' && run.icePosition !== null ? s.corp.servers[run.server]?.ice[run.icePosition] : undefined;
    if (s.turnNumber === T && run?.server === server && ice && !ice.isRezzed && core.cardDef(ice).title === title && core.actingSide(s) === 'corp') break;
    s = core.executeAction(s, moves[i]);
  }
  if (i >= moves.length) return undefined;
  s = core.executeAction(s, moves[i++]);
  while (i < moves.length && s.activeRun?.server === server && core.actingSide(s) !== 'runner') s = core.executeAction(s, moves[i++]);
  return { s, next: moves.slice(i, i + 14) };
}

function r200(t: any) {
  const { core, handValues, pricing } = t;
  const w = toWindow(t, 'report-40', 5, 'remote-2', 'Flyswatter');
  if (!w) return console.log('R-200 window not found');
  let s = w.s;
  console.log(`\n==== R-200 / R-54: report-40 T5 remote-2 Flyswatter; Runner ${s.runner.credits} cr ${s.runner.clicks} clk grip [${s.runner.grip.map((c: any) => core.cardDef(c).title).join(', ')}]`);
  const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  console.log(`  rig: ${rig.map((c: any) => `${core.cardDef(c).title}[${c.instanceId}]${c.hostedOnId ? ` on ${c.hostedOnId}` : ''}${(c.hostedCards ?? []).length ? ` hosts ${c.hostedCards.map((h: any) => core.cardDef(h).title)}` : ''}`).join(', ')}`);
  const hostedAnywhere = rig.filter((c: any) => c.hostedOnId).map((c: any) => `${core.cardDef(c).title} on ${c.hostedOnId}`);
  console.log(`  hosted programs: ${hostedAnywhere.join(', ') || 'none'}`);
  console.log(`  the human's next moves: ${w.next.map((m: any) => JSON.stringify(m)).join(' ; ')}`);
  // Walk the recorded moves to the encounter (the Runner's continues only), then ask at each Runner decision
  for (let k = 0; k < 4; k++) {
    const legal = core.getLegalActions(s, 'runner');
    console.log(`  [${s.activeRun?.phase} pos ${s.activeRun?.icePosition}] legal: ${legal.map((a: any) => `${a.type}${a.cardInstanceId ? ` ${a.cardInstanceId}` : ''}${a.abilityIndex !== undefined ? `#${a.abilityIndex}` : ''}`).join(', ')}`);
    const r = handValues.inDecision(s, 'runner', () => pricing.asSide('runner', () => forcedBreach(t, s, 'remote-2', true)));
    if (r.refused) console.log(`    refused ${r.refused}`);
    else {
      for (const wi of r.q.target.ice) console.log(`    walk ice ${wi.id}: rezzed ${wi.rezzed} types ${JSON.stringify(wi.types)} subs ${JSON.stringify(wi.subs.map((x: any) => x.label ?? x)).slice(0, 300)}`);
      console.log(`    walk rig ${JSON.stringify(r.q.rig.map((c: any) => core.cardDef(c).title))}; plan keys ${JSON.stringify(Object.keys(r.q.board.plans))}`);
      for (const [key, list] of Object.entries(r.q.board.plans) as [string, any[]][]) console.log(`      plans ${key}: ${list.map((p: any) => JSON.stringify(p)).join(' | ').slice(0, 500)}`);
      console.log(`    best ${r.best.end?.kind ?? r.best.refused} ${r2(r.best.worth)} | ${L(r.best.line)}`);
      console.log(`    best BREACH ${r2(r.forced.v)} ${r.forced.reaches ? 'breach' : 'none'} | ${L(r.forced.line)}\n      parts ${P(r.forced.parts)}`);
    }
    const next = w.next[k];
    if (!next || next.player !== 'runner' || next.type !== 'CONTINUE_RUN') break;
    s = core.executeAction(s, next);
  }
}

async function r202(t: any) {
  const { core, handValues, effectValues, runs, evaluate } = t;
  const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-52.json', 'utf8'));
  let s: any = core.createInitialGameState(t.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  for (const move of r.moves) {
    if (s.activePlayer === 'runner' && !s.activeRun && s.turnNumber === 10 && s.runner.clicks === 3 && move.player === 'runner') break;
    s = core.executeAction(s, move);
  }
  console.log(`\n==== R-202: report-52 T${s.turnNumber}, Runner ${s.runner.credits} cr ${s.runner.clicks} clk; Corp ${s.corp.credits} cr`);
  const ag = t.ai.createAgent('runner', 'normal');
  handValues.inDecision(s, 'runner', () => {
    const view = (ag as any).ownView(s);
    const at = (c: number) => ({ ...view, runner: { ...view.runner, credits: c } });
    for (const [id, sv] of Object.entries(view.corp.servers) as [string, any][]) {
      const row: string[] = [];
      for (let c = 0; c <= 5; c++) {
        const b = at(c);
        const only = { ...b, corp: { ...b.corp, servers: { [id]: sv } } };
        row.push(`cr${c}: board ${r2(evaluate.corpBoardValue(only, 'runner'))} steal ${r2(effectValues.stealOdds(b, id))} success ${r2(effectValues.runSuccess(b, id))}`);
      }
      console.log(`  ${id} [ice ${sv.ice.map((c: any) => `${core.cardDef(c).title}${c.isRezzed ? '' : '(f)'}`).join(', ')} | root ${sv.root.map((c: any) => `${c.cardCode}${c.isRezzed ? 'r' : 'f'}/adv${c.advancementCounters ?? 0}`).join(', ')}]\n     ${row.join('\n     ')}`);
      for (const ice of sv.ice) {
        const up = { ...ice, isRezzed: true };
        const cells: string[] = [];
        for (let c = 0; c <= 5; c++) cells.push(`cr${c} cost ${r2(runs.iceCost(at(c), up))} need ${r2(runs.iceCreditNeed(at(c), up))}`);
        console.log(`     ice ${core.cardDef(ice).title} (as rezzed): ${cells.join('; ')}`);
      }
    }
  });
}

main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
