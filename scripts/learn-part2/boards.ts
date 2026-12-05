/**
 * Learned round 1 part 2 step 0, the replayed boards (build bar: the compare fixes the brief's replayed boards): the
 * brief's due-diligence boards (reviewPins LEO + The Red Room, the report's HQ at 0 and 2 Runner clicks, 3 Send a
 * Message), the red team's probe 2(b) (S3: The Red Room with 2 counters, an iceless HQ, 1 and 2 clicks left) and the F192
 * board (M6: Brân and Event Horizon on HQ, 0 clicks). For each: today's call (the copy's chooseRez) and the compare's
 * gains per use (lib.ts, L0/L1/L2, cost 0), the gate facts, and the compare's pick (L2, S3 gate, stopCardKept K).
 *
 *   npx vite-node scripts/learn-part2/boards.ts            (K=0)
 *   ARGS="K=1.5" npx vite-node scripts/learn-part2/boards.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GameState, activePrompt, createCardInstance, executeAction, getLegalActions } from '../../src/core';
import { installCorpForTest, installIceForTest, newGame, setIdentity, startRunnerTurn } from '../../tests/helpers';
import { FORMS, STOPPERS, afterBoard, afterValue, codeOf, letIn, legalStoppers, loadTree, makeTree, otherUseLeft, r2 } from './lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const K = Number(process.env.K ?? 0);
const C = { LEO: '35035', RED_ROOM: '36045', BRAN: '30039', OFFWORLD: '30067', SAM: '30069', PALISADE: '30072', EH: '36058' };
const REPORT_HQ = [C.OFFWORLD, C.OFFWORLD, C.PALISADE, C.PALISADE, C.PALISADE, C.PALISADE];

function board(setup: (s: GameState) => void): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 0;
  s.corp.credits = 20;
  s.turnNumber = 7;
  setup(s);
  return s;
}
function toWindow(s0: GameState): GameState {
  startRunnerTurn(s0);
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
  for (let i = 0; i < 30 && s.activeRun && !(s.activeRun.phase === 'approach_server' && s.priority?.holder === 'corp'); i++) {
    const p = activePrompt(s);
    const la = getLegalActions(s, p ? p.side : (s.priority?.holder ?? 'runner'));
    s = executeAction(s, la.find(x => x.type === 'BIOROID_BREAK') ?? la.find(x => x.type === 'CONTINUE_RUN') ?? la.find(x => x.type === 'PASS') ?? la[0]);
  }
  if (!(s.activeRun?.phase === 'approach_server' && s.priority?.holder === 'corp')) throw new Error('board did not reach the window');
  return s;
}
/** The reviewPins board: LEO, Brân on HQ, The Red Room on R&D with `rr` counters; `clicks` the Runner's turn clicks. */
const atHq = (hq: string[], clicks?: number, rr = 1, opts: { leo?: boolean; bran?: boolean } = {}) =>
  toWindow(
    board(st => {
      if (opts.leo ?? true) setIdentity(st, 'corp', C.LEO);
      if (clicks !== undefined) st.runner.maxClicks = clicks;
      if (opts.bran ?? true) installIceForTest(st, C.BRAN, 'hq', true);
      if (rr > 0) {
        const id = installCorpForTest(st, C.RED_ROOM, 'rd', true);
        st.corp.servers.rd.root.find(c => c.instanceId === id)!.tokens = { power: rr };
      }
      st.corp.hq = hq.map(code => createCardInstance(st, code));
    }),
  );
const withHorizon = (s0: GameState) => {
  const s = structuredClone(s0);
  s.corp.servers.hq.ice.push(Object.assign(createCardInstance(s, C.EH), { isRezzed: true }));
  return s;
};

async function main() {
  const t = await loadTree(makeTree('.p2-boards'));
  const boards: [string, GameState][] = [
    ['report HQ, 0 clicks (LEO v Red Room)', atHq(REPORT_HQ)],
    ['report HQ, 2 clicks left', atHq(REPORT_HQ, 6)],
    ['3 Send a Message, 0 clicks', atHq([C.SAM, C.SAM, C.SAM])],
    ['probe 2(b): Red Room x2, iceless HQ, 3 SAM, 1 click left', atHq([C.SAM, C.SAM, C.SAM], 2, 2, { leo: false, bran: false })],
    ['probe 2(b): the same, 2 clicks left', atHq([C.SAM, C.SAM, C.SAM], 3, 2, { leo: false, bran: false })],
    ['F192: Brân + Event Horizon on HQ, report HQ, 0 clicks', withHorizon(atHq(REPORT_HQ, undefined, 0))],
  ];
  for (const [name, s] of boards) {
    const today = (() => {
      const a: any = t.createAgent('corp', 'normal').chooseRez(structuredClone(s), t.rezCandidates(s, 'approach_server'));
      return a?.type === 'USE_ABILITY' ? STOPPERS[codeOf(t, s, a) ?? ''] : (a?.type ?? 'keep');
    })();
    const rows = t.asSide('corp', () =>
      t.inDecision(s, 'corp', () => {
        const run = s.activeRun!;
        const at = t.stakeServer(run);
        const lets = Object.fromEntries(FORMS.map(f => [f, letIn(t, s, f)]));
        const importance = t.serverImportance(s, at ? s.corp.servers[at] : undefined);
        const archivesAgenda = [...s.corp.archives.faceDown, ...s.corp.archives.faceUp].some((c: any) => t.core.cardDef(c).type_code === 'agenda');
        // Today's own gate for a gated card (rev 2's hybrid: counter and removeTag keep it)
        const gate = (f: any): boolean | null => {
          if (f?.cost.kind === 'counter') return importance >= 6 && (f.effect.kind === 'endRun' || (f.effect.kind === 'protectedTitles' ? !!t.perfectRecallTarget(s) : !archivesAgenda && run.server !== 'archives'));
          if (f?.cost.kind === 'removeTag') return importance >= 7 && f.effect.kind === 'endRun';
          return null;
        };
        return legalStoppers(t, s).map(a => {
          const code = codeOf(t, s, a)!;
          const after = afterBoard(t, s, a)!;
          const gain = Object.fromEntries(FORMS.map(f => [f, r2(afterValue(t, after, f) - lets[f])]));
          const clicksLeft = after.runner.clicks > 0;
          const hold = clicksLeft ? !!t.serverHold({ ...after, activeRun: null }, at, { when: 'restOfTurn' }).holds : null;
          const other = otherUseLeft(t, after, at);
          return { card: STOPPERS[code], cost: t.CARDS[code]?.stopper?.cost.kind, importance, gate: gate(t.CARDS[code]?.stopper), gain, clicksLeft, hold, other, lets: Object.fromEntries(FORMS.map(f => [f, r2(lets[f])])) };
        });
      }),
    );
    let best: { card: string; g: number } | null = null;
    for (const u of rows) {
      let g = Number(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0);
      if (u.clicksLeft && u.hold === false && !u.other) g = 0;
      if (g > 1e-9 && (!best || g > best.g + 1e-9 || (Math.abs(g - best.g) <= 1e-9 && u.card === 'LEO'))) best = { card: u.card, g };
    }
    // Rev 2's hybrid: LEO and Event Horizon by the price, the rest by today's gate; the highest L2 gain among those that fire
    let hy: { card: string; g: number } | null = null;
    for (const u of rows) {
      const g = Number(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0);
      const fires = u.gate === null ? !(u.clicksLeft && u.hold === false && !u.other) && g > 1e-9 : u.gate;
      if (fires && (!hy || g > hy.g + 1e-9 || (Math.abs(g - hy.g) <= 1e-9 && u.card === 'LEO'))) hy = { card: u.card, g };
    }
    console.log(`\n${name}: Runner clicks ${s.runner.clicks}; importance ${rows[0]?.importance}; today ${today}; compare (L2, S3, k ${K}) ${best ? `${best.card} (+${best.g.toFixed(2)})` : 'keep'}; hybrid ${hy ? `${hy.card} (${hy.g.toFixed(2)})` : 'keep'}`);
    console.log(`  letIn ${JSON.stringify(rows[0]?.lets)}`);
    for (const u of rows) console.log(`  ${u.card} (${u.cost}${u.gate === null ? ', priced' : `, today's gate ${u.gate ? 'fires' : 'holds'}`}): gains ${JSON.stringify(u.gain)}; clicks left ${u.clicksLeft}, hold ${u.hold}, other use left ${u.other}`);
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
