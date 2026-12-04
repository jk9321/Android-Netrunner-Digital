/**
 * R-D 2a due diligence (brief runner-rework/briefs/rd-2a-trash-steal-tax.md, builder step 1): plays a dumped board's
 * Runner turn on this tree's AI (both sides Normal), logging each Runner action, serverValue of the named remote before
 * it, and at every access_trash prompt both answers' scores split into the card's and the credits' parts.
 *   BOARD=t13.json SERVER=remote-7 npx vite-node scripts/runner-rework/rd2a/replay-board.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { activePrompt, executeAction, getLegalActions, type GameState } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { evaluate, corpCardValue, corpBoardValue, sideStrength, handAndClicks, tagsWorth, runnerRigValue } from '../../../src/ai/evaluate';
import { sideCreditValue, flatlineWorth } from '../../../src/ai/valueModel';
import { flatlineOdds, lifeGrip } from '../../../src/ai/effectValues';
import { iceWorth } from '../../../src/ai/iceValues';
import { creditCost, serverValue } from '../../../src/ai/runs';
import { scoreOutcome } from '../../../src/ai/prompts';

const board: GameState = JSON.parse(readFileSync(process.env.BOARD!, 'utf8'));
const SERVER = process.env.SERVER ?? 'remote-7';
const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
const g = new GameRunner(board, agents as any);
const turn = board.turnNumber;
const f = (x: number) => x.toFixed(3);
let steps = 0;
while (steps++ < 400 && g.state.turnNumber === turn && g.state.activePlayer === 'runner' && !g.state.winner) {
  const s = g.state;
  const p = activePrompt(s);
  if (p && p.side === 'runner' && p.kind === 'access_trash') {
    const legal = getLegalActions(s, 'runner').filter(a => a.type === 'RESOLVE_PROMPT');
    const mem = (agents.runner as any).memory;
    for (const a of legal) {
      const after = executeAction(structuredClone(s), a);
      console.log(`  access_trash ${JSON.stringify((a as any).choice)}: scoreOutcome ${f(scoreOutcome(s, after, 'runner', mem, true))} evaluate ${f(evaluate(after, 'runner'))} cr ${after.runner.credits} tags ${after.runner.tags}`);
    }
    console.log(`  prompt: ${JSON.stringify(p).slice(0, 300)}`);
    // the answers' own boards, part by part (keep -> trash)
    const boards = legal.slice(0, 2).map(a => executeAction(structuredClone(s), a));
    const part = (x: GameState) => ({ rCredits: sideCreditValue(x, 'runner', 'runner'), rHand: handAndClicks(x, 'runner', 'runner'), rTags: -tagsWorth(x, 'runner'), rRig: runnerRigValue(x), cCredits: -sideCreditValue(x, 'corp', 'runner'), cHand: -handAndClicks(x, 'corp', 'runner'), cBoard: -corpBoardValue(x, 'runner'), rSide: sideStrength(x, 'runner', 'runner'), cSide: -sideStrength(x, 'corp', 'runner') });
    const [k0, k1] = boards.map(part);
    for (const [n, x] of boards.entries()) {
      const rows: string[] = [];
      for (const v of Object.values(x.corp.servers)) {
        for (const c of v.ice) rows.push(`${v.id}/ice ${c.cardCode} ${f(iceWorth(x, c, 'runner'))}`);
        for (const c of v.root) rows.push(`${v.id}/${c.cardCode}${c.isRezzed ? 'R' : ''} ${f(corpCardValue(c, x, 'runner'))}`);
      }
      console.log(`  board ${n ? 'trash' : 'keep'}: corpBoard ${f(corpBoardValue(x, 'runner'))} | ${rows.join('; ')} | grip ${x.runner.grip.length} heap ${x.runner.heap.length} arch ${x.corp.archives.faceUp.length}`);
    }
    console.log(`  keep->trash by part: ${(Object.keys(k0) as (keyof typeof k0)[]).map(k => `${k} ${f(k1[k] - k0[k])}`).join(', ')}; corp clicks ${boards[0].corp.clicks}->${boards[1].corp.clicks} counters ${JSON.stringify(boards[1].corp.identity.tokens)} runner clicks ${boards[0].runner.clicks}->${boards[1].runner.clicks}`);
    // the card's and the credits' parts of the board difference
    const keep = structuredClone(s);
    const id = (p as any).cardInstanceId ?? (p as any).card?.instanceId ?? (p as any).source?.instanceId;
    const root = Object.values(keep.corp.servers).find(v => v.root.some(c => c.instanceId === id));
    if (root) {
      const c = root.root.find(x => x.instanceId === id)!;
      console.log(`  card ${c.cardCode}: corpCardValue runner left=${f(corpCardValue(c, s, 'runner', true))} default=${f(corpCardValue(c, s, 'runner'))} corp view=${f(corpCardValue(c, s, 'corp'))}`);
      const gone = structuredClone(s);
      const r2 = Object.values(gone.corp.servers).find(v => v.root.some(x => x.instanceId === id))!;
      r2.root = r2.root.filter(x => x.instanceId !== id);
      const cost = (p as any).trashCost ?? 0;
      const poorer = structuredClone(s);
      poorer.runner.credits -= cost;
      const e0 = evaluate(s, 'runner');
      console.log(`  evaluate: card part ${f(evaluate(gone, 'runner') - e0)} (corpCardValue left ${f(corpCardValue(c, s, 'runner', true))}), credits part ${f(evaluate(poorer, 'runner') - e0)} (creditCost ${f(creditCost(s, cost))})`);
      const parts = (x: GameState) => ({
        rCredits: sideCreditValue(x, 'runner', 'runner'), rHand: handAndClicks(x, 'runner', 'runner'), rTags: -tagsWorth(x, 'runner'), rRig: runnerRigValue(x),
        cCredits: -sideCreditValue(x, 'corp', 'runner'), cHand: -handAndClicks(x, 'corp', 'runner'),
      });
      const a = parts(s), b = parts(poorer);
      const rows = (Object.keys(a) as (keyof typeof a)[]).map(k => `${k} ${f(b[k] - a[k])}`);
      for (const v of Object.values(s.corp.servers)) {
        for (const [i, ice] of v.ice.entries()) { const d = iceWorth(s, ice, 'runner') - iceWorth(poorer, poorer.corp.servers[v.id].ice[i], 'runner'); if (Math.abs(d) > 1e-6) rows.push(`ice ${v.id}/${ice.cardCode} ${f(d)}`); }
        for (const [i, rc] of v.root.entries()) { const d = corpCardValue(rc, s, 'runner') - corpCardValue(poorer.corp.servers[v.id].root[i], poorer, 'runner'); if (Math.abs(d) > 1e-6) rows.push(`root ${v.id}/${rc.cardCode} ${f(d)}`); }
      }
      const clock = (x: GameState) => -(flatlineWorth(x) * flatlineOdds(x, lifeGrip(x), true));
      rows.push(`clock ${f(clock(poorer) - clock(s))}`);
      rows.push(`corpBoard ${f(corpBoardValue(s, 'runner') - corpBoardValue(poorer, 'runner'))}`, `runner side ${f(sideStrength(poorer, 'runner', 'runner') - sideStrength(s, 'runner', 'runner'))}`, `corp side ${f(sideStrength(s, 'corp', 'runner') - sideStrength(poorer, 'corp', 'runner'))}`);
      console.log(`  credits part by term: ${rows.join(', ')}`);
    }
  }
  const before = g.state;
  const sv = !before.activeRun && !p ? serverValue(before, SERVER, 0, (agents.runner as any).memory) : NaN;
  const n = before.actionLog?.length ?? 0;
  if (!g.step()) break;
  const log = (g.state.actionLog ?? []).slice(n).map((e: any) => (typeof e === 'string' ? e : e.text ?? JSON.stringify(e))).join(' | ');
  if (before.activePlayer === 'runner' && (!before.priority || before.priority.side === 'runner'))
    console.log(`T${before.turnNumber} cr ${before.runner.credits} cl ${before.runner.clicks}${Number.isNaN(sv) ? '' : ` serverValue(${SERVER}) ${f(sv)}`}${before.activeRun ? ` [run ${before.activeRun.server} ${before.activeRun.phase}]` : ''}: ${log.slice(0, 260)}`);
}

