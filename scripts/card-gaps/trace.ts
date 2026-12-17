/**
 * Card gaps 12-17 (brief netrunner-ai/fixes/card-gaps-1217/brief.md): the counted reason a support card is not played.
 * Plays AI v AI games on the deals whose Corp deck holds one of CARDS and, at each Corp main decision where one of its
 * actions is legal, writes one JSON line: the order's filing of its best entry (line, behind, support, effect, play
 * value v against the credit test's bar), whether the order dropped it (placesNothing), what filled the support slot,
 * who took the click, and, where the look-ahead ran and offered it, its value against the pick's.
 *   CARDS="Neurospike,Flood+the+Market" (+ for a space) npx vite-node scripts/card-gaps/trace.ts -- [DEALS=...] [PLAN_OFF=...] [SHARD=k/n]
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { applyPlanOff } from '../../src/ai/synergy';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { readArgs } from '../untangle/trees';
import { asRanked, corpCandidates, placesNothing, plannerIntake, supportPlay } from '../../src/ai/corp/candidates';
import { keptActions } from '../../src/ai/corp/legal';
import { evaluate } from '../../src/ai/evaluate';
import { simulate } from '../../src/ai/prompts';
import { TurnFlag, turnFlag } from '../../src/core/engine/cardEffects';
import { countersOneUsePlaces } from '../../src/ai/cards';
import { turnKey } from '../../src/core/engine/helpers';

readArgs();
applyPlanOff(process.env.PLAN_OFF ?? '');
const CARDS = new Set((process.env.CARDS ?? '').split(',').map(s => s.replace(/\+/g, ' ').trim()).filter(Boolean));
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = readFileSync(process.env.DEALS ?? 'scripts/support-gate/deals-142.txt', 'utf8').split('\n').filter(l => l.trim()).map(l => {
  const [corp, runner, seed] = l.trim().split(/\s+/);
  return { corp, runner, seed: Number(seed) };
}).filter(d => deckHas(deckOf(d.corp).cards));
function deckHas(cards: unknown): boolean {
  if (!Array.isArray(cards)) return Object.keys(cards as object).some(t => CARDS.has(t));
  return cards.some((c: { code?: string; cardCode?: string; title?: string }) => {
    if (c.title) return CARDS.has(c.title);
    try { return CARDS.has(cardDef({ cardCode: c.code ?? c.cardCode } as CardInstance).title); } catch { return false; }
  });
}
const MAX = Number(process.env.MAX ?? 1e9);

const servers = (s: GameState) => Object.values(s.corp.servers);
const installed = (s: GameState) => servers(s).flatMap(v => [...v.ice, ...v.root]);
const cardOf = (s: GameState, id: string | undefined) => (id ? [...s.corp.hq, ...installed(s), ...s.corp.scoreArea].find(c => c.instanceId === id) : undefined);
const idOf = (a: GameAction) => (a as { cardInstanceId?: string }).cardInstanceId;
const titleOf = (s: GameState, a: GameAction) => { const c = cardOf(s, idOf(a)); return c ? cardDef(c).title : ''; };
const same = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);
const show = (s: GameState, a: GameAction | null | undefined) => (a ? `${a.type} ${titleOf(s, a)}${'targetServerId' in a && a.targetServerId ? '@' + a.targetServerId : ''}${'asNewRemote' in a && a.asNewRemote ? '@new' : ''}` : '-');
const CHANCE: Record<string, (s: GameState, c: CardInstance) => boolean> = {
  Neurospike: s => turnFlag(s, TurnFlag.agendaPointsScored) > 0,
  'Flood the Market': (s, c) => countersOneUsePlaces(c.cardCode, s) >= 2,
  'Seamless Launch': s => servers(s).some(v => v.root.some(c => cardDef(c).type_code === 'agenda' && c.installedTurn !== turnKey(s))),
};

let printed = 0;
for (let i = 0; i < deals.length && printed < MAX; i++) {
  if (i % shards !== shard) continue;
  const deal = deals[i];
  const diag = installDiagnostics();
  let cands: { values: number[]; actions: GameAction[] } | null = null;
  let orderSeen: { view: GameState; ranked: ReturnType<typeof asRanked> } | null = null;
  let step: string | null | undefined;
  diag.onCandidates = (side, values, actions) => { if (side === 'corp' && !cands) cands = { values: [...values], actions: [...actions] }; };
  diag.onDecided = by => (step = by);
  diag.onOrder = (view, ranked) => { if (!orderSeen) orderSeen = { view, ranked: ranked as ReturnType<typeof asRanked> }; };
  const gr = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deckOf(deal.corp), deckOf(deal.runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 8000 && !gr.state.winner && gr.state.turnNumber <= 60; n++) {
    const s = gr.state;
    const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.corp.clicks > 0 && s.turnStep?.kind !== 'corp_turn_start';
    const legal = main ? getLegalActions(s, 'corp') : [];
    const mine = legal.filter(a => ['PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'ADVANCE_CARD'].includes(a.type) && CARDS.has(titleOf(s, a)) && !(a.type === 'ADVANCE_CARD' && cardDef(cardOf(s, idOf(a))!).type_code === 'agenda'));
    cands = null; orderSeen = null;
    step = null;
    if (!gr.step()) break;
    if (!mine.length) continue;
    const pick = gr.last;
    const view = (orderSeen as { view: GameState } | null)?.view ?? s;
    const ranked = (orderSeen as { ranked: ReturnType<typeof asRanked> } | null)?.ranked ?? [];
    // The order recomputed on the view, for play values (held line left out: values only)
    const kept = keptActions(view, getLegalActions(view, 'corp'));
    const order = corpCandidates(view, kept, { held: null, freeExhausted: false });
    const credit = kept.find(a => a.type === 'GAIN_CREDIT');
    const before = evaluate(view, 'corp');
    const creditV = credit ? evaluate(simulate(view, credit)!, 'corp') - before : 0;
    const open = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
    const intake = plannerIntake(open, 4);
    const supportSlot = [...intake.slots].find(([, k]) => k === 'support')?.[0];
    const byCard = new Map<string, GameAction[]>();
    for (const a of mine) (byCard.get(titleOf(s, a) + '|' + a.type) ?? byCard.set(titleOf(s, a) + '|' + a.type, []).get(titleOf(s, a) + '|' + a.type)!).push(a);
    for (const [key, acts] of byCard) {
      const [title, type] = key.split('|');
      const entries = order.filter(o => acts.some(a => same(a, o.action)));
      const best = entries[0];
      const pos = best ? order.indexOf(best) : -1;
      const nothing = acts.filter(a => { const after = simulate(view, a); return after ? placesNothing(view, a, after) : false; }).length;
      const effects = acts.filter(a => { const after = simulate(view, a); return after ? supportPlay(view, a, after) : false; }).length;
      const offered = cands ? (cands as { actions: GameAction[] }).actions.map((c, j) => ({ c, j })).filter(x => acts.some(a => same(a, x.c))) : [];
      const cc = cands as { values: number[]; actions: GameAction[] } | null;
      const bestV = cc ? Math.max(...cc.values) : null;
      const card = cardOf(s, idOf(acts[0]))!;
      const rec = {
        deal: `${deal.corp} ${deal.runner} ${deal.seed}`, t: s.turnNumber, clicks: s.corp.clicks, cr: s.corp.credits, title, type,
        chance: CHANCE[title]?.(s, card) ?? null, n: acts.length, inOrder: entries.length, placesNothing: nothing, supportPlay: effects,
        line: best?.line ?? null, behind: best?.behind ?? null, support: best?.support ?? null, v: best ? +(-best.keys[0]).toFixed(2) : null, bar: +((best ? Math.max(0, 1) : 1) * creditV).toFixed(2), pos, of: order.length,
        inIntake: intake.picked.some(p => acts.some(a => same(a, p.action))), slotHeldBy: supportSlot ? show(view, supportSlot.action) : null,
        step, picked: show(s, pick), played: !!pick && acts.some(a => same(a, pick)),
        look: cc ? { offered: offered.map(x => +cc.values[x.j].toFixed(2)), best: bestV !== null ? +bestV.toFixed(2) : null, bestAct: show(view, cc.actions[cc.values.indexOf(bestV!)]), k: cc.actions.length } : null,
      };
      console.log(JSON.stringify(rec));
      printed++;
    }
  }
}
