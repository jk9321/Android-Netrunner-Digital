/**
 * Measurement only: the whole AU Co. plan played by hand rules (Plan) against today's Corp (SimpleCorpAI), both arms of a
 * deal in one line of JSON. Rules key on what cards do. Anything the plan doesn't name is today's Corp. The rules read
 * the same view of the board today's Corp decides from (corpDecisionView: the Runner's hidden cards and R&D are a guess).
 *   SHARD=0/4 ARGS="n=40 base=90000 arms=plan,own" bun scripts/au-co-plan/play.ts
 */
import { CardInstance, GameAction, GameState, ServerState, cardDef, createInitialGameState, getCardScript, getLegalActions, isLegalAction, rezCostOf } from '../../src/core';
import { TurnFlag, turnFlag } from '../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { scoresArchivedAgendaOf } from '../../src/ai/cards';
import { iceFitsRig } from '../../src/ai/iceFit';
import { GameRunner } from '../../src/ai/playout';
import { isTrap } from '../../src/ai/serverOdds';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { AU_CO_LISTS } from './deck';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const type = (c: CardInstance) => cardDef(c).type_code;
const title = (c: CardInstance) => cardDef(c).title;
const text = (c: CardInstance) => cardDef(c).stripped_text ?? '';
const agenda = (c: CardInstance) => type(c) === 'agenda';
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;
const archiver = (c: CardInstance) => agenda(c) && !!scoresArchivedAgendaOf(c.cardCode);
/** An engine card: a non-trap asset that acts as the Corp's turn begins or its discard phase ends. */
const triggersOf = (c: CardInstance) => getCardScript(c.cardCode)?.triggers;
const atEnd = (c: CardInstance) => !!triggersOf(c)?.discard_phase_ends;
const engine = (c: CardInstance) => type(c) === 'asset' && !isTrap(c.cardCode) && (atEnd(c) || !!triggersOf(c)?.turn_begins);
const remotes = (s: GameState): ServerState[] => Object.values(s.corp.servers).filter(v => v.isRemote);
const parked = (s: GameState) => s.corp.archives.faceDown.filter(agenda);
const homes = (s: GameState) => remotes(s).filter(v => v.root.some(engine));
const cost = (s: GameState, c: CardInstance) => rezCostOf(s, c);
const etr = (c: CardInstance) => /end the run/i.test(text(c));
const MAX_HOMES = 3;
/** Rule 6 digs until this many engine cards are out. */
const DIG_HOMES = 2;

/** The credits a damage operation in HQ needs, when the Runner's grip is within its damage and its threat is met; else 0. */
function killMoney(s: GameState): number {
  const threat = Math.max(s.corp.score, s.runner.score);
  let keep = 0;
  for (const c of s.corp.hq) {
    if (type(c) !== 'operation') continue;
    const dmg = /do (\d+) (?:net|meat|core) damage/i.exec(text(c));
    const need = /threat (\d+)/i.exec(text(c));
    if (!dmg || (need && threat < +need[1]) || s.runner.grip.length >= +dmg[1]) continue;
    keep = Math.max(keep, cardDef(c).cost ?? 0);
  }
  return keep;
}

/** Which rule moved the last action, counted a game. */
class Plan extends SimpleCorpAI {
  used: Record<string, number> = {};
  chooseAction(state: GameState): GameAction {
    const s = corpDecisionView(state);
    if (s.activePlayer !== 'corp') return super.chooseAction(state);
    const first = this.regenesis(s);
    if (first && isLegalAction(state, first[1])) return this.count(first);
    const own = super.chooseAction(state);
    if (s.pendingPrompts.length || s.activeRun) return own;
    const mine = this.rule(s, own);
    return mine && isLegalAction(state, mine[1]) ? this.count(mine) : own;
  }
  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    const own = super.chooseRez(state, cards);
    const s = corpDecisionView(state);
    const v = s.activeRun ? s.corp.servers[s.activeRun.server] : undefined;
    if (own || !v?.isRemote || !v.root.some(engine)) return own;
    // Rule 8: ice in front of an engine card that the Runner's breakers don't match is rezzed
    for (const c of cards) {
      if (type(c) !== 'ice' || cost(s, c) > s.corp.credits - killMoney(s) || !iceFitsRig(s, c, v.id)) continue;
      const a: GameAction = { type: 'REZ_CARD', player: 'corp', cardInstanceId: c.instanceId };
      if (isLegalAction(state, a)) return this.count(['8 rez', a]);
    }
    return own;
  }
  private count([k, a]: [string, GameAction]) {
    this.used[k] = (this.used[k] ?? 0) + 1;
    return a;
  }
  /** Rule 1: the agenda that scores a facedown archived one, scoreable this turn, with nothing sent to Archives first. */
  private regenesis(s: GameState): [string, GameAction] | null {
    const r = remotes(s).flatMap(v => v.root).find(archiver);
    if (!r || !parked(s).length || turnFlag(s, TurnFlag.corpCardsArchived)) return null;
    const need = (cardDef(r).advancement_requirement ?? 3) - r.advancementCounters;
    const clicks = s.turnStep ? 3 : s.corp.clicks;
    if (need > clicks || need > s.corp.credits) return null;
    const L = getLegalActions(s, 'corp') as Any[];
    const p = s.pendingPrompts[0] as Any;
    if (p) {
      const pick = (f: (c: Any) => boolean) => L.find(x => x.type === 'RESOLVE_PROMPT' && f(x.choice));
      // Its own score: the best facedown agenda
      const best = [...parked(s)].sort((a, b) => pts(b) - pts(a))[0];
      if (p.message?.startsWith(title(r))) { const a = pick(c => c.cardInstanceIds?.[0] === best.instanceId); return a ? ['1 take', a] : null; }
      // An optional trash from HQ as the turn begins, or the identity's look, is declined
      if (/choose/.test(p.message ?? '') && s.turnStep) { const a = pick(c => ['no', 'none', 'decline'].includes(c.optionId)); return a && /trash/i.test(JSON.stringify(p.options)) ? ['1 clean', a] : null; }
      return null;
    }
    if (s.turnStep) return null;
    const a = L.find(x => x.type === 'SCORE_AGENDA' && x.cardInstanceId === r.instanceId) ?? L.find(x => x.type === 'ADVANCE_CARD' && x.cardInstanceId === r.instanceId);
    return a ? ['1 score', a] : null;
  }
  private rule(s: GameState, own: GameAction): [string, GameAction] | null {
    const L = getLegalActions(s, 'corp') as Any[];
    const keep = killMoney(s);
    const have = s.corp.credits;
    // Rule 7: an engine card is rezzed at its window and not outside it
    const root = homes(s).flatMap(v => v.root).filter(c => engine(c) && !c.isRezzed);
    const now = root.find(c => (atEnd(c) ? !s.turnStep && s.corp.clicks === 0 : !!s.turnStep) && have - cost(s, c) >= keep && L.some(x => x.type === 'REZ_CARD' && x.cardInstanceId === c.instanceId));
    if (now) return ['7 rez', { type: 'REZ_CARD', player: 'corp', cardInstanceId: now.instanceId }];
    if (s.turnStep || s.corp.clicks < 1) return null;
    // Only a click today's Corp would spend on money, a card or an install that is no agenda is the plan's
    const inst = own.type === 'INSTALL_CARD' ? s.corp.hq.find(c => c.instanceId === own.cardInstanceId) : undefined;
    if (!(own.type === 'GAIN_CREDIT' || own.type === 'DRAW_CARD' || (inst && !agenda(inst)))) return null;
    const ices = s.corp.hq.filter(c => type(c) === 'ice');
    const put = (c: CardInstance, server: string | null) =>
      L.find(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === c.instanceId && !x.trashFirst?.length && (server ? x.targetServerId === server : x.asNewRemote));
    const pickIce = (server: string | null, pay = 0) => {
      const ok = ices.filter(c => cost(s, c) + pay <= Math.max(have, 5) && have - pay >= keep);
      const score = (c: CardInstance) => (iceFitsRig(s, c, server) ? 100 : 0) + (etr(c) ? 50 : 0) + (cost(s, c) <= have ? 20 : 0) + (cardDef(c).strength ?? 0);
      return [...ok].sort((a, b) => score(b) - score(a))[0];
    };
    // Rule 3: an agenda facedown in Archives is guarded
    if (parked(s).length && !s.corp.servers.archives.ice.length) {
      const c = pickIce('archives');
      const a = c && put(c, 'archives');
      if (a) return ['3 archives', a];
    }
    const cards = s.corp.hq.filter(engine);
    // Rule 6: with no engine card, or no ice to put one behind, the Corp digs: it draws in place of taking a credit (while
    // it has money) and of installing the card bare
    const dig = (): [string, GameAction] | null => {
      const bare = !!inst && engine(inst);
      if (homes(s).length >= DIG_HOMES || s.corp.hq.length >= s.corp.handSizeLimit || !(bare || (own.type === 'GAIN_CREDIT' && have >= 5))) return null;
      const d = L.find(x => x.type === 'DRAW_CARD');
      return d ? ['6 dig', d] : null;
    };
    if (homes(s).length >= MAX_HOMES) return null;
    if (!cards.length) return dig();
    const open = remotes(s).filter(v => v.ice.length && !v.root.length);
    if (open.length) {
      // Rule 4: a discard-phase card first (it grows each turn), and not a second copy of a unique one
      const up = new Set(homes(s).flatMap(v => v.root).map(title));
      const c = [...cards].sort((a, b) => Number(up.has(title(a))) - Number(up.has(title(b))) || Number(atEnd(b)) - Number(atEnd(a)))[0];
      const v = [...open].sort((a, b) => b.ice.filter(i => iceFitsRig(s, i, null)).length - a.ice.filter(i => iceFitsRig(s, i, null)).length || b.ice.length - a.ice.length)[0];
      const a = !(cardDef(c).uniqueness && up.has(title(c))) && put(c, v.id);
      return a ? ['4 behind ice', a] : null;
    }
    // Rule 5: HQ with two agendas and no ice first, then a new iced remote
    const c = s.corp.servers.hq.ice.length || s.corp.hq.filter(agenda).length < 2 ? pickIce(null) : undefined;
    const a = c && put(c, null);
    if (a) return ['5 new remote', a];
    return ices.length ? null : dig();
  }
}

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '40'), BASE = +arg('base', '90000'), FROM = +arg('from', '0');
const ARMS = arg('arms', 'plan,own').split(',');
const STOP = +arg('stop', '999');
const HELD = /KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI/i;
const corps = [STANDARD_POOL_DECKS.find(d => d.id === 'std-ca-phe-trung')!, ...AU_CO_LISTS];
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !HELD.test(d.name));

function play(seed: number, corpDeck: Any, runnerDeck: Any, arm: string) {
  const corp = arm === 'plan' ? new Plan() : new SimpleCorpAI();
  const s0 = createInitialGameState(deckGameSetup(seed, corpDeck, runnerDeck));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } } as Any, { corp, runner: createAgent('runner', 'normal') });
  const seen = new Map<string, Any>();
  const o = { t5: null as Any, ends: [0, 0], turns: 0, poor: 0, guard: [0, 0], runnerTurns: 0 };
  let last = '';
  for (let i = 0; i < 20000 && !gr.state.winner; i++) {
    const s = gr.state;
    if (s.turnNumber >= STOP) break;
    const key = `${s.turnNumber}${s.activePlayer}`;
    for (const v of remotes(s)) for (const c of v.root) if (engine(c)) { const e = seen.get(c.instanceId) ?? { t: title(c), at: s.turnNumber, ice: 0, left: null }; e.ice = Math.max(e.ice, v.ice.length); seen.set(c.instanceId, e); }
    if (key !== last) {
      last = key;
      if (s.activePlayer === 'corp') {
        o.turns++;
        if (s.corp.credits < 3) o.poor++;
      } else {
        o.runnerTurns++;
        // The board the Corp leaves the Runner: engine cards behind ice and bare, a facedown agenda in Archives guarded
        for (const v of homes(s)) o.ends[v.ice.length ? 0 : 1] += v.root.filter(engine).length;
        if (parked(s).length) { o.guard[1]++; if (s.corp.servers.archives.ice.length) o.guard[0]++; }
        if (o.turns === 4) o.t5 = [homes(s).length, homes(s).filter(v => v.ice.length).length];
      }
    }
    if (!gr.step()) break;
  }
  const e = gr.state;
  const L = e.log.map(l => l.message);
  const on = new Set(remotes(e).flatMap(v => v.root).map(c => c.instanceId));
  const inHeap = new Set([...e.corp.archives.faceUp, ...e.corp.archives.faceDown].map(c => c.instanceId));
  const cards = [...seen].map(([id, c]) => [c.t, c.at, c.ice, on.has(id) ? 'up' : inHeap.has(id) ? 'archives' : 'gone']);
  return {
    win: e.winner === 'corp', why: e.winReason, turns: o.turns, runnerTurns: o.runnerTurns, corp: e.corp.score, runner: e.runner.score, t5: o.t5, ends: o.ends, poor: o.poor, guard: o.guard, cards,
    runnerTrashed: L.filter(m => /^(?:Runner|The Runner).*trash(?:ed|es)/i.test(m)).length,
    regen: [L.filter(m => /Corp scored Regenesis/.test(m)).length, L.filter(m => /^Regenesis: Corp revealed/.test(m)).length, L.filter(m => /stole Regenesis/.test(m)).length],
    used: (corp as Any).used, log: arg('log', '0') === '1' ? e.log.map(l => `${(l as Any).turn ?? ''} ${l.message}`) : undefined,
  };
}

for (let i = FROM; i < FROM + N; i++) {
  if (i % n !== k) continue;
  const c = corps[i % 3], r = runners[Math.floor(i / 3) % runners.length];
  const out: Any = { seed: BASE + i, deck: c.id, r: r.id };
  for (const a of ARMS) out[a] = play(BASE + i, c, r, a);
  console.log(JSON.stringify(out));
}
