/**
 * Odds re-count (Jeff 12-13, thread "Count AI odds tables a net could replace"): one observer over a game's
 * (before, action, after) stream that counts the real rates behind the AI's counted odds (inventory:
 * /mnt/project-files/netrunner-ai/ideas/odds-inventory-1213.md), next to what the AI predicts where a prediction is cheap.
 * Read-only: every prediction is read on a structuredClone of the board, so no AI cache of the game's own boards is touched
 * (RULE-SCRIPT-RULES, RULE-NO-MUTATE-AFTER-LEGALITY). Used by scripts/odds-recount.ts (self-play) and
 * scripts/odds-recount-human.ts (Jeff's saved games).
 */
import { CardInstance, GameAction, GameState, cardDef } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { asSide } from '../../src/ai/pricing';
import { runSuccess, stealOdds } from '../../src/ai/effectValues';
import { iceCost } from '../../src/ai/iceCosts';
import { isTrap, remoteAgendaOdds, trapOdds } from '../../src/ai/serverOdds';
import { archivesAgendaShare, onePool, rootAgendaOdds } from '../../src/ai/hiddenPool';
import { CARD_PROFILES } from '../../src/ai/cardProfiles';
import { turnsLeft } from '../../src/ai/valueModel';

export type Cell = { n: number; hit: number; pred: number };
export type Cells = Record<string, Cell>;
const add = (t: Cells, key: string, hit: boolean | number, pred = 0) => {
  const c = (t[key] ??= { n: 0, hit: 0, pred: 0 });
  c.n++;
  c.hit += Number(hit);
  c.pred += pred;
};

const plus = (c: Cell | undefined, n: number, hit: number): Cell => ({ n: (c?.n ?? 0) + n, hit: (c?.hit ?? 0) + hit, pred: 0 });

export interface Counts {
  games: number;
  runnerTurns: number;
  corpTurns: number;
  /** PACE: runs and successes by server kind; runs per turn. */
  runs: Cells;
  /** Run start forecast (runSuccess, Corp-view helper as the Corp prices it) vs success, by forecast bin. */
  runForecast: Cells;
  /** HQ run share by agendas in HQ at the Runner turn start (0, 1, 2, 3+): does HQ's draw depend on what is there. */
  hqRunByAgendas: Cells;
  /** PACE.facedownBreach: turns starting with facedown Archives cards, breached Archives. */
  facedownBreach: Cells;
  conduitRd: Cells;
  /** Per Runner turn: stole or trashed a Corp card; trashed one paying a trash cost; installed a program; drew (and draw clicks). */
  perTurn: Cells;
  /** Facedown remote root cards (Runner can't see them) at each Runner turn start, hit = is an agenda; pred = remoteAgendaOdds. */
  remoteCard: Cells;
  /** The same, hit = trap; pred = trapOdds share as the Runner prices it (trap / (trap + agenda)) times the base type share. */
  remoteTrap: Cells;
  /** Per facedown remote root card the first Runner turn it is seen (one count per install), hit = agenda, pred = remoteAgendaOdds. */
  remoteInstall: Cells;
  /** Facedown Archives cards at Runner turn start, hit = agenda; pred = archivesAgendaShare. */
  archivesCard: Cells;
  /** Agendas in a remote root at Runner turn start: stolen this turn; pred = stealOdds (Corp view). By ice count. */
  steal: Cells;
  /** Ice approaches: passed (hit) by kind (rezzed affordable / rezzed not affordable / unrezzed Corp rich / broke). */
  ice: Cells;
  /** Unrezzed ice approached: the Corp rezzed it there (hit), by Corp rich/broke. */
  rezOnApproach: Cells;
  /** Money assets (CARD_PROFILES) in remotes at Runner turn start: trashed that turn, iced or bare. */
  asset: Cells;
  /** Both players' actions over a Runner turn: agendas scored or stolen and ice rezzed (hit), one count a Runner turn. */
  events: Cells;
  /** Corp turns starting with virus counters on Runner cards: the Corp purged (hit). */
  purge: Cells;
  /** Turns left for each side at its turn start, by the higher score; pred = turnsLeft. hit holds turns left. */
  turnsLeft: Cells;
  crashed: number;
}

export const newCounts = (): Counts => ({ games: 0, runnerTurns: 0, corpTurns: 0, runs: {}, runForecast: {}, hqRunByAgendas: {}, facedownBreach: {}, conduitRd: {}, perTurn: {}, remoteCard: {}, remoteTrap: {}, remoteInstall: {}, archivesCard: {}, steal: {}, ice: {}, rezOnApproach: {}, asset: {}, events: {}, purge: {}, turnsLeft: {}, crashed: 0 });

export function merge(into: Counts, from: Counts): Counts {
  for (const [k, v] of Object.entries(from)) {
    if (typeof v === 'number') (into as unknown as Record<string, number>)[k] += v;
    else for (const [key, c] of Object.entries(v as Cells)) {
      const t = ((into as unknown as Record<string, Cells>)[k][key] ??= { n: 0, hit: 0, pred: 0 });
      t.n += c.n;
      t.hit += c.hit;
      t.pred += c.pred;
    }
  }
  return into;
}

const kind = (server: string) => (server === 'hq' || server === 'rd' || server === 'archives' ? server : 'remote');
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const iceBin = (n: number) => String(Math.min(3, n));
const bin = (p: number) => (p < 0.2 ? '0-.2' : p < 0.4 ? '.2-.4' : p < 0.6 ? '.4-.6' : p < 0.8 ? '.6-.8' : '.8-1');
const clone = (s: GameState): GameState => structuredClone(s);
const safe = (f: () => number): number => {
  try {
    const v = f();
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
};
const rezzedIce = (s: GameState): number => Object.values(s.corp.servers).reduce((n, v) => n + v.ice.filter(i => i.isRezzed).length, 0);
const installedCorp = (s: GameState) => new Set(Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice]).map(c => c.instanceId));

interface Approach { key: string; iceId: string; pos: number; cat: string; unrezzed: boolean; rich: boolean }

export class Observer {
  private runnerStart: GameState | null = null;
  private corpStart: GameState | null = null;
  private seenRoot = new Set<string>();
  private approach: Approach | null = null;
  private runIndex = 0;
  private draws = 0;
  private purged = false;
  private rezzes = 0;
  private turns = 0;
  private starts: { side: 'corp' | 'runner'; top: number; pred: number; count: number }[] = [];
  private turnCount = { corp: 0, runner: 0 };
  constructor(readonly c: Counts, readonly predict = true) {}

  step(before: GameState, action: GameAction | null, after: GameState) {
    const c = this.c;
    if (action?.player === 'runner' && action.type === 'DRAW_CARD' && before.activePlayer === 'runner') this.draws++;
    if (action?.type === 'PURGE_VIRUS') this.purged = true;
    // Turn starts
    if (before.activePlayer !== 'runner' && after.activePlayer === 'runner') this.runnerTurnStart(after);
    if (before.activePlayer !== 'corp' && after.activePlayer === 'corp') this.corpTurnStart(after);
    this.trackRun(before, after);
    this.rezzes += Math.max(0, rezzedIce(after) - rezzedIce(before));
    // Turn ends
    if (before.activePlayer === 'runner' && after.activePlayer !== 'runner' && this.runnerStart) this.runnerTurnEnd(this.runnerStart, before, after);
    if (before.activePlayer === 'corp' && after.activePlayer !== 'corp' && this.corpStart) {
      const virus = this.corpStart.runner.rig.programs.concat(this.corpStart.runner.rig.resources, this.corpStart.runner.rig.hardware).some(p => (p.tokens?.virus ?? 0) > 0);
      if (virus) add(c.purge, 'virus on board', this.purged);
      this.corpStart = null;
    }
  }

  finish(final: GameState) {
    this.c.games++;
    if (this.turns) {
      this.c.events.agendaEvents = plus(this.c.events.agendaEvents, this.turns, final.corp.scoreArea.length + final.runner.scoreArea.length);
      this.c.events.rezzes = plus(this.c.events.rezzes, this.turns, this.rezzes);
    }
    for (const s of this.starts) {
      const left = this.turnCount[s.side] - s.count;
      const cell = (this.c.turnsLeft[`${s.side} top ${s.top}`] ??= { n: 0, hit: 0, pred: 0 });
      cell.n++;
      cell.hit += left;
      cell.pred += s.pred;
    }
  }

  private turnStartCommon(s: GameState, side: 'corp' | 'runner') {
    this.turnCount[side]++;
    const top = Math.min(6, Math.max(s.corp.score, s.runner.score));
    this.starts.push({ side, top, pred: this.predict ? safe(() => turnsLeft(clone(s))) : 0, count: this.turnCount[side] });
  }

  private corpTurnStart(s: GameState) {
    this.c.corpTurns++;
    this.corpStart = s;
    this.purged = false;
    this.turnStartCommon(s, 'corp');
  }

  private runnerTurnStart(s: GameState) {
    const c = this.c;
    this.runnerStart = s;
    this.draws = 0;
    this.runIndex = 0;
    this.turnStartCommon(s, 'runner');
    const view = this.predict ? clone(s) : s;
    // Facedown remote root cards, as the Runner can't see them
    const trap = this.predict ? asSide('runner', () => safe(() => trapOdds(view))) : 0;
    for (const server of Object.values(s.corp.servers).filter(v => v.isRemote)) {
      const vs = view.corp.servers[server.id];
      for (const card of server.root.filter(hiddenFromRunner)) {
        const t = typeOf(card);
        const vc = vs.root.find(x => x.instanceId === card.instanceId)!;
        const pred = this.predict ? asSide('runner', () => safe(() => remoteAgendaOdds(view, vs, vc))) : 0;
        const base = this.predict ? asSide('runner', () => safe(() => rootAgendaOdds(view, onePool(view, 'runner'), vc))) : 0;
        const ice = iceBin(server.ice.length);
        const adv = card.advancementCounters > 0 ? 'adv' : 'plain';
        add(c.remoteCard, `ice ${ice} ${adv}`, t === 'agenda', pred);
        add(c.remoteCard, `ALL ${adv}`, t === 'agenda', pred);
        add(c.remoteCard, `base (no bump) ice ${ice} ${adv}`, t === 'agenda', base);
        add(c.remoteTrap, `ice ${ice} ${adv}`, t === 'asset' && isTrap(card.cardCode), trap);
        add(c.remoteCard, `type ${t} ice ${ice}`, 1, 0);
        if (!this.seenRoot.has(card.instanceId)) {
          this.seenRoot.add(card.instanceId);
          add(c.remoteInstall, `ice ${ice}`, t === 'agenda', pred);
          add(c.remoteInstall, `ALL`, t === 'agenda', pred);
          add(c.remoteInstall, `type ${t}`, 1, 0);
        }
      }
    }
    // Facedown Archives cards
    const fd = s.corp.archives.faceDown;
    if (fd.length) {
      const iced = s.corp.servers.archives.ice.length > 0;
      const share = this.predict ? asSide('runner', () => safe(() => archivesAgendaShare(view))) : 0;
      for (const card of fd) add(c.archivesCard, iced ? 'iced' : 'open', typeOf(card) === 'agenda', share);
    }
  }

  private runnerTurnEnd(start: GameState, before: GameState, after: GameState) {
    const c = this.c;
    c.runnerTurns++;
    this.turns++;
    const runs = before.runsThisTurn;
    add(c.runs, 'runs per turn', runs.length);
    for (const r of runs) {
      add(c.runs, `share ${kind(r.server)}`, 1);
      add(c.runs, `success ${kind(r.server)}`, r.successful);
    }
    add(c.runs, 'success ALL', runs.filter(r => r.successful).length, runs.length);
    const hqAg = Math.min(3, start.corp.hq.filter(h => typeOf(h) === 'agenda').length);
    add(c.hqRunByAgendas, `hq agendas ${hqAg}`, runs.some(r => r.server === 'hq'), runs.length);
    const down = start.corp.archives.faceDown.length;
    const breached = runs.some(r => r.server === 'archives' && r.successful);
    if (down) {
      add(c.facedownBreach, 'facedown turns', breached);
      const cards = down >= 7 ? '7+' : down >= 5 ? '5-6' : String(down);
      add(c.facedownBreach, `cards ${cards}`, breached);
      const agendas = start.corp.archives.faceDown.filter(x => typeOf(x) === 'agenda').length;
      add(c.facedownBreach, agendas ? 'an agenda among them' : 'no agenda among them', breached);
      add(c.facedownBreach, start.corp.servers.archives.ice.length ? 'iced' : 'open', breached);
    } else add(c.facedownBreach, 'no facedown card', breached);
    if (start.runner.rig.programs.some(p => p.cardCode === '30024')) for (const r of runs) add(c.conduitRd, 'conduit runs', r.server === 'rd');
    // Steals, trashes
    const stolen = new Set(after.runner.scoreArea.map(x => x.instanceId));
    const stoleAny = after.runner.scoreArea.length > start.runner.scoreArea.length;
    const was = installedCorp(start);
    const now = installedCorp(after);
    const goneToArchives = new Set([...after.corp.archives.faceUp, ...after.corp.archives.faceDown].map(x => x.instanceId));
    const trashedRoots = Object.values(start.corp.servers).flatMap(v => v.root).filter(x => was.has(x.instanceId) && !now.has(x.instanceId) && goneToArchives.has(x.instanceId));
    add(c.perTurn, 'stealOrTrash', stoleAny || trashedRoots.length > 0);
    add(c.perTurn, 'paidTrashes', trashedRoots.some(x => (cardDef(x).trash_cost ?? 0) > 0));
    add(c.perTurn, 'programInstalls', after.runner.rig.programs.length > start.runner.rig.programs.length);
    add(c.perTurn, 'agendaEvents (runner turn)', after.runner.scoreArea.length - start.runner.scoreArea.length);
    if (this.draws > 0) add(c.perTurn, 'drawTurns (clicks on a draw turn)', this.draws);
    // Agendas in remotes: stolen this turn, vs stealOdds (Corp view)
    const view = this.predict ? clone(start) : start;
    for (const server of Object.values(start.corp.servers).filter(v => v.isRemote)) {
      for (const card of server.root.filter(x => typeOf(x) === 'agenda')) {
        const pred = this.predict ? asSide('corp', () => safe(() => stealOdds(view, server.id))) : 0;
        add(c.steal, `ice ${iceBin(server.ice.length)}`, stolen.has(card.instanceId), pred);
        add(c.steal, 'ALL', stolen.has(card.instanceId), pred);
        if (server.ice.length > 0) add(c.steal, 'ALL iced', stolen.has(card.instanceId), pred);
      }
      // Money assets
      for (const card of server.root.filter(x => typeOf(x) === 'asset' && CARD_PROFILES[x.cardCode])) {
        add(c.asset, server.ice.length > 0 ? 'iced' : 'bare', trashedRoots.some(x => x.instanceId === card.instanceId));
      }
    }
    this.runnerStart = null;
  }

  /** Ice approaches and run forecasts, step by step. */
  private trackRun(before: GameState, after: GameState) {
    const c = this.c;
    const run = after.activeRun;
    // A run starts: the forecast
    if (!before.activeRun && run) {
      this.runIndex++;
      const pred = this.predict ? asSide('corp', () => safe(() => runSuccess(clone(before), run.server))) : 0;
      (this as unknown as { forecast: number }).forecast = pred;
    }
    // A new approach
    if (run && run.phase === 'approach_ice' && run.icePosition !== null) {
      const ice = after.corp.servers[run.server]?.ice[run.icePosition];
      const key = `${after.turnNumber}:${this.runIndex}:${run.icePosition}`;
      if (ice && this.approach?.key !== key) {
        this.closeApproach(after);
        const rich = after.corp.credits >= 3;
        let cat: string;
        if (!ice.isRezzed) cat = rich ? 'unrezzed, Corp rich (>=3)' : 'unrezzed, Corp broke';
        else {
          const cost = this.predict ? asSide('runner', () => safe(() => iceCost(clone(after), ice))) : 0;
          cat = cost <= after.runner.credits ? 'rezzed, affordable' : 'rezzed, not affordable';
        }
        this.approach = { key, iceId: ice.instanceId, pos: run.icePosition, cat, unrezzed: !ice.isRezzed, rich };
      }
    }
    // Moved inward past it, or the run ended
    if (this.approach) {
      const a = this.approach;
      if (run && run.icePosition !== null && run.icePosition < a.pos) this.closeApproach(after, true);
      else if (run && (run.phase === 'approach_server' || run.phase === 'access')) this.closeApproach(after, true);
      else if (!run) this.closeApproach(after, before.activeRun?.isSuccessful ?? false);
    }
    // A run ends: forecast vs success
    if (before.activeRun && !run) {
      const last = after.runsThisTurn[after.runsThisTurn.length - 1] ?? before.runsThisTurn[before.runsThisTurn.length - 1];
      const ok = last?.successful ?? before.activeRun.isSuccessful;
      const f = (this as unknown as { forecast?: number }).forecast ?? 0;
      add(c.runForecast, `forecast ${bin(f)} ${kind(before.activeRun.server)}`, ok, f);
      add(c.runForecast, `ALL ${kind(before.activeRun.server)}`, ok, f);
    }
  }

  private closeApproach(after: GameState, passed?: boolean) {
    const a = this.approach;
    if (!a) return;
    this.approach = null;
    if (passed === undefined) passed = true; // a later approach in the same run: it got past this one
    const ice = Object.values(after.corp.servers).flatMap(v => v.ice).find(x => x.instanceId === a.iceId);
    add(this.c.ice, a.cat, passed);
    if (a.unrezzed) add(this.c.rezOnApproach, a.rich ? 'Corp rich (>=3)' : 'Corp broke', !!ice?.isRezzed);
    if (a.unrezzed && ice?.isRezzed) add(this.c.ice, `${a.rich ? 'rich' : 'broke'}: rezzed on approach, then passed`, passed);
    if (a.unrezzed && !ice?.isRezzed) add(this.c.ice, `${a.rich ? 'rich' : 'broke'}: left unrezzed, then passed`, passed);
  }
}
