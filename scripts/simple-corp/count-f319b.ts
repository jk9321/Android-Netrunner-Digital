/**
 * F319 follow-up count (Corp coordinator 12-22 04:12Z), SimpleCorpAI v today's Runner on Standard deals, one JSON line a game:
 * - agendas discarded to hand size: the hand at the discard, and the non-agenda cards kept instead (by type);
 * - the basic draw click on a turn that ends in a discard: the rules' own pick or the look-ahead's, the hand and clicks at
 *   the draw, and whether the drawn card was kept (and what was thrown in its place) or thrown;
 * - Predictive Planogram's mode: the hand against the limit when it was chosen, and a discard that turn after it.
 *   DEALS=scripts/simple-corp/std-deals.json SHARD=0/4 bun scripts/simple-corp/count-f319b.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';

const ARGS = process.env.ARGS ?? '';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(process.env.DEALS ?? ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][];
const from = Number(process.env.FROM ?? 0);
const n = Number(process.env.N ?? deals.length);
const jobs = deals.slice(from, from + n).filter((_, i) => i % shards === shard);
const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const typeOf = (c: { cardCode: string }) => cardDef(c as never).type_code;
const titleOf = (s: GameState, id?: string) => {
  const c = id ? findCardAnywhere(s, id) : undefined;
  return c ? cardDef(c).title : '?';
};
const PLANOGRAM = 'Predictive Planogram';

for (const [seed, corpName, runnerName] of jobs) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corp = new SimpleCorpAI();
  const rules = new SimpleCorpAI({ search: false });
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
  const agendaDiscards: { turn: number; hq: number; limit: number; agendas: number; keptNonAgenda: Record<string, number>; thrownOther: number }[] = [];
  const draws: { turn: number; rulesPick: boolean; hq: number; limit: number; clicks: number; drawn: string; fate?: string; thrown?: string[] }[] = [];
  const planograms: { turn: number; hq: number; limit: number; clicks: number; mode: string; discardAfter?: number }[] = [];
  let turnDraws: typeof draws = [];
  let turnPlanos: typeof planograms = [];
  let lastCorpTurn = -1;
  let steps = 0;
  let planoPending = false;
  for (; steps < 20000; steps++) {
    const s = gr.state;
    if (s.winner) break;
    if (s.activePlayer === 'corp' && s.turnNumber !== lastCorpTurn) {
      lastCorpTurn = s.turnNumber;
      turnDraws = [];
      turnPlanos = [];
    }
    const prompt = activePrompt(s);
    // The rules' own pick on a main-phase board (the look-ahead's first candidate)
    const main = s.activePlayer === 'corp' && !prompt && !s.activeRun && !s.turnStep && s.corp.clicks > 0;
    const hqBefore = new Set(s.corp.hq.map(c => c.instanceId));
    if (!gr.step()) break;
    const a = gr.state;
    const act = gr.last as GameAction & { cardInstanceId?: string; choice?: { kind?: string; cardInstanceIds?: string[]; optionId?: string } };
    if (act.player !== 'corp') continue;
    if (main && act.type === 'DRAW_CARD') {
      const drawnCard = a.corp.hq.find(c => !hqBefore.has(c.instanceId));
      const rulesFirst = rules.rankMain(s)[0]?.action;
      draws.push({ turn: s.turnNumber, rulesPick: rulesFirst?.type === 'DRAW_CARD', hq: s.corp.hq.length, limit: s.corp.handSizeLimit, clicks: s.corp.clicks, drawn: drawnCard ? `${typeOf(drawnCard)}:${drawnCard.instanceId}` : '?' });
      turnDraws.push(draws[draws.length - 1]);
    }
    if (main && act.type === 'PLAY_OPERATION_OR_EVENT' && titleOf(s, act.cardInstanceId) === PLANOGRAM) planoPending = true;
    else if (planoPending && act.type === 'RESOLVE_PROMPT') {
      planoPending = false;
      const drew = a.corp.hq.filter(c => !hqBefore.has(c.instanceId)).length > 0;
      planograms.push({ turn: s.turnNumber, hq: s.corp.hq.length, limit: s.corp.handSizeLimit, clicks: s.corp.clicks, mode: drew ? 'draw' : a.corp.credits > s.corp.credits ? 'credits' : `other:${act.choice?.optionId ?? ''}` });
      turnPlanos.push(planograms[planograms.length - 1]);
    }
    if (act.type === 'RESOLVE_PROMPT' && act.choice?.kind === 'discard' && (act.choice.cardInstanceIds ?? []).length) {
      const ids = act.choice.cardInstanceIds!;
      const thrown = ids.map(id => findCardAnywhere(a, id)!).filter(Boolean);
      const kept = a.corp.hq;
      const agendas = thrown.filter(c => typeOf(c) === 'agenda').length;
      if (agendas) {
        const keptNonAgenda: Record<string, number> = {};
        for (const c of kept) if (typeOf(c) !== 'agenda') keptNonAgenda[typeOf(c)] = (keptNonAgenda[typeOf(c)] ?? 0) + 1;
        agendaDiscards.push({ turn: s.turnNumber, hq: s.corp.hq.length, limit: s.corp.handSizeLimit, agendas, keptNonAgenda, thrownOther: thrown.length - agendas });
      }
      for (const d of turnDraws) {
        const id = d.drawn.split(':')[1];
        d.fate = ids.includes(id) ? 'thrown' : 'kept';
        d.thrown = thrown.map(c => typeOf(c));
      }
      for (const p of turnPlanos) p.discardAfter = ids.length;
    }
  }
  console.log(JSON.stringify({ seed, corp: corpName, runner: runnerName, winner: gr.state.winner, steps, agendaDiscards, draws: draws.filter(d => d.fate), drawsAll: draws.length, planograms }));
}
