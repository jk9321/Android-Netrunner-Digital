/**
 * Build 1 and 2 of the Corp support-card roadmap: the per-card count Jeff asked for (12-14, "visibility"), before vs
 * after on the same deals. Extends weak-decks-1214/support-count/support.ts (same per-decision questions) with
 * installed cards' abilities and advances, the order's filing (diagnostics onOrder: the order the deciding Corp read),
 * and on-board use of assets and upgrades. One JSON line per deal.
 *
 *   SHARD=k/n npx vite-node scripts/support-gate/count.ts -- [DEALS=scripts/support-gate/deals-142.txt] [PLAN_OFF=a,b] [GAMES=1]
 *   node scripts/support-gate/count-sum.mjs base=<dir or files> arm=<dir or files>
 * On CI: AI script, script support-gate/count, split 256, plan_off as the arm needs; OUT_DIR gets <seed>.json per deal.
 *
 * Per card title, by kind:
 *  - play (operations), use (abilities of installed cards), advance (ice and assets): decisions it was legal at a Corp
 *    main decision, of those the order filed it behind, offered to the search (a first move of the look-ahead's
 *    candidates), decided with no look-ahead, played; turns started in HQ (operations) or installed (abilities, advances).
 *  - assets and upgrades: installs, of those into an iced server, rezzes, ability uses, trashed or stolen by the Runner,
 *    and for upgrades whether an agenda shared their server at any point while installed; trashed by the Corp's own
 *    install over them (ownTrash, rule 8.5.6a); for upgrades, agendas installed into their iceless remote (tollAgenda).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, findCardAnywhere, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { applyPlanOff } from '../../src/ai/synergy';
import { cardSynergy } from '../../src/ai/synergyTags';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { readArgs } from '../untangle/trees';
import { TurnFlag, turnFlag } from '../../src/core/engine/cardEffects';
import { turnKey } from '../../src/core/engine/helpers';
import { countersOneUsePlaces } from '../../src/ai/cards';
import { scoreNowLine } from '../../src/ai/winNow';

readArgs();
applyPlanOff(process.env.PLAN_OFF ?? '');
const deckOf = (id: string) => {
  const d = [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id);
  if (!d) throw new Error(`no deck ${id}`);
  return d;
};
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const dealFile = process.env.DEALS ?? 'scripts/support-gate/deals-142.txt';
const games = Number(process.env.GAMES ?? 1);
const deals = readFileSync(dealFile, 'utf8').split('\n').filter(l => l.trim()).flatMap(l => {
  const [corp, runner, seed] = l.trim().split(/\s+/);
  return Array.from({ length: games }, (_, g) => ({ corp, runner, seed: Number(seed) + 1000 * g }));
});

// Abilities and advances by the card's type: ice and scored agendas apart (the agenda + ice count, 12-14)
type Kind = 'play' | 'use' | 'use-ice' | 'use-agenda' | 'advance' | 'advance-ice';
type Row = { turns: number; legal: number; behind: number; offered: number; noSearch: number; played: number; playedBehind: number; chanceTurns: number; playedChance: number; by: Record<string, number> };
type Board = { installs: number; iced: number; newRemote: number; agendaRoot: number; rezzes: number; uses: number; fired: number; trashed: number; withAgenda: number; upgrades: number; ownTrash: number; tollAgenda: number };
const SUPPORT_TYPES = new Set(['PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'ADVANCE_CARD']);
const servers = (s: GameState) => Object.values(s.corp.servers);
const installed = (s: GameState) => servers(s).flatMap(v => [...v.ice, ...v.root]);
const findInstalled = (s: GameState, id: string) => installed(s).find(c => c.instanceId === id);
const serverOf = (s: GameState, id: string) => servers(s).find(v => [...v.ice, ...v.root].some(c => c.instanceId === id));
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const idOf = (a: GameAction) => (a as { cardInstanceId?: string }).cardInstanceId;
/** The card a support action names and its kind, or null (an advance on an agenda is the agenda's line, not support). */
function supportOf(s: GameState, a: GameAction): { title: string; kind: Kind } | null {
  if (!SUPPORT_TYPES.has(a.type)) return null;
  const id = idOf(a);
  const card = id ? (s.corp.hq.find(c => c.instanceId === id) ?? findInstalled(s, id) ?? s.corp.scoreArea.find(c => c.instanceId === id)) : undefined;
  if (!card) return null;
  if (a.type === 'ADVANCE_CARD' && typeOf(card) === 'agenda') return null;
  const t = typeOf(card);
  const kind: Kind = a.type === 'PLAY_OPERATION_OR_EVENT' ? 'play' : a.type === 'USE_ABILITY' ? (t === 'ice' ? 'use-ice' : t === 'agenda' ? 'use-agenda' : 'use') : t === 'ice' ? 'advance-ice' : 'advance';
  return { title: cardDef(card).title, kind };
}
/**
 * The chance a conditional card is for (coordinator 12-14: judge RD1/RD2 on the chances, not on turns in HQ), asked at a
 * main decision where the card's play is legal: Neurospike with X > 0 (points scored this turn), Flood the Market placing
 * 2 or more counters, Nanomanagement where its clicks make a score this turn possible that the turn has not without it,
 * Seamless Launch with an agenda installed on an earlier turn (its target list skips this turn's installs).
 */
const CHANCE: Record<string, (s: GameState, card: CardInstance) => boolean> = {
  Neurospike: s => turnFlag(s, TurnFlag.agendaPointsScored) > 0,
  'Flood the Market': (s, c) => countersOneUsePlaces(c.cardCode, s) >= 2,
  'Seamless Launch': s => Object.values(s.corp.servers).some(v => v.root.some(c => cardDef(c).type_code === 'agenda' && c.installedTurn !== turnKey(s))),
  Nanomanagement: (s, c) => !!scoreNowLine(s) && !scoreNowLine({ ...s, corp: { ...s.corp, hq: s.corp.hq.filter(x => x.instanceId !== c.instanceId) } }),
};
const same = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);

const outDir = process.env.OUT_DIR;
if (outDir) mkdirSync(outDir, { recursive: true });
for (let i = 0; i < deals.length; i++) {
  if (i % shards !== shard) continue;
  const deal = deals[i];
  const rows: Record<string, Row> = {};
  const row = (title: string, kind: Kind) => (rows[`${kind}|${title}`] ??= { turns: 0, legal: 0, behind: 0, offered: 0, noSearch: 0, played: 0, playedBehind: 0, chanceTurns: 0, playedChance: 0, by: {} });
  const boards: Record<string, Board> = {};
  const board = (title: string) => (boards[title] ??= { installs: 0, iced: 0, newRemote: 0, agendaRoot: 0, rezzes: 0, uses: 0, fired: 0, trashed: 0, withAgenda: 0, upgrades: 0, ownTrash: 0, tollAgenda: 0 });
  const upgradeWithAgenda = new Map<string, boolean>();
  const diag = installDiagnostics();
  let cands: GameAction[] | null = null;
  let order: { action: GameAction; behind: boolean; line: number }[] | null = null;
  const tallies = diag.planner;
  diag.onCandidates = (side, _values, actions) => {
    if (side === 'corp' && !cands) cands = [...actions];
  };
  let step: string | null | undefined;
  diag.onDecided = by => (step = by);
  // A plan-memory step: where it came from in the remembered line, and whether the order marked a support play at it
  let memFrom: string | null | undefined;
  diag.onMemoryStep = (from, support) => (memFrom = `${from}${support ? '+slot' : ''}`);
  diag.onOrder = (_state, ranked) => {
    if (!order) order = ranked.map(r => ({ action: r.action, behind: !!r.behind, line: r.line ?? 0 }));
  };
  const gr = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deckOf(deal.corp), deckOf(deal.runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let corpMs = 0, corpSteps = 0, lookaheads = 0, tollAgendas = 0, crashed: string | null = null;
  let turnSeen = '';
  const chanceSeen = new Set<string>();
  // Money (Jeff 12-14, moneyStep on/off): econ operations (the econ tag, as Q6's moneyPick reads it) held but not castable
  const econOps = (st: GameState) => st.corp.hq.filter(c => typeOf(c) === 'operation' && (cardSynergy(cardDef(c)).gives?.econ ?? 0) > 0);
  const uncastable = (st: GameState) => econOps(st).filter(c => (cardDef(c).cost ?? 0) > st.corp.credits);
  const money = { mainDecisions: 0, heldUncastable: 0, corpTurns: 0, brokeTurns: 0, stayedBroke: 0, spendThenStuck: 0 };
  let lastBroke = false;
  // Placers (part 1b): each real play or use of a card that places counters (countersOneUsePlaces), who took the click,
  // the installed agenda whose counters rose by the next main decision, and whether the Corp scored it by its next turn
  const placers: Record<string, { played: number; by: Record<string, number>; onAgenda: number; scoredNext: number }> = {};
  let placing: { title: string; turn: number; counters: Map<string, number> } | null = null;
  const watch: { title: string; id: string; turn: number }[] = [];
  const agendaCounters = (st: GameState) => new Map(Object.values(st.corp.servers).flatMap(v => v.root).filter(c => typeOf(c) === 'agenda').map(c => [c.instanceId, c.advancementCounters] as const));
  // The Corp turn under way: econ ops castable at its start, and whether it spent credits on a non-econ play
  let turn: { n: number; castable: Set<string>; spentOther: boolean } | null = null;
  const closeTurn = (st: GameState) => {
    if (!turn) return;
    const stuck = uncastable(st).some(c => turn!.castable.has(c.instanceId));
    if (turn.spentOther && stuck) money.spendThenStuck++;
    turn = null;
  };
  try {
    for (let n = 0; n < 8000 && !gr.state.winner && gr.state.turnNumber <= 60; n++) {
      const s = gr.state;
      const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.corp.clicks > 0 && s.turnStep?.kind !== 'corp_turn_start';
      // Turns started with the card in HQ (operations) or installed (cards with abilities or advances), once a turn by title
      if (main && turnSeen !== `${s.turnNumber}`) {
        turnSeen = `${s.turnNumber}`;
        chanceSeen.clear();
        money.corpTurns++;
        const broke = s.corp.credits < 5;
        if (broke) money.brokeTurns++;
        if (broke && lastBroke) money.stayedBroke++;
        lastBroke = broke;
        turn = { n: s.turnNumber, castable: new Set(econOps(s).filter(c => (cardDef(c).cost ?? 0) <= s.corp.credits).map(c => c.instanceId)), spentOther: false };
        const titles = new Set<string>();
        for (const c of s.corp.hq) if (typeOf(c) === 'operation') titles.add(`play|${cardDef(c).title}`);
        for (const a of getLegalActions(s, 'corp')) {
          const sup = supportOf(s, a);
          if (sup && sup.kind !== 'play') titles.add(`${sup.kind}|${sup.title}`);
        }
        for (const k of titles) {
          const [kind, title] = k.split('|') as [Kind, string];
          row(title, kind).turns++;
        }
      }
      if (turn && s.activePlayer !== 'corp') closeTurn(s);
      if (main && placing) {
        const now = agendaCounters(s);
        const id = [...now].find(([k, n]) => n > (placing!.counters.get(k) ?? 0))?.[0];
        // Scored at once (Big Deal, an agenda finished by its counters): on the agenda and scored
        const scored = [...placing.counters.keys()].some(k => s.corp.scoreArea.some(c => c.instanceId === k));
        if (id || scored) placers[placing.title].onAgenda++;
        if (scored) placers[placing.title].scoredNext++;
        else if (id) watch.push({ title: placing.title, id, turn: placing.turn });
        placing = null;
      }
      for (let w = watch.length - 1; w >= 0; w--) {
        const x = watch[w];
        if (s.corp.scoreArea.some(c => c.instanceId === x.id)) {
          placers[x.title].scoredNext++;
          watch.splice(w, 1);
        } else if (s.turnNumber > x.turn + 1) watch.splice(w, 1);
      }
      if (main) {
        money.mainDecisions++;
        if (uncastable(s).length) money.heldUncastable++;
      }
      const legal = main ? getLegalActions(s, 'corp') : [];
      cands = null;
      order = null;
      step = null;
      memFrom = null;
      const acting = s.activePlayer === 'corp' || activePrompt(s)?.side === 'corp' || s.priority === 'corp';
      const t0 = performance.now();
      if (!gr.step()) break;
      if (acting) {
        corpMs += performance.now() - t0;
        corpSteps++;
      }
      const after = gr.state;
      const pick = gr.last;
      const placerId = main && (pick?.type === 'PLAY_OPERATION_OR_EVENT' || pick?.type === 'USE_ABILITY') ? pick.cardInstanceId : undefined;
      const placerCard = placerId ? [...s.corp.hq, ...installed(s)].find(c => c.instanceId === placerId) : undefined;
      if (placerCard && typeOf(placerCard) !== 'agenda' && countersOneUsePlaces(placerCard.cardCode, s) > 0) {
        const title = cardDef(placerCard).title;
        const p = (placers[title] ??= { played: 0, by: {}, onAgenda: 0, scoredNext: 0 });
        p.played++;
        const who = step === 'lookahead' && !cands ? `memory:${memFrom ?? '?'}` : (step ?? 'other');
        p.by[who] = (p.by[who] ?? 0) + 1;
        placing = { title, turn: s.turnNumber, counters: agendaCounters(s) };
      }
      // A credit spent on anything but an econ operation's own play (installs, rezzes, advances, other operations, abilities)
      if (turn && after.corp.credits < s.corp.credits) {
        const id = pick && 'cardInstanceId' in pick ? (pick.cardInstanceId as string | undefined) : undefined;
        const econPlay = pick?.type === 'PLAY_OPERATION_OR_EVENT' && econOps(s).some(c => c.instanceId === id);
        if (!econPlay) turn.spentOther = true;
      }
      // The Corp's own install over a root agenda or asset trashes it (rule 8.5.6a): counted under the trashed card
      if (pick?.type === 'INSTALL_CARD' && s.activePlayer === 'corp' && pick.targetServerId) {
        for (const c of s.corp.servers[pick.targetServerId]?.root ?? []) {
          if ((typeOf(c) === 'agenda' || typeOf(c) === 'asset') && !findInstalled(after, c.instanceId)) board(cardDef(c).title).ownTrash++;
        }
        // An agenda into a remote with no ice whose root holds an upgrade (the upgrade as the only toll), by the upgrade
        const card = s.corp.hq.find(c => c.instanceId === pick.cardInstanceId);
        const v = serverOf(after, pick.cardInstanceId);
        if (card && typeOf(card) === 'agenda' && v?.isRemote && v.ice.length === 0) {
          for (const u of v.root.filter(c => typeOf(c) === 'upgrade')) {
            board(cardDef(u).title).tollAgenda++;
            tollAgendas++;
          }
        }
      }
      // Assets and upgrades on the board
      if (pick?.type === 'INSTALL_CARD' && s.activePlayer === 'corp') {
        const card = s.corp.hq.find(c => c.instanceId === pick.cardInstanceId);
        if (card && (typeOf(card) === 'asset' || typeOf(card) === 'upgrade')) {
          const b = board(cardDef(card).title);
          b.installs++;
          if (pick.asNewRemote) b.newRemote++;
          else if (pick.targetServerId && s.corp.servers[pick.targetServerId]?.root.some(c => typeOf(c) === 'agenda')) b.agendaRoot++;
          if ((serverOf(after, card.instanceId)?.ice.length ?? 0) > 0) b.iced++;
          if (typeOf(card) === 'upgrade') {
            b.upgrades++;
            upgradeWithAgenda.set(card.instanceId, false);
          }
        }
      }
      for (const c of installed(after)) {
        const was = findInstalled(s, c.instanceId);
        const t = typeOf(c);
        if ((t === 'asset' || t === 'upgrade') && c.isRezzed && was && !was.isRezzed) board(cardDef(c).title).rezzes++;
      }
      // Used: an ability, or a Corp answer to a prompt the card raised (Humanoid Resources' picks)
      const source = pick?.type === 'RESOLVE_PROMPT' && activePrompt(s)?.side === 'corp' ? (activePrompt(s) as { source?: { instanceId?: string } }).source?.instanceId : undefined;
      const usedId = pick?.type === 'USE_ABILITY' ? pick.cardInstanceId : source;
      const usedCard = usedId ? findInstalled(s, usedId) : undefined;
      if (usedCard && (typeOf(usedCard) === 'asset' || typeOf(usedCard) === 'upgrade')) board(cardDef(usedCard).title).uses++;
      // Fired: new log lines naming a rezzed asset or upgrade, other than its install, rez and trash lines (triggers)
      const lastId = s.log.at(-1)?.id;
      const from = lastId ? after.log.findIndex(e => e.id === lastId) + 1 : 0;
      const rezzed = installed(s).filter(c => c.isRezzed && (typeOf(c) === 'asset' || typeOf(c) === 'upgrade'));
      for (const e of after.log.slice(from)) {
        if (/install|rez|trash|access/i.test(e.message)) continue;
        const c = rezzed.find(x => (e as { cardCode?: string }).cardCode === x.cardCode || e.message.includes(cardDef(x).title));
        if (c) board(cardDef(c).title).fired++;
      }
      for (const [id, had] of upgradeWithAgenda) {
        if (had) continue;
        const v = serverOf(after, id);
        if (v?.root.some(c => typeOf(c) === 'agenda')) upgradeWithAgenda.set(id, true);
      }
      // Trashed or stolen by the Runner: an installed asset or upgrade gone during the Runner's turn or a run
      if (s.activePlayer === 'runner' || s.activeRun) {
        for (const c of installed(s)) {
          const t = typeOf(c);
          if ((t === 'asset' || t === 'upgrade') && !findInstalled(after, c.instanceId)) board(cardDef(c).title).trashed++;
        }
      }
      if (!main) continue;
      const cc = cands as GameAction[] | null;
      const ord = order as { action: GameAction; behind: boolean; line: number }[] | null;
      if (cc) lookaheads++;
      // Per support card legal here: filed behind, offered, decided with no look-ahead, played
      const seen = new Set<string>();
      for (const a of legal) {
        const sup = supportOf(s, a);
        if (!sup) continue;
        const key = `${sup.kind}|${sup.title}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const mine = legal.filter(x => {
          const o = supportOf(s, x);
          return o && o.kind === sup.kind && o.title === sup.title;
        });
        const r = row(sup.title, sup.kind);
        r.legal++;
        const card = s.corp.hq.find(c => c.instanceId === idOf(a));
        const chance = sup.kind === 'play' && !!card && !!CHANCE[sup.title]?.(s, card);
        if (chance && !chanceSeen.has(key)) {
          chanceSeen.add(key);
          r.chanceTurns++;
        }
        const behind = !!ord && mine.every(m => ord.find(o => same(o.action, m))?.behind ?? true);
        if (behind) r.behind++;
        if (cc && cc.some(c => mine.some(m => same(m, c)))) r.offered++;
        if (!cc) r.noSearch++;
        // Who took the click: the pipeline's step; a look-ahead pick with no search here followed the plan of an earlier click
        const who = step === 'lookahead' && !cc ? `memory:${memFrom ?? '?'}` : (step ?? 'other');
        r.by[who] = (r.by[who] ?? 0) + 1;
        if (pick && mine.some(m => same(m, pick))) {
          r.played++;
          if (chance) r.playedChance++;
          if (behind) r.playedBehind++;
        }
      }
    }
  } catch (e) {
    crashed = String(e).slice(0, 300);
  }
  for (const [id, had] of upgradeWithAgenda) {
    const c = findCardAnywhere(gr.state, id);
    if (had && c) board(cardDef(c).title).withAgenda++;
  }
  closeTurn(gr.state);
  const rec = { ...deal, winner: gr.state.winner, turns: gr.state.turnNumber, crashed, corpMs: Math.round(corpMs), corpSteps, lookaheads, tollAgendas, money, planner: { ...tallies }, lines: { ...diag.scoreInTwo }, placers, rows, boards };
  const line = JSON.stringify(rec);
  console.log(line);
  if (outDir) writeFileSync(`${outDir}/${deal.corp}__${deal.runner}__${deal.seed}.json`, line);
}
