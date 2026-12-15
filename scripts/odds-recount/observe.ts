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
import { P, asSide } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
import { runSuccess, stealOdds } from '../../src/ai/effectValues';
import { hqAgendaOdds, iceCost, remoteAgendaOdds, trapOdds, isTrap } from '../../src/ai/runs';
import { HOLD_WEIGHTS, corpDeckCounts, archivesAgendaShare, onePool, poolAgendas, rootAgendaBelief, rootAgendaOdds, sureHqCodes, zoneAgendaOdds, zoneAgendas } from '../../src/ai/hiddenPool';
import { certainInArchives, runnerRootKinds } from '../../src/core/engine/helpers';
import { certainRdMarks } from '../../src/core/engine/rdKnowledge';
import { sideCards } from '../../src/ai/valueModel';
import { holdEstimate, holdMean } from '../../src/ai/holdRate';
import { getCardDefinition } from '../../src/core';
import { CARD_PROFILES, turnsLeft } from '../../src/ai/cardProfiles';

export type Cell = { n: number; hit: number; pred: number };
export type Cells = Record<string, Cell>;
const add = (t: Cells, key: string, hit: boolean | number, pred = 0) => {
  const c = (t[key] ??= { n: 0, hit: 0, pred: 0 });
  c.n++;
  c.hit += Number(hit);
  c.pred += pred;
};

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
  /** Facedown Archives cards at Runner turn start, hit = agenda; pred = pooled odds x archivesChosenOdds(Iced). */
  archivesCard: Cells;
  /** Agendas in a remote root at Runner turn start: stolen this turn; pred = stealOdds (Corp view). By ice count. */
  steal: Cells;
  /** Ice approaches: passed (hit) by kind (rezzed affordable / rezzed not affordable / unrezzed Corp rich / broke). */
  ice: Cells;
  /** Unrezzed ice approached: the Corp rezzed it there (hit), by Corp rich/broke. */
  rezOnApproach: Cells;
  /** Money assets (CARD_PROFILES) in remotes at Runner turn start: trashed that turn, iced or bare. */
  asset: Cells;
  /** Corp turns starting with virus counters on Runner cards: the Corp purged (hit). */
  purge: Cells;
  /** Turns left for each side at its turn start, by the higher score; pred = turnsLeft. hit holds turns left. */
  turnsLeft: Cells;
  /** R-333: HQ at each Runner turn start; hit = the real share of agendas in HQ, pred = hqAgendaOdds (the per-card price), by bin. */
  hqCard: Cells;
  /** R-333 step 0: one raw row per Runner turn start, zoneAgendas' inputs and the truth, to fit the played-cards weight offline. */
  hqRows: number[][];
  crashed: number;
}

export const newCounts = (): Counts => ({ games: 0, runnerTurns: 0, corpTurns: 0, runs: {}, runForecast: {}, hqRunByAgendas: {}, facedownBreach: {}, conduitRd: {}, perTurn: {}, remoteCard: {}, remoteTrap: {}, remoteInstall: {}, archivesCard: {}, steal: {}, ice: {}, rezOnApproach: {}, asset: {}, purge: {}, turnsLeft: {}, hqCard: {}, hqRows: [], crashed: 0 });

export function merge(into: Counts, from: Counts): Counts {
  for (const [k, v] of Object.entries(from)) {
    if (typeof v === 'number') (into as unknown as Record<string, number>)[k] += v;
    else if (Array.isArray(v)) ((into as unknown as Record<string, unknown[]>)[k] ??= []).push(...v);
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
  private starts: { side: 'corp' | 'runner'; top: number; pred: number; count: number }[] = [];
  private turnCount = { corp: 0, runner: 0 };
  private hqHeld = new Map<string, number>();
  constructor(readonly c: Counts, readonly predict = true) {}

  step(before: GameState, action: GameAction | null, after: GameState) {
    const c = this.c;
    if (action?.player === 'runner' && action.type === 'DRAW_CARD' && before.activePlayer === 'runner') this.draws++;
    if (action?.type === 'PURGE_VIRUS') this.purged = true;
    // Turn starts
    if (before.activePlayer !== 'runner' && after.activePlayer === 'runner') this.runnerTurnStart(after);
    if (before.activePlayer !== 'corp' && after.activePlayer === 'corp') this.corpTurnStart(after);
    this.trackRun(before, after);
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
    for (const s of this.starts) {
      const left = this.turnCount[s.side] - s.count;
      const cell = (this.c.turnsLeft[`${s.side} top ${s.top}`] ??= { n: 0, hit: 0, pred: 0 });
      cell.n++;
      cell.hit += left;
      cell.pred += s.pred;
    }
    void final;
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
    // R-333: HQ's per-card agenda odds as the Runner prices an HQ access (runs.ts hqAgendaOdds over hiddenPool.ts
    // zoneAgendaOdds(...).hq), against the real share of agendas in HQ (hit is a fraction); and the unseen-card odds alone
    // (zoneAgendaOdds.hq) against the same whole-HQ share, a rough read only (the seen cards are in the real share)
    const hq = s.corp.hq;
    if (hq.length && this.predict) {
      const zone = asSide('runner', () => safe(() => zoneAgendaOdds(view).hq));
      const pred = asSide('runner', () => safe(() => hqAgendaOdds(view, zone)));
      const real = hq.filter(h => typeOf(h) === 'agenda').length / hq.length;
      const b10 = (p: number) => (Math.min(9, Math.floor(p * 10)) / 10).toFixed(1);
      add(c.hqCard, `pred ${b10(pred)}`, real, pred);
      add(c.hqCard, 'ALL', real, pred);
      add(c.hqCard, `size ${Math.min(7, hq.length)}`, real, pred);
      add(c.hqCard, `turn ${Math.min(5, Math.floor((s.turnNumber - 1) / 3)) * 3 + 1}+`, real, pred);
      add(c.hqCard, `zone (unseen card) ${b10(zone)}`, real, zone);
      const row = asSide('runner', () => { try { return zoneRow(view); } catch { return null; } });
      if (row) {
        // the truth and the hoarding flag (an agenda in HQ through 2+ Corp turns), from the real board
        const agendaIds = hq.filter(h => typeOf(h) === 'agenda').map(h => h.instanceId);
        for (const id of [...this.hqHeld.keys()]) if (!agendaIds.includes(id)) this.hqHeld.delete(id);
        for (const id of agendaIds) this.hqHeld.set(id, (this.hqHeld.get(id) ?? 0) + 1);
        const hoard = [...this.hqHeld.values()].some(n => n >= 3) ? 1 : 0;
        const realRd = s.corp.rd.filter(r => typeOf(r) === 'agenda').length;
        // R-337: θ's posterior mean and informative accesses, then the HQ per-card odds over a grid of W(θ)'s two ends
        // (hold, install) in W_GRID, hold-major, for the joint fit (step 0 section 5); r[23] is the shard id (assemble)
        const extra = asSide('runner', () => {
          try {
            const e = holdEstimate(view, corpDeckCounts(view));
            const saved = { ...HOLD_WEIGHTS };
            const grid: number[] = [];
            try {
              for (const hold of W_GRID) for (const install of W_GRID) {
                HOLD_WEIGHTS.hold = hold;
                HOLD_WEIGHTS.install = install;
                const fresh = clone(view); // zoneAgendas is memoized per board
                const z = zoneAgendas(fresh);
                grid.push(hqAgendaOdds(fresh, z.hqUnseen > 0 ? z.hq / z.hqUnseen : z.pooled));
              }
            } finally {
              Object.assign(HOLD_WEIGHTS, saved);
            }
            return [holdMean(e), e.informative, ...grid];
          } catch { return null; }
        });
        c.hqRows.push([...row, hq.length, hq.filter(h => typeOf(h) === 'agenda').length, realRd, hoard, s.turnNumber, pred, zone, c.games, ...(extra ?? [])]);
      }
    }
  }

  private runnerTurnEnd(start: GameState, before: GameState, after: GameState) {
    const c = this.c;
    c.runnerTurns++;
    const runs = before.runsThisTurn;
    add(c.runs, 'runs per turn', runs.length);
    for (const r of runs) {
      add(c.runs, `share ${kind(r.server)}`, 1);
      add(c.runs, `success ${kind(r.server)}`, r.successful);
    }
    add(c.runs, 'success ALL', runs.filter(r => r.successful).length, runs.length);
    const hqAg = Math.min(3, start.corp.hq.filter(h => typeOf(h) === 'agenda').length);
    add(c.hqRunByAgendas, `hq agendas ${hqAg}`, runs.some(r => r.server === 'hq'), runs.length);
    if (start.corp.archives.faceDown.length) add(c.facedownBreach, 'facedown turns', runs.some(r => r.server === 'archives' && r.successful));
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

/**
 * zoneAgendas' inputs on a Runner view (a copy of hiddenPool.ts zoneAgendas' first lines, script side): N (deck left), A
 * (agendas left), K (cards out of R&D less the sure HQ cards), known (agendas surely out of R&D), hqUnseen, the facedown
 * roots that can hold an agenda, facedown Archives not known, facedown installed ice, inRoots, inArchives, rdUnseen,
 * hidden (pool agendas), sure HQ agendas, the zone owner's hq and rd.
 */
/** W(θ)'s ends the R-337 rows read HQ's odds at (hold-major). */
const W_GRID = [0.2, 0.4, 0.6, 0.8, 1];

function zoneRow(state: GameState): number[] {
  const corp = state.corp;
  const p = onePool(state, 'runner');
  const isAg = (code: string) => getCardDefinition(code).type_code === 'agenda';
  const deck = [...sideCards(state, 'corp'), ...state.removedFromGame.filter(c => getCardDefinition(c.cardCode).side_code === 'corp')];
  const all = deck.length;
  const agendas = deck.filter(c => isAg(c.cardCode)).length;
  const marks = certainRdMarks(state);
  const sure = sureHqCodes(state);
  const hidden = poolAgendas(p).length;
  const seenAgendas = sure.filter(isAg).length + marks.filter(e => isAg(e.code)).length;
  const N = all - sure.length - marks.length;
  const A = agendas - seenAgendas;
  const known = Math.max(0, A - hidden);
  const K = all - corp.rd.length - sure.length;
  const z = zoneAgendas(state);
  const roots = Object.values(corp.servers).flatMap(sv => sv.root.filter(c => hiddenFromRunner(c) && !runnerRootKinds(state, c)?.upgradeOnly));
  const archives = Math.max(0, corp.archives.faceDown.length - certainInArchives(state).reduce((n, [, k]) => n + k, 0));
  const hiddenIce = Object.values(corp.servers).flatMap(sv => sv.ice).filter(c => hiddenFromRunner(c)).length;
  const inRoots = roots.reduce((n, c) => n + rootAgendaBelief(state, p, c), 0);
  return [N, A, K, known, z.hqUnseen, roots.length, archives, hiddenIce, inRoots, z.archives, z.rdUnseen, hidden, sure.filter(isAg).length, z.hq, z.rd];
}
