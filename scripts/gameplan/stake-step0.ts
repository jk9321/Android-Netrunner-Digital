/**
 * Step 0 of the ice-follows-stake plan (fixes/corp-gameplan-1217/ice-follows-stake-plan.md, Corp coord 20:30Z): on the
 * who-ices boards (g3 deals, beta play unchanged), at each Corp main-phase decision with an agenda and an ice in HQ, the
 * gameplan order (candidates.ts corpCandidates, no held line) asked four ways: base, A (a bare central competes with the
 * scoring remote by the points protected), B (the paid test counts the server's other unrezzed ice), A+B. For each: the
 * first ice candidate (server, section, behind or not) and the first candidate of all. With the board's goal case, HQ
 * agendas, the scoring remote and its gap. One JSON line a decision ("dec"), one a game. Measurement only: play is beta's.
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/stake-step0.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { gameplanGoal, scoringShort } from '../../src/ai/corp/placement';
import { scoringRemote } from '../../src/ai/corp/lines';
import { STEP0, corpCandidates } from '../../src/ai/corp/candidates';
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
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.activeRun && s.corp.clicks > 0;
const where = (a: Record<string, unknown>) => (a.asNewRemote || !a.targetServerId ? 'new' : String(a.targetServerId));

function ask(s: GameState, a: boolean, b: boolean, t = false) {
  STEP0.a = a;
  STEP0.b = b;
  STEP0.trashAfford = t;
  try {
    const v = corpDecisionView(structuredClone(s));
    return asSide('corp', () => inDecision(v, 'corp', () => {
      const cands = corpCandidates(v, getLegalActions(v, 'corp'), { held: null, freeExhausted: false });
      const ice = cands.findIndex(c => c.action.type === 'INSTALL_CARD' && v.corp.hq.some(h => h.instanceId === (c.action as { cardInstanceId?: string }).cardInstanceId && typeOf(h) === 'ice'));
      const first = cands[0];
      const fi = ice >= 0 ? cands[ice] : null;
      const cls = (to: string) => (to === 'new' ? 'new' : to.startsWith('remote') ? (to === scoringRemote(v, true)?.id ? 'scoring' : 'remote') : to);
      return {
        ice: fi ? { rank: ice, to: cls(where(fi.action as never)), section: fi.section, behind: !!(fi as { behind?: boolean }).behind, card: (fi.action as { cardInstanceId?: string }).cardInstanceId } : null,
        first: first ? { type: first.action.type, section: first.section, to: first.action.type === 'INSTALL_CARD' ? cls(where(first.action as never)) : null } : null,
      };
    }));
  } finally {
    STEP0.a = false;
    STEP0.b = false;
    STEP0.trashAfford = false;
  }
}

for (const [seed, corpName, runnerName] of deals) {
  const t0 = Date.now();
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let n = 0;
  let pending: Record<string, unknown> | null = null;
  withDiagnostics(d => {
  const decidedNow: string[] = [];
  d.onDecided = step => void decidedNow.push(step);
  for (let k = 0; k < 20000; k++) {
    const s = gr.state;
    if (s.winner) break;
    decidedNow.length = 0;
    if (isMain(s) && s.corp.hq.some(c => typeOf(c) === 'agenda') && s.corp.hq.some(c => typeOf(c) === 'ice')) {
      const info = asSide('corp', () => inDecision(s, 'corp', () => {
        const v = corpDecisionView(structuredClone(s));
        const goal = gameplanGoal(v);
        const sr = scoringRemote(v, true);
        return { case: goal?.kind ?? null, scoring: sr?.id ?? null, scoringIce: sr?.ice.length ?? 0, short: sr ? !!scoringShort(v) : null };
      }));
      const out = { base: ask(s, false, false), a: ask(s, true, false), b: ask(s, false, true), ab: ask(s, true, true), at: ask(s, true, false, true), abt: ask(s, true, true, true) };
      n++;
      pending = { kind: 'dec', seed, turn: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, hqSize: s.corp.hq.length, handLimit: s.corp.handSizeLimit, hqAgendas: s.corp.hq.filter(c => typeOf(c) === 'agenda').length, ...info, ...out };
    }
    if (!gr.step()) break;
    if (pending) {
      const act = gr.last as { type: string; targetServerId?: string; asNewRemote?: boolean; cardInstanceId?: string } | undefined;
      console.log(JSON.stringify({ ...pending, by: [...decidedNow], played: act ? { type: act.type, to: act.type === 'INSTALL_CARD' ? where(act as never) : null, card: act.cardInstanceId ?? null } : null }));
      pending = null;
    }
  }
  });
  const s = gr.state;
  console.log(JSON.stringify({ kind: 'game', seed, corp: corpName, runner: runnerName, winner: s.winner, turns: s.turnNumber, decisions: n, secs: Math.round((Date.now() - t0) / 1000) }));
}
