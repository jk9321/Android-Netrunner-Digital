/**
 * Step 0 of "bank rez money while out of reach" (Jeff 12-19 02:45Z; Corp coord brief): whole games from the deal list,
 * Normal v Normal, the bank step on (play=on) or off (play=off: beta play). At each Corp main-phase decision with an
 * agenda in HQ and the goal out of reach: whether the step fires (placement.ts bankShort) and what was played (by which
 * step), and where it fires whether the remote would hold with its rez money paid (serverHold at 999 credits). Each Corp turn: credit clicks, credits from the bank step, ice installed (central / remote), draws, the goal at its
 * first decision, whether the step fired, and at its end (the board the Runner's next turn starts on) the scoring
 * remote's ice: rezzed, unrezzed cost, the share rezzed or rezzable on the credits held (cheapest first), and its hold
 * (serverHold, runner's turn, those credits): holds and margin. One JSON line a decision ("dec"), a turn, a game.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 PLAY=on npx vite-node scripts/gameplan/bank-step0.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, activePrompt, cardDef, createInitialGameState, rezCostOf } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { BANK, bankShort, gameplanGoal } from '../../src/ai/corp/placement';
import { scoringRemote } from '../../src/ai/corp/lines';
import { serverHold } from '../../src/ai/corp/hold';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const PLAY = (process.env.PLAY ?? process.env.ARGS?.match(/play=(\w+)/)?.[1] ?? 'on') === 'on';
BANK.on = PLAY;
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const pts = (area: CardInstance[]) => area.reduce((k, c) => k + (cardDef(c).agenda_points ?? 0), 0);
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0;
const CENTRAL = new Set(['hq', 'rd', 'archives']);
const corpView = <T>(s: GameState, f: (v: GameState) => T): T => asSide('corp', () => inDecision(s, 'corp', () => f(corpDecisionView(structuredClone(s)))));

function kindOf(before: GameState, a: { type: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean } | undefined): string {
  if (!a) return 'none';
  if (a.type === 'INSTALL_CARD') {
    const card = before.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    const t = card ? typeOf(card) : 'card';
    if (t === 'ice') return a.asNewRemote || !a.targetServerId ? 'iceNew' : CENTRAL.has(a.targetServerId) ? 'iceCentral' : 'iceRemote';
    return 'install-' + t;
  }
  return a.type === 'GAIN_CREDIT' ? 'credit' : a.type === 'DRAW_CARD' ? 'draw' : a.type;
}

function remoteEnd(b: GameState) {
  return corpView(b, v => {
    const sr = scoringRemote(v, true);
    if (!sr) return { scoring: null };
    const ice = v.corp.servers[sr.id]?.ice ?? [];
    const rezzed = ice.filter(c => c.isRezzed).length;
    const costs = ice.filter(c => !c.isRezzed).map(c => rezCostOf(v, c)).sort((x, y) => x - y);
    let left = v.corp.credits, can = 0;
    for (const c of costs) if (c <= left) { left -= c; can++; } else break;
    const h = serverHold(v, sr.id, { when: 'runnerTurn', corpCredits: v.corp.credits });
    return { scoring: sr.id, ice: ice.length, rezzed, due: costs.reduce((k, c) => k + c, 0), rezzable: ice.length ? (rezzed + can) / ice.length : null, holds: h.holds, margin: Number.isFinite(h.margin) ? h.margin : null };
  });
}

for (const [seed, corpName, runnerName] of deals) {
  const t0 = Date.now();
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  type Turn = { turn: number; credit: number; bankCredit: number; draw: number; iceCentral: number; iceRemote: number; startCredits: number; goal: string | null; hqAgendas: number; fired: number };
  let turn: Turn | null = null;
  const closeTurn = (b: GameState) => {
    if (!turn) return;
    console.log(JSON.stringify({ kind: 'turn', seed, play: PLAY ? 'on' : 'off', ...turn, endCredits: b.corp.credits, ...remoteEnd(b) }));
    turn = null;
  };
  withDiagnostics(d => {
    const step = { last: '' };
    d.onDecided = name => void (step.last = name);
    for (let k = 0; k < 20000; k++) {
      if (gr.state.winner) break;
      const before = gr.state;
      step.last = '';
      if (before.activePlayer === 'corp' && before.phase === 'corp_turn' && !turn) turn = { turn: before.turnNumber, credit: 0, bankCredit: 0, draw: 0, iceCentral: 0, iceRemote: 0, startCredits: before.corp.credits, goal: null, hqAgendas: 0, fired: 0 };
      let dec: Record<string, unknown> | null = null;
      if (turn && isMain(before) && before.corp.hq.some(c => typeOf(c) === 'agenda')) {
        const info = corpView(before, v => {
          const g = gameplanGoal(v);
          const fires = !!g && bankShort(v, g);
          // Whether the remote would hold on the Runner's next turn with its rez money paid (the step's premise)
          const paidHolds = fires && g?.scoring ? serverHold(v, g.scoring.id, { when: 'runnerTurn', corpCredits: 999 }).holds : null;
          return { goal: g?.kind ?? null, fires, paidHolds };
        });
        if (turn.goal === null) { turn.goal = info.goal; turn.hqAgendas = before.corp.hq.filter(c => typeOf(c) === 'agenda').length; }
        if (info.goal === 'out') dec = { kind: 'dec', seed, play: PLAY ? 'on' : 'off', turn: before.turnNumber, clicks: before.corp.clicks, credits: before.corp.credits, fires: info.fires, paidHolds: info.paidHolds };
        if (info.fires) turn.fired++;
      }
      if (!gr.step()) break;
      const act = gr.last as { type: string; player?: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean } | undefined;
      if (dec) console.log(JSON.stringify({ ...dec, by: step.last, played: kindOf(before, act) }));
      if (turn && act && act.player === 'corp') {
        const kind = kindOf(before, act);
        if (kind === 'credit') { turn.credit++; if (step.last === 'goalStep') turn.bankCredit++; }
        if (kind === 'draw') turn.draw++;
        if (kind === 'iceCentral') turn.iceCentral++;
        if (kind === 'iceRemote' || kind === 'iceNew') turn.iceRemote++;
      }
      if (turn && gr.state.activePlayer === 'runner') closeTurn(gr.state);
    }
  });
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, play: PLAY ? 'on' : 'off', corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, corpPts: pts(s.corp.scoreArea), runnerPts: pts(s.runner.scoreArea), scored: s.corp.scoreArea.filter(c => typeOf(c) === 'agenda').length, stolen: s.runner.scoreArea.filter(c => typeOf(c) === 'agenda').length, secs: Math.round((Date.now() - t0) / 1000) }));
}
