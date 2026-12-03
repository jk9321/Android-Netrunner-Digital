/**
 * R-D Part 0, item 2 (plan r-d/plan-draft.md section 5): R-199's trace by part on the four human boards, with the rule
 * written first (r-d/part0/r199-rule.md). Measurement only (part0-lib.ts: a scratch copy of src with inert switches).
 *
 * Per board: the human file replayed to the Corp's approach-ice window (turn, server, ice), the recorded answer played
 * (the rez), then the recorded moves until the Runner acts. There, as the Runner's in-run decision asks it (runner/core.ts:
 * walkRunAction on the real state, inDecision as the Runner, inRunOptions, wary as tuned):
 *   the agent's own pick (a fresh Normal Runner's chooseAction);
 *   the walk's best line (runLine) and its end board by parts (endParts);
 *   the best BREACHING line (the same traversal with every non-breach end at -1e6: the Corp's folds still pick the
 *   Runner's worst) and its parts;
 *   the access worth's inputs (agenda odds, the HQ odds with the sure cards, the purse at the access, the pool kept back
 *   for unknown ice, the money part's slide: the credit's marginal at the start pool);
 * then re-asked three ways (arms, one switch each, a fresh clone each so no memo carries): (a) `odds` HQ 0.370 and R&D
 * 0.207 (R-C2 Part 0 C5's recorded self-play shares: HQ's unseen cards, and the unseen pool), (b) `flat` a credit spent at
 * a flat 1, (c) `noKeep` nothing kept back for unknown ice; and (d) +10 credits, the U7b trace's check.
 *
 *   npx vite-node scripts/archive/runner-rework/rd/part0-r199.ts            (all four)
 *   ARGS="ONLY=report-53" npx vite-node scripts/archive/runner-rework/rd/part0-r199.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { loadTree, makeTree, r2 } from '../../../runner-rework/rd/part0-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}

export const BOARDS: [file: string, T: number, server: string, ice: string][] = [
  ['report-53', 7, 'hq', 'Capacitor'],
  ['report-51', 6, 'hq', 'Grubber'],
  ['report-38', 3, 'rd', 'Semak-samun'],
  ['report-38', 11, 'hq', 'Tatu-Bola'],
];
const ARMS: Record<string, any> = { odds: { odds: { hq: 0.37, rd: 0.207 } }, flat: { flat: true }, noKeep: { noKeep: true }, 'odds+flat': { odds: { hq: 0.37, rd: 0.207 }, flat: true } };
const G = globalThis as any;

async function main() {
  const t = await loadTree(makeTree(process.env.TROOT ?? 'node_modules/.cache/rd-part0'));
  const { core, ai, handValues, runLine: RL, walkView, walkWorth, inRun, traversal, effectValues, runs } = t;
  const synergy = await import(/* @vite-ignore */ `${process.cwd()}/node_modules/.cache/rd-part0/src/ai/synergy.ts`).catch(() => null);
  const wary = synergy?.tuning?.wary ?? true;
  const only = process.env.ONLY;

  for (const [file, T, server, title] of BOARDS) {
    if (only && !`${file}-T${T}`.startsWith(only) && file !== only) continue;
    const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}.json`, 'utf8'));
    let s = core.createInitialGameState(t.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const moves = report.moves as any[];
    let i = 0;
    let found = false;
    for (; i < moves.length; i++) {
      const run = s.activeRun;
      const ice = run && run.phase === 'approach_ice' && run.icePosition !== null ? s.corp.servers[run.server]?.ice[run.icePosition] : undefined;
      if (s.turnNumber === T && run?.server === server && ice && !ice.isRezzed && core.cardDef(ice).title === title && core.actingSide(s) === 'corp') {
        found = true;
        break;
      }
      s = core.executeAction(s, moves[i]);
    }
    console.log(`\n==== ${file} T${T} ${server} ${title}: ${found ? `window at move ${i}` : 'WINDOW NOT FOUND'}`);
    if (!found) continue;
    console.log(`recorded answer: ${JSON.stringify(moves[i])}`);
    s = core.executeAction(s, moves[i++]);
    while (i < moves.length && s.activeRun?.server === server && core.actingSide(s) !== 'runner') s = core.executeAction(s, moves[i++]);
    if (!s.activeRun) {
      console.log('the run ended before the Runner acted');
      continue;
    }
    const S = s;
    const sv = S.corp.servers[server];
    const name = (c: any) => `${core.cardDef(c).title}${c.isRezzed ? '' : '(u)'}`;
    console.log(`Runner ${S.runner.credits} cr ${S.runner.clicks} clk ${S.runner.tags} tags grip ${S.runner.grip.length} score ${S.runner.score}-${S.corp.score}; Corp ${S.corp.credits} cr; run phase ${S.activeRun.phase} pos ${S.activeRun.icePosition}`);
    console.log(`  ice (innermost first): ${sv.ice.map(name).join(', ')} | root: ${sv.root.map(name).join(', ') || '-'} | HQ ${S.corp.hq.length} R&D ${S.corp.rd.length}`);
    console.log(`  rig: ${[...S.runner.rig.programs, ...S.runner.rig.hardware, ...S.runner.rig.resources].map((c: any) => `${core.cardDef(c).title}${Object.entries(c.tokens ?? {}).filter(([, n]) => (n as number) > 0).map(([k, n]) => `[${k} ${n}]`).join('')}${c.hostedCredits ? `[${c.hostedCredits}c]` : ''}`).join(', ')}`);
    console.log(`  the human's next moves: ${moves.slice(i, i + 8).map(m => `${m.type}${m.cardInstanceId ? ` ${m.cardInstanceId}` : ''}${m.abilityIndex !== undefined ? `#${m.abilityIndex}` : ''}`).join(', ')}`);

    // The agent's own pick
    try {
      const pick = ai.createAgent('runner', 'normal').chooseAction(structuredClone(S));
      console.log(`  agent picks: ${JSON.stringify(pick)}`);
    } catch (e) {
      console.log(`  agent pick failed: ${(e as Error).message}`);
    }

    const read = (B: any, label: string) =>
      handValues.inDecision(B, 'runner', () =>
        t.pricing.asSide('runner', () => {
          const opts = inRun.inRunOptions(B, undefined, wary);
          const best = RL.runLine(B, server, opts);
          const q = walkView.gatherRun(B, server, opts);
          if (typeof q === 'string') return { label, refused: q, best };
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
          const fbParts = fb.end ? walkWorth.endParts(B, q, opts, outside, start.pool, fb.end) : undefined;
          const ao = effectValues.agendaOdds(B);
          return {
            label,
            best,
            outside,
            startPool: start.pool,
            qPool: q.pool,
            forced: { v: fb.v > -5e5 ? fb.v : fb.v + 1e6, reaches: fb.end?.kind === 'breach', line: fb.line, end: fb.end, parts: fbParts },
            odds: { odds: ao.odds, points: ao.points, unseen: ao.unseen, hq: runs.hqAgendaOdds(B, ao.odds) },
            slide: { first: runs.spendCost(B, 1), five: runs.spendCost(B, 5) },
          };
        }),
      );
    const show = (o: any) => {
      if (o.refused) return console.log(`  [${o.label}] refused: ${o.refused}`);
      const P = (p: any) => (p ? Object.entries(p).map(([k, v]) => `${k} ${r2(v as number)}`).join(', ') : '-');
      const L = (line: any[]) => line.map((x: any) => `${x.kind}${x.ice !== undefined ? `@${x.ice}` : ''}${x.subs ? `[${x.subs}]` : ''}${x.by ? `:${x.by}` : ''}${x.boost ? `+${x.boost}` : ''}`).join(' > ');
      console.log(`  [${o.label}] best: worth ${r2(o.best.worth)} ${o.best.end?.kind ?? o.best.refused} pool-end ${o.best.end?.pool} | ${L(o.best.line)}`);
      console.log(`      parts ${P(o.best.parts)}`);
      console.log(`  [${o.label}] best BREACH: worth ${r2(o.forced.v)} ${o.forced.reaches ? 'breach' : `NONE (${o.forced.end?.kind})`} pool-end ${o.forced.end?.pool} | ${L(o.forced.line)}`);
      console.log(`      parts ${P(o.forced.parts)}`);
      console.log(`      inputs: q.pool ${o.qPool}, kept back for unknown ice ${r2(o.outside.credits)} (lost ${r2(o.outside.lost)}, waste ${r2(o.outside.waste)}), walk pool ${o.startPool}; odds ${r2(o.odds.odds)} (HQ with sure cards ${r2(o.odds.hq)}), points ${r2(o.odds.points)}, unseen ${o.odds.unseen}; credit slide: 1st ${r2(o.slide.first)}, 5 ${r2(o.slide.five)}`);
    };
    try {
      const base = read(S, 'today');
      show(base);
      if (base.best?.parts && base.forced?.parts) {
        const d = Object.fromEntries(Object.keys(base.best.parts).map(k => [k, r2(base.forced.parts[k] - base.best.parts[k])]));
        console.log(`  breach line minus best, by part: ${JSON.stringify(d)}`);
        const gap = base.forced.v - (base.best.worth ?? 0);
        console.log(`  the access worth would need x${r2(1 - gap / base.forced.parts.breach)} (breach part ${r2(base.forced.parts.breach)} + ${r2(-gap)}) for the breach line to tie`);
      }
      for (const [arm, sw] of Object.entries(ARMS)) {
        G.__RD0 = sw;
        try {
          const o = read(structuredClone(S), arm);
          console.log(`  [${arm}] best ${o.best?.end?.kind ?? o.best?.refused} worth ${r2(o.best?.worth)}; best breach ${r2(o.forced?.v)} (${o.forced?.reaches ? 'breach' : 'none'}), breach - best ${r2((o.forced?.v ?? NaN) - (o.best?.worth ?? NaN))}`);
        } finally {
          G.__RD0 = undefined;
        }
      }
      const rich = structuredClone(S);
      rich.runner.credits += 10;
      const o = read(rich, '+10');
      console.log(`  [+10] best ${o.best?.end?.kind ?? o.best?.refused} worth ${r2(o.best?.worth)}; best breach ${r2(o.forced?.v)}`);
    } catch (e) {
      console.log(`  trace failed: ${(e as Error).stack?.slice(0, 600)}`);
    }
  }
}

main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
