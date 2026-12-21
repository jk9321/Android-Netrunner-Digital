/**
 * Symptom alarms for AI batches (Jeff, 2026-11-04: "iron this out earlier
 * rather than plugging the leaks one by one"). Self-play hides holes both
 * AIs share, so each alarm flags a pattern a human opponent would punish,
 * whoever wins the game. Bug reports #4, #13, #15 and Jeff's A Teia and
 * Archives notes were all one of these.
 *
 * Each alarm keeps the turn it fired, so the position can be dumped and
 * turned into a test: SEED=<deal> DUMP_TURN=<turn> DUMP_SIDE=<side>
 * DUMP_FILE=x.json npx vite-node scripts/corp-losses.ts -- 1 normal
 * (with the batch's DECKS / NRDB settings), see lossLog.ts.
 */
import type { JudgeHit } from './scan/judgeHook';
import { CardInstance, GameState } from '../src/core';
import { cardDef } from '../src/core/cards';
import { isTrap } from '../src/ai/serverOdds';
import { iceCost } from '../src/ai/iceCosts';
import { GameAction, actingSide } from '../src/core';
import { evaluate } from '../src/ai/evaluate';
import { asSide, roundZeroRead } from '../src/ai/pricing';
import { resourceTrashHqCost } from '../src/core/engine/actions/basic';
import { MisplayWatch } from './alarmsMisplay';

export type AlarmKind =
  /** Corp: an agenda sat in HQ 4+ Corp turns while the Runner got into HQ on 2+ of the Runner's turns in between */
  | 'agenda stuck in HQ'
  /** Corp: the Runner was tagged all through a Corp turn with a resource the Corp could afford to trash, and it clicked for a credit or a card instead of trashing or using the tag */
  | 'tag not used'
  /**
   * Corp (F127 ruling (iv), f127-tag-carry/ruling-phase-a.md): 'tag not used' with the trash's FULL cost payable: the
   * click, the 2 credits (rule 4.4.1) and the cards from HQ some Runner cards add (Sebastião Souza Pessoa, Manuel Lattes
   * de Moura; `resourceTrashHqCost`) for at least one installed resource. Read from the board only, never from the AI's
   * prices, so it can disagree with the AI. 'tag not used' is kept unchanged beside it, so pairs across this change still
   * compare one definition. `AlarmTracker.tagTurns` counts the payable tagged Corp turns and those with a tag used.
   */
  | 'payable tag not used'
  /** Runner: 3 Runner turns running in a row on HQ or Archives that got nothing (no points, no Corp card trashed) */
  | 'fruitless runs'
  /** Runner: an advanced agenda sat in a remote the Runner could get into (no unrezzed ice, rezzed ice affordable) and it didn't run there; detail says what it really was */
  | 'open target skipped'
  /** Runner: a successful run on an empty Archives */
  | 'empty Archives run'
  /**
   * Runner (R-C1 Part 0; tracker R-119, the B4b g3 fruitless trace: the 'fruitless runs' alarm counts only HQ and
   * Archives turns, so runs moved onto remotes went uncounted): a successful run on a remote whose root the Runner fully
   * knew when the run began (every root card rezzed, faceup or marked known to the Runner, or no card at all; rules
   * 10.2.2a) that gained nothing: no points, no Corp card trashed or stolen, and no more credits at its end than at its
   * start. The detail says which: 'empty root' or 'known root'. One alarm per run; it reads the engine state only, never
   * the AI (`RULE-SCRIPT-RULES`, R-79).
   */
  | 'known remote run for nothing'
  /** Corp: starts a turn (3 or later) with under 3 credits after starting the last one with 3 or more; detail is where most of its credits went since */
  | 'Corp went broke'
  /**
   * Corp: starts a 2nd turn in a row (turn 3 or later) under 3 credits; fired once per stretch, at its 2nd turn start. Jeff
   * (2026-11-08): going broke is fine to secure an agenda or rez key ice as long as the Corp builds back up, so this
   * counts the stretches that don't. The note gives how many turn starts the stretch lasted; the detail is 'recovered'
   * or 'never recovered' (still under 3 when the game ended: done()).
   */
  | 'Corp stayed broke'
  /**
   * Either side (issue #47, 2026-11-11): evaluate() for the side making a main-phase decision was not a finite number
   * (NaN or infinite) on the board it decided from. Every rez and every ranked action then compares against NaN, so the
   * AI plays at random. Must read 0 in every batch; the note names the action, the turn and side say where to dump.
   */
  | 'valuation not a number'
  /*
   * The misplay scanner's alarms (alarmsMisplay.ts MisplayWatch; misplay-scan/step0-design.md 3D rev 1), each read from
   * the engine state only. Corp: lost to an empty R&D; an optional draw leaving R&D thin; an agenda to Archives from HQ
   * while HQ held a non-agenda; its own card trashed from HQ (detail ice / 'ice, no iced remote' / agenda / other);
   * optional draws in a turn ending with a hand-size discard; turns with no install, advance or score on idle money;
   * no iced remote from a set turn with an agenda in HQ; turns begun with an agenda in HQ, an iced remote and money
   * that installed or advanced no agenda (deckLedger.ts isStall). Runner: turns with no run or install, credits not falling; a
   * tag kept though it could be cleared; tags taken by choice and removed the next turn; hosted credits unspent; an
   * 'unless pays' subroutine paid and the same ice then ending the run. Either side: credits floating, score unchanged.
   */
  | 'Corp decked'
  | 'Corp drew from thin R&D'
  | 'Corp agenda thrown away'
  | 'Corp trashed own card from HQ'
  | 'Corp drew into discard'
  | 'Corp idle'
  | 'no iced remote'
  | 'Corp held agendas'
  /** Runner (misplay replay pass only, scripts/scan/judgeHook.ts): each main-phase run's walk line played in the engine; detail 'equal', the FACT_GAPS class of the difference, or 'unfiled' */
  | 'plan vs engine'
  | 'Runner idle'
  | 'tag kept'
  | 'tag churn'
  | 'hosted credits idle'
  | 'paid then ended'
  | 'credits floating';

export interface Alarm {
  kind: AlarmKind;
  turn: number;
  /** Whose turn to dump to get the position before the mistake */
  side: 'corp' | 'runner';
  note: string;
  /** A short category to count by (what the skipped card really was, ...) */
  detail?: string;
  /** Structured detail for a reader (the 'Corp decked' alarm's whole-game ledger, deckLedger.ts) */
  data?: object;
}

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const corpCardsGone = (s: GameState) => s.corp.archives.faceUp.length + s.corp.archives.faceDown.length;
const title = (c: CardInstance) => cardDef(c).title;

/** What a step that changed the Corp's credits did, read from the state change. */
export function moneyKind(before: GameState, after: GameState): string {
  const ice = (st: GameState) => Object.values(st.corp.servers).flatMap(sv => sv.ice);
  const root = (st: GameState) => Object.values(st.corp.servers).flatMap(sv => sv.root);
  const rezzed = (list: { isRezzed: boolean }[]) => list.filter(c => c.isRezzed).length;
  const counters = (st: GameState) => [...root(st), ...ice(st)].reduce((n, c) => n + c.advancementCounters, 0);
  if (rezzed(ice(after)) > rezzed(ice(before))) return before.activeRun ? 'rez ice in a run' : 'rez ice';
  if (rezzed(root(after)) > rezzed(root(before))) return 'rez asset/upgrade';
  if (ice(after).length > ice(before).length) return 'install ice';
  if (counters(after) > counters(before)) return 'advance';
  if (before.activePlayer === 'runner' || before.activeRun) return "runner's turn";
  if (after.corp.clicks === before.corp.clicks - 1 && after.corp.hq.length === before.corp.hq.length && after.corp.credits === before.corp.credits + 1) return 'click for credit';
  if (after.corp.archives.faceUp.length > before.corp.archives.faceUp.length || after.corp.hq.length < before.corp.hq.length) return 'operation/install';
  if (after.corp.clicks === before.corp.clicks) return 'turn start/assets';
  return 'other';
}

/**
 * Why an HQ agenda may be waiting: the Corp is broke, has no iced remote, its iced remotes are all taken (split since
 * 2026-11-09: by an agenda being scored there, so the HQ agenda queues behind it, or by assets and upgrades), or an empty
 * iced remote stands ready. The queue is remote supply, not a hold beside an open window (runner-games report, deal 2231).
 */
function stuckReason(s: GameState): string {
  if (s.corp.credits < 3) return 'broke (under 3 credits)';
  const iced = Object.values(s.corp.servers).filter(sv => sv.isRemote && sv.ice.length > 0);
  if (iced.length === 0) return 'no iced remote';
  if (iced.every(sv => sv.root.length > 0)) return iced.some(sv => sv.root.some(isAgenda)) ? 'queued behind a scoring remote' : 'iced remotes taken';
  return 'empty iced remote ready';
}

/** Watches a game step by step; call step() after every engine step, then done(). */
export class AlarmTracker {
  readonly alarms: Alarm[] = [];
  private hqSince = new Map<string, { turn: number; breaches: number; fired: boolean }>();
  private corpStart: GameState | null = null;
  private corpTurnUsedTags = false;
  private runnerStart: GameState | null = null;
  private fruitless = new Map<string, number>();
  /** The remote run under way, as it began: whether its root was fully known, and what a gain is measured from */
  private remoteRun: { server: string; turn: number; root: 'empty root' | 'known root' | null; score: number; gone: number; credits: number } | null = null;

  private corpTurnIdleClicks = 0;
  /**
   * Corp turns that began with the Runner tagged and a resource whose full trash cost (click, 2 credits, HQ cards) the
   * Corp could pay, and how many of them used a tag ('payable tag not used'; the use rate per payable tagged turn)
   */
  readonly tagTurns = { payable: 0, used: 0 };
  /** Corp credits spent and gained since the last Corp turn began, by moneyKind */
  private spent = new Map<string, number>();
  private gained = new Map<string, number>();
  private lastCorpCredits = 99;
  /** The Corp's current run of turn starts under 3 credits (turn 3+), and its 'Corp stayed broke' alarm once fired */
  private brokeStretch: { from: number; starts: number; alarm?: Alarm } | null = null;

  /**
   * 'valuation not a number' boards, kept during the game and evaluated after it (R-79, runner-rework/briefs/
   * r79-alarm-after-game.md): an evaluate beside the game fills the AI's module caches and so can change the game's
   * play (the script rule `RULE-SCRIPT-RULES`: never ask the tree that plays the source game). Kept by reference: the
   * engine makes a new state for every step, so a kept board is not edited later. `at` is where the alarm would have
   * gone in the list, so a record lists its alarms in the same order as before.
   */
  private toValue: { state: GameState; side: 'corp' | 'runner'; note: string; at: number }[] = [];

  /** `value` (tests): the board worth the 'valuation not a number' check reads; the acting side's evaluate by default. */
  /**
   * `checkValue` false (a training game's lean record, part1-brief.md 2.4): the 'valuation not a number' check is skipped,
   * so the harness makes no root frame of its own.
   */
  constructor(
    private value: (state: GameState, side: 'corp' | 'runner') => number = (state, side) => asSide(side, () => evaluate(state, side)),
    private checkValue = true
  ) {}

  private fire(kind: AlarmKind, turn: number, side: 'corp' | 'runner', note: string, detail?: string, data?: object): Alarm {
    const alarm: Alarm = { kind, turn, side, note, ...(detail ? { detail } : {}), ...(data ? { data } : {}) };
    this.alarms.push(alarm);
    return alarm;
  }

  /** The misplay scanner's alarms, fired into this list */
  private misplay = new MisplayWatch((kind, turn, side, note, detail, data) => this.fire(kind, turn, side, note, detail, data));

  step(before: GameState, after: GameState, action?: GameAction) {
    // 'valuation not a number': the board the acting side just decided from, checked after the game (checkValues)
    const side = actingSide(before);
    if (this.checkValue && action && side && action.player === side && !before.activeRun && !before.pendingPrompts.length) {
      this.toValue.push({ state: before, side, note: action.type, at: this.alarms.length });
    }
    // 'plan vs engine': only in the misplay replay pass, which loads scripts/scan/judgeHook.ts (unset in play and batches)
    const judge = (globalThis as { __scanJudge?: (b: GameState, a: GameState) => JudgeHit[] }).__scanJudge;
    if (judge)
      for (const h of judge(before, after))
        this.fire('plan vs engine', h.turn, 'runner', `run on ${h.server} [${h.ice.join(', ')}] ended ${h.kind}: ${[...h.diffs, ...h.gaps].join('; ')}`, h.filed, h);
    const delta = after.corp.credits - before.corp.credits;
    if (delta !== 0) {
      const book = delta < 0 ? this.spent : this.gained;
      const kind = moneyKind(before, after);
      book.set(kind, (book.get(kind) ?? 0) + Math.abs(delta));
    }
    // Clicks the Corp spent on a credit or a card: the low-value actions a trash could have replaced
    if (before.activePlayer === 'corp' && (action?.type === 'GAIN_CREDIT' || action?.type === 'DRAW_CARD')) this.corpTurnIdleClicks++;
    // Turn boundaries
    if (before.activePlayer === 'corp' && after.activePlayer === 'runner') this.endCorpTurn(after);
    if (before.activePlayer === 'runner' && after.activePlayer === 'corp') this.endRunnerTurn(before, after);
    if (after.activePlayer === 'corp' && this.corpStart?.turnNumber !== after.turnNumber && !after.pendingPrompts.length) this.startCorpTurn(after);
    if (after.activePlayer === 'runner' && this.runnerStart?.turnNumber !== after.turnNumber) this.runnerStart = after;

    // The Corp used the tag: a resource left the rig on its turn, or the tag count dropped
    // (any rig card trashed, Retribution included; damage; or the tag count dropped)
    const rig = (st: GameState) => Object.values(st.runner.rig).flat().length;
    if (after.activePlayer === 'corp' && !after.activeRun && (rig(after) < rig(before) || after.runner.grip.length < before.runner.grip.length || after.runner.tags < before.runner.tags)) this.corpTurnUsedTags = true;

    // A run on a remote whose root the Runner fully knew, that gained nothing ('known remote run for nothing')
    if (!before.activeRun && after.activeRun && after.corp.servers[after.activeRun.server]?.isRemote) {
      const root = before.corp.servers[after.activeRun.server]?.root ?? [];
      const known = root.every(c => c.isRezzed || c.faceUp || c.runnerKnows);
      this.remoteRun = {
        server: after.activeRun.server,
        turn: after.turnNumber,
        root: root.length === 0 ? 'empty root' : known ? 'known root' : null,
        score: before.runner.score,
        gone: corpCardsGone(before),
        credits: before.runner.credits,
      };
    }
    if (before.activeRun && !after.activeRun && this.remoteRun) {
      const r = this.remoteRun;
      this.remoteRun = null;
      const last = after.runsThisTurn[after.runsThisTurn.length - 1];
      const gained = after.runner.score > r.score || corpCardsGone(after) > r.gone || after.runner.credits > r.credits;
      if (r.root && last?.server === r.server && last.successful && !gained) this.fire('known remote run for nothing', r.turn, 'runner', `${r.server}: ${r.root}, nothing gained`, r.root);
    }

    // A successful run on an empty Archives
    if (after.runsThisTurn.length > before.runsThisTurn.length) {
      const run = after.runsThisTurn[after.runsThisTurn.length - 1];
      if (run?.server === 'archives' && run.successful && corpCardsGone(before) === 0) this.fire('empty Archives run', after.turnNumber, 'runner', 'Archives held no cards');
    }
    this.misplay.step(before, after, action);
  }

  /** 'Corp stayed broke': opens, extends or closes the stretch of turn starts under 3 credits. */
  private trackBrokeStretch(s: GameState) {
    const stretch = this.brokeStretch;
    if (s.turnNumber >= 3 && s.corp.credits < 3) {
      if (!stretch) {
        this.brokeStretch = { from: s.turnNumber, starts: 1 };
        return;
      }
      stretch.starts++;
      if (!stretch.alarm) {
        this.fire('Corp stayed broke', s.turnNumber, 'corp', '', 'never recovered');
        stretch.alarm = this.alarms[this.alarms.length - 1];
      }
      stretch.alarm.note = `under 3 credits at ${stretch.starts} turn starts in a row from turn ${stretch.from}, ${s.corp.credits} credits now`;
      return;
    }
    if (stretch?.alarm) {
      stretch.alarm.detail = 'recovered';
      stretch.alarm.note = `under 3 credits at ${stretch.starts} turn starts in a row from turn ${stretch.from}, back to ${s.corp.credits} on turn ${s.turnNumber}`;
    }
    this.brokeStretch = null;
  }

  /** At the game's end: a 'Corp stayed broke' stretch still open never recovered (its detail already says so). */
  done(end: GameState) {
    this.checkValues();
    this.misplay.done(end);
    const stretch = this.brokeStretch;
    if (stretch?.alarm) stretch.alarm.note += `; the game ended on turn ${end.turnNumber} still under 3`;
  }

  /**
   * 'valuation not a number' after the game: evaluates every kept board (in the pricing context the game ended in, with
   * the deciding side set: only whether the value is finite is read) and puts each alarm where step() would have.
   * done() calls it; a script that never calls done() and wants this alarm calls it itself after its game.
   */
  checkValues() {
    let fired = 0;
    for (const { state, side, note, at } of this.toValue) {
      const value = this.value(state, side);
      if (Number.isFinite(value)) continue;
      this.alarms.splice(at + fired++, 0, { kind: 'valuation not a number', turn: state.turnNumber, side, note: `evaluate ${value} before ${note}` });
    }
    this.toValue = [];
  }

  private startCorpTurn(s: GameState) {
    this.corpStart = s;
    if (s.turnNumber >= 3 && s.corp.credits < 3 && this.lastCorpCredits >= 3) {
      const top = (m: Map<string, number>) => [...m].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing';
      const ops = s.corp.hq.filter(c => cardDef(c).type_code === 'operation').map(c => `${title(c)} (${cardDef(c).cost ?? 0})`);
      const assets = Object.values(s.corp.servers).flatMap(sv => sv.root).filter(c => cardDef(c).type_code === 'asset').map(c => `${title(c)}${c.isRezzed ? '*' : ''}`);
      const biggest = [...this.spent].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'nothing spent';
      this.fire('Corp went broke', s.turnNumber, 'corp', `${s.corp.credits} credits; since last turn spent: ${top(this.spent)}; gained: ${top(this.gained)}; HQ operations: ${ops.join(', ') || 'none'}; assets: ${assets.join(', ') || 'none'}`, biggest);
    }
    this.trackBrokeStretch(s);
    this.lastCorpCredits = s.corp.credits;
    this.spent = new Map();
    this.gained = new Map();
    this.corpTurnUsedTags = false;
    this.corpTurnIdleClicks = 0;
    for (const c of s.corp.hq.filter(isAgenda)) {
      const entry = this.hqSince.get(c.instanceId);
      if (!entry) {
        this.hqSince.set(c.instanceId, { turn: s.turnNumber, breaches: 0, fired: false });
        continue;
      }
      if (!entry.fired && s.turnNumber - entry.turn >= 3 && entry.breaches >= 2) {
        entry.fired = true;
        this.fire('agenda stuck in HQ', s.turnNumber, 'corp', `${title(c)} in HQ since turn ${entry.turn}; the Runner got into HQ ${entry.breaches} times; ${s.corp.credits} credits`, stuckReason(s));
      }
    }
    for (const id of [...this.hqSince.keys()]) if (!s.corp.hq.some(c => c.instanceId === id)) this.hqSince.delete(id);
  }

  private endCorpTurn(after: GameState) {
    const start = this.corpStart;
    if (!start || start.turnNumber !== after.turnNumber) return;
    // Tagged all turn, a trashable resource (base trash cost 2 credits, rule 4.4.1), and the click and credits for it
    const trashable = start.runner.rig.resources.length > 0 && start.corp.credits >= 2 && start.corp.clicks >= 1;
    if (start.runner.tags > 0 && after.runner.tags > 0 && trashable && !this.corpTurnUsedTags && this.corpTurnIdleClicks > 0) {
      this.fire('tag not used', start.turnNumber, 'corp', `${start.runner.tags} tag(s), ${start.corp.credits} credits, resources: ${start.runner.rig.resources.map(title).join(', ')}`);
    }
    // The same test with the full cost payable: some resource's HQ cards (resourceTrashHqCost) fit in HQ as well
    const payable = start.runner.tags > 0 && trashable && start.runner.rig.resources.some(r => resourceTrashHqCost(start, r) <= start.corp.hq.length);
    if (!payable) return;
    this.tagTurns.payable++;
    if (this.corpTurnUsedTags) this.tagTurns.used++;
    if (after.runner.tags > 0 && !this.corpTurnUsedTags && this.corpTurnIdleClicks > 0) {
      const costs = start.runner.rig.resources.map(r => `${title(r)}${resourceTrashHqCost(start, r) ? ` (+${resourceTrashHqCost(start, r)} HQ)` : ''}`);
      this.fire('payable tag not used', start.turnNumber, 'corp', `${start.runner.tags} tag(s), ${start.corp.credits} credits, ${start.corp.hq.length} cards in HQ, resources: ${costs.join(', ')}`);
    }
  }

  private endRunnerTurn(before: GameState, after: GameState) {
    const start = this.runnerStart;
    if (!start) return;
    const runs = before.runsThisTurn;
    // HQ breaches for the agendas waiting in HQ
    if (runs.some(r => r.server === 'hq' && r.successful)) for (const entry of this.hqSince.values()) entry.breaches++;
    // Fruitless turns on a central: got in, but no points and no Corp card trashed or stolen
    const gained = before.runner.score > start.runner.score || corpCardsGone(before) > corpCardsGone(start);
    // (R&D digs come up empty often enough to be no sign of a mistake)
    for (const server of ['hq', 'archives']) {
      const ran = runs.some(r => r.server === server && r.successful);
      if (!ran) {
        this.fruitless.delete(server);
        continue;
      }
      const n = gained ? 0 : (this.fruitless.get(server) ?? 0) + 1;
      this.fruitless.set(server, n);
      if (n === 3) this.fire('fruitless runs', start.turnNumber, 'runner', `3 turns in a row into ${server} for nothing`);
    }
    // An advanced card in a remote the Runner could afford to get into, left alone
    if (start.runner.clicks > 0) {
      for (const sv of Object.values(start.corp.servers)) {
        // Only real agendas: skipped traps and assets were 98% of skips in the first batch (the Runner reads trap odds from the decklist)
        const target = sv.isRemote ? sv.root.find(c => c.advancementCounters > 0 && !c.isRezzed && isAgenda(c)) : undefined;
        if (!target) continue;
        if (sv.ice.some(i => !i.isRezzed)) continue;
        const cost = roundZeroRead(() => sv.ice.reduce((n, i) => n + iceCost(start, i), 0));
        if (cost > start.runner.credits) continue;
        if (runs.some(r => r.server === sv.id)) continue;
        const what = isAgenda(target) ? 'agenda' : isTrap(target.cardCode) ? 'trap' : cardDef(target).type_code;
        this.fire('open target skipped', start.turnNumber, 'runner', `${sv.id}: ${title(target)} (${target.advancementCounters} counters) behind ${sv.ice.length} rezzed ice costing about ${cost.toFixed(1)}, Runner had ${start.runner.credits} credits`, what);
      }
    }
    void after;
  }
}
