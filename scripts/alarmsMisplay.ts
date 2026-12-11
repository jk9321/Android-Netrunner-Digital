/**
 * The misplay scanner's alarms (Jeff 2026-12-08: catch #90/#92/#93-class misplays across self-play, not only in his own
 * games; design and the coordinators' edits: /mnt/project-files/netrunner-ai/misplay-scan/step0-design.md 3D, rev 1).
 * AlarmTracker (alarms.ts) owns one MisplayWatch and calls step() after every engine step and done() at the end; it
 * fires through the tracker, so these alarms land in the same list, record and dump path as the older ones. Turn
 * boundaries are read here from activePlayer changes, so a Corp turn's draws are counted from its first step.
 *
 * Every check reads the engine state and the action only, never the AI (`RULE-SCRIPT-RULES`), so a game plays the same
 * with or without them. The thresholds in MISPLAY_READING are reading rules for the scanner, not numbers the AI plays by.
 */
import { CardInstance, GameAction, GameState, cardDef, findCardAnywhere } from '../src/core';
import type { Alarm, AlarmKind } from './alarms';
import { DeckLedger, STALL_CREDITS, isStall } from './deckLedger';

export const MISPLAY_READING = {
  /** 'Corp drew from thin R&D': an optional Corp draw that leaves R&D under this many cards. */
  thinRd: 3,
  /** 'Corp idle': this many Corp turns in a row with no install, advance or score, ending on at least idleCorpCredits. */
  idleTurns: 3,
  idleCorpCredits: 8,
  /** 'credits floating': this many own turns in a row ending on at least floatCredits with no change in the side's score. */
  floatTurns: 4,
  floatCredits: 15,
  /** 'no iced remote': from this Corp turn, an agenda in HQ and no remote with ice. */
  icedRemoteTurn: 8,
  /** 'tag kept': this many Runner turns in a row ended tagged, each begun with a click and tagCredits to remove one (rule 1.3.3b: click, 2 credits). */
  tagKeptTurns: 2,
  tagCredits: 2,
  /** 'tag churn': a tag taken by choice, then one removed on the next Runner turn, this many times in a game. */
  churnTimes: 2,
  /** 'hosted credits idle': at least hostedCredits on Runner cards at the end of hostedTurns Runner turns in a row, none spent. */
  hostedCredits: 5,
  hostedTurns: 3,
  /** 'Corp held agendas': fires once, at this many stall turns in a game (deckLedger.ts isStall). */
  stallTurns: 3,
  /** 'Corp decked': how many of the last Corp turns the note lists (R&D size, draws by source). */
  deckedLookback: 5,
} as const;

type Side = 'corp' | 'runner';
/** Fires an alarm through AlarmTracker and returns it (a running count updates its note). */
type Fire = (kind: AlarmKind, turn: number, side: Side, note: string, detail?: string, data?: object) => Alarm;

const title = (c: CardInstance) => cardDef(c).title;
const titleOf = (code: string) => cardDef({ cardCode: code } as CardInstance).title;
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const archived = (s: GameState) => [...s.corp.archives.faceUp, ...s.corp.archives.faceDown];
const runnerCards = (s: GameState) => [s.runner.identity, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
/** Credits hosted on the Runner's identity and installed cards. */
export const hostedCredits = (s: GameState) => runnerCards(s).reduce((n, c) => n + (c.tokens.credit ?? 0), 0);
const icedRemote = (s: GameState) => Object.values(s.corp.servers).some(sv => sv.isRemote && sv.ice.length > 0);
const top = (m: Map<string, number>) => [...m].sort((x, y) => y[1] - x[1]);
const list = (m: Map<string, number>) => top(m).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';

/** What made a step happen, by name: the card behind a prompt answer, ability or played card; else the action. */
export function sourceOf(before: GameState, after: GameState, action?: GameAction): string {
  if (before.activePlayer === 'runner' && after.activePlayer === 'corp') return 'Corp turn start';
  if (!action) return 'engine';
  // the turn's mandatory draw and turn-start triggers (rules 5.6.1)
  if (action.type === 'START_TURN') return `${action.player === 'corp' ? 'Corp' : 'Runner'} turn start`;
  if (action.type === 'RESOLVE_PROMPT') {
    const prompt = before.pendingPrompts.find(p => p.id === action.promptId);
    if (prompt && 'source' in prompt) return `${titleOf(prompt.source.cardCode)} (answer)`;
    return `${prompt?.kind ?? 'prompt'} (answer)`;
  }
  if ('cardInstanceId' in action) {
    const card = findCardAnywhere(before, action.cardInstanceId);
    if (card) return title(card);
  }
  if (action.type === 'DRAW_CARD') return 'click draw';
  return action.type.toLowerCase();
}

interface Stretch {
  from: number;
  turns: number;
  score: number;
  fired?: boolean;
}

/** Watches one game for the misplay scanner's alarms. */
export class MisplayWatch {
  // Corp turn
  private corpBuilt = false;
  private corpIdle = 0;
  private corpDraws = new Map<string, number>();
  private corpDiscards = 0;
  private thinFired = -1;
  private noIcedRemoteFired = false;
  /** Per Corp turn start: R&D size and the turn's draws by source (for 'Corp decked') */
  private corpTurns: { turn: number; rd: number; draws: Map<string, number> }[] = [];
  // Runner turn
  private runnerStart: GameState | null = null;
  private runnerBuilt = false;
  private runnerIdle = 0;
  private hostedSpent = false;
  private hostedIdle = 0;
  private tagKept = 0;
  private tagSource = 'unknown';
  /** Runner turns a tag was taken by choice, and the churn count and its alarm */
  private choiceTags = new Set<number>();
  private churn: { times: number; sources: Map<string, number>; alarm?: Alarm } = { times: 0, sources: new Map() };
  private corpStart: GameState | null = null;
  /** The whole game's R&D outflow and Corp clicks, for 'Corp decked' */
  private ledger = new DeckLedger();
  private stalls = 0;
  /** The encounter whose 'unless pays' subroutine the Runner paid: ice id and what it paid */
  private paid: { iceId: string; credits: number; had: number } | null = null;
  /** Unforced agendas sent from HQ to Archives this Corp turn, read when the Runner's turn begins (readThrown) */
  private thrown: { turn: number; ids: string[]; unforced: number; source: string; note: string }[] = [];
  private floating: Record<Side, Stretch | null> = { corp: null, runner: null };

  constructor(private fire: Fire) {}

  step(before: GameState, after: GameState, action?: GameAction) {
    if (this.thrown.length && before.activePlayer === 'runner') this.readThrown(before);
    const player = action?.player;
    if (!this.corpStart && before.activePlayer === 'corp') this.startCorpTurn(before);
    if (before.activePlayer === 'corp' && after.activePlayer === 'runner') {
      if (this.corpStart) this.endCorpTurn(this.corpStart, after);
      this.startRunnerTurn(after);
    }
    if (before.activePlayer === 'runner' && after.activePlayer === 'corp') {
      this.endRunnerTurn(before);
      this.startCorpTurn(after);
    }
    // Corp draws (R&D to HQ, by card id) and where they came from
    if (after.corp.rd.length < before.corp.rd.length && after.corp.hq.length > 0) {
      const rdIds = new Set(before.corp.rd.map(c => c.instanceId));
      const drawn = after.corp.hq.filter(c => rdIds.has(c.instanceId)).length;
      if (drawn > 0) {
        const source = sourceOf(before, after, action);
        const turn = this.corpTurns[this.corpTurns.length - 1];
        if (turn) turn.draws.set(source, (turn.draws.get(source) ?? 0) + drawn);
        if (source !== 'Corp turn start' && after.activePlayer === 'corp') {
          this.corpDraws.set(source, (this.corpDraws.get(source) ?? 0) + drawn);
          if (after.corp.rd.length < MISPLAY_READING.thinRd && this.thinFired !== after.turnNumber) {
            this.thinFired = after.turnNumber;
            this.fire('Corp drew from thin R&D', after.turnNumber, 'corp', `${source} drew ${drawn}, R&D now ${after.corp.rd.length}`, source);
          }
        }
      }
    }
    // Corp cards leaving HQ for Archives on the Corp's own say: not in a run, not a Runner action, and not the acting
    // card itself (a played operation, or a card whose ability trashes itself from HQ as its cost: Slash and Burn)
    if (after.corp.hq.length < before.corp.hq.length && !before.activeRun && player !== 'runner') {
      const inArchives = new Set(archived(after).map(c => c.instanceId));
      const prompt = action?.type === 'RESOLVE_PROMPT' ? before.pendingPrompts.find(p => p.id === action.promptId) : undefined;
      const self = action && 'cardInstanceId' in action ? action.cardInstanceId : prompt && 'source' in prompt ? prompt.source.instanceId : undefined;
      const handSize = prompt?.kind === 'discard';
      const gone = before.corp.hq.filter(c => c.instanceId !== self && inArchives.has(c.instanceId));
      const source = handSize ? 'hand-size discard' : sourceOf(before, after, action);
      if (handSize) this.corpDiscards += gone.length;
      // Jeff's rule (never discard an agenda while a non-agenda could go) is about choice: of the cards that left, only
      // those past the non-agendas HQ held are forced to be agendas
      const agendas = gone.filter(isAgenda);
      const nonAgendas = before.corp.hq.filter(h => h.instanceId !== self && !isAgenda(h)).length;
      const forced = Math.max(0, gone.length - nonAgendas);
      // read when the Runner's turn begins: an agenda the Corp moves out of Archives again first (Spin Doctor shuffling
      // it back into R&D in the same window) was never exposed
      if (agendas.length > forced)
        this.thrown.push({ turn: before.turnNumber, ids: agendas.map(c => c.instanceId), unforced: agendas.length - forced, source, note: `${agendas.map(title).join(', ')} to Archives by ${source}: ${gone.length} card(s) left HQ with ${nonAgendas} non-agenda(s) in it, ${forced} agenda(s) forced` });
      if (!handSize)
        for (const c of gone) {
          const kind = typeOf(c) === 'ice' ? (icedRemote(before) ? 'ice' : 'ice, no iced remote') : isAgenda(c) ? 'agenda' : 'other';
          this.fire('Corp trashed own card from HQ', before.turnNumber, 'corp', `${title(c)} by ${source}`, kind);
        }
    }
    this.ledger.step(before, after, action);
    // Corp building: install, advance or score
    if (before.activePlayer === 'corp' && player === 'corp' && ['INSTALL_CARD', 'ADVANCE_CARD', 'SCORE_AGENDA'].includes(action!.type)) this.corpBuilt = true;
    if (after.corp.score > before.corp.score) this.corpBuilt = true;
    // Runner: installs, hosted credits spent, tags taken and removed, 'unless pays' paid during an encounter
    if (before.activePlayer === 'runner' && player === 'runner' && action?.type === 'INSTALL_CARD') this.runnerBuilt = true;
    if (hostedCredits(after) < hostedCredits(before)) this.hostedSpent = true;
    if (after.runner.tags > before.runner.tags) {
      this.tagSource = sourceOf(before, after, action);
      if (action?.type === 'RESOLVE_PROMPT' && player === 'runner') this.choiceTags.add(before.turnNumber);
    }
    // a tag taken by choice (a Runner prompt answer, e.g. Taka's end-of-turn tag) removed on the next Runner turn; the
    // end-of-turn answer may land on either side of the turn number's change, so the same turn counts too
    const turn = after.turnNumber;
    const taken = this.choiceTags.has(turn - 1) ? turn - 1 : this.choiceTags.has(turn) ? turn : null;
    if (action?.type === 'REMOVE_TAG' && player === 'runner' && after.runner.tags < before.runner.tags && taken !== null) {
      this.choiceTags.delete(taken);
      const c = this.churn;
      c.times++;
      c.sources.set(this.tagSource, (c.sources.get(this.tagSource) ?? 0) + 1);
      const note = `${c.times} times a tag taken by choice was removed on the next turn (${list(c.sources)})`;
      if (c.alarm) c.alarm.note = note;
      else if (c.times >= MISPLAY_READING.churnTimes) c.alarm = this.fire('tag churn', turn, 'runner', note, top(c.sources)[0][0]);
    }
    const enc = before.activeRun?.encounter;
    const pool = (s: GameState) => s.runner.credits + hostedCredits(s);
    if (enc && action?.type === 'RESOLVE_PROMPT' && player === 'runner' && pool(after) < pool(before) && after.activeRun?.encounter?.iceId === enc.iceId) {
      this.paid = { iceId: enc.iceId, credits: pool(before) - pool(after), had: pool(before) };
    }
    if (this.paid && before.activeRun?.encounter?.iceId !== this.paid.iceId) this.paid = null;
    if (this.paid && before.activeRun && !after.activeRun) {
      const last = after.runsThisTurn[after.runsThisTurn.length - 1];
      if (last && !last.successful && action?.type !== 'JACK_OUT') {
        const ice = findCardAnywhere(before, this.paid.iceId);
        const name = ice ? title(ice) : 'ice';
        this.fire('paid then ended', before.turnNumber, 'runner', `paid ${this.paid.credits} to ${name}, then it ended the run; had ${this.paid.had} (pool + hosted)`, name);
      }
      this.paid = null;
    }
  }

  private startCorpTurn(s: GameState) {
    this.corpStart = s;
    this.ledger.startCorpTurn(s);
    this.corpTurns.push({ turn: s.turnNumber, rd: s.corp.rd.length, draws: new Map() });
    if (this.corpTurns.length > MISPLAY_READING.deckedLookback) this.corpTurns.shift();
    this.corpBuilt = false;
    this.corpDraws = new Map();
    this.corpDiscards = 0;
    if (!this.noIcedRemoteFired && s.turnNumber >= MISPLAY_READING.icedRemoteTurn && s.corp.hq.some(isAgenda) && !icedRemote(s)) {
      this.noIcedRemoteFired = true;
      const ice = s.corp.hq.filter(c => typeOf(c) === 'ice').length;
      this.fire('no iced remote', s.turnNumber, 'corp', `${s.corp.hq.filter(isAgenda).map(title).join(', ')} in HQ, ${ice} ice in HQ, ${s.corp.credits} credits`, ice ? 'ice in HQ' : 'no ice in HQ');
    }
  }

  private endCorpTurn(start: GameState, after: GameState) {
    if (this.corpDiscards > 0 && this.corpDraws.size > 0) {
      const drew = [...this.corpDraws.values()].reduce((a, b) => a + b, 0);
      this.fire('Corp drew into discard', start.turnNumber, 'corp', `drew ${drew} (${list(this.corpDraws)}), discarded ${this.corpDiscards} at hand size`, top(this.corpDraws)[0][0]);
    }
    this.corpIdle = !this.corpBuilt && after.corp.credits >= MISPLAY_READING.idleCorpCredits ? this.corpIdle + 1 : 0;
    if (this.corpIdle === MISPLAY_READING.idleTurns)
      this.fire('Corp idle', start.turnNumber - MISPLAY_READING.idleTurns + 1, 'corp', `${MISPLAY_READING.idleTurns} turns with no install, advance or score, ${after.corp.credits} credits`);
    this.float('corp', start.turnNumber, after.corp.credits, after.corp.score);
    const row = this.ledger.last();
    if (row && isStall(row) && ++this.stalls === MISPLAY_READING.stallTurns)
      this.fire('Corp held agendas', start.turnNumber, 'corp', `${this.stalls} Corp turns began with an agenda in HQ, an iced remote and ${STALL_CREDITS}+ credits, and installed or advanced no agenda; this one ended on ${after.corp.credits} credits, ${row.agendasInHq} agenda(s) in HQ, score ${after.corp.score}-${after.runner.score}`);
  }

  private startRunnerTurn(s: GameState) {
    this.runnerStart = s;
    this.runnerBuilt = false;
    this.hostedSpent = false;
  }

  /** `last`: the board as the Runner's turn ended (before the Corp's turn began). */
  private endRunnerTurn(last: GameState) {
    const start = this.runnerStart;
    if (!start || start.turnNumber !== last.turnNumber) return;
    const credits = (s: GameState) => s.runner.credits + hostedCredits(s);
    const hostedBy = runnerCards(last).filter(c => (c.tokens.credit ?? 0) > 0).map(c => `${title(c)} ${c.tokens.credit}`).join(', ') || 'none';
    // Runner idle: no run, no install, credits (pool + hosted) not falling
    const idle = last.runsThisTurn.length === 0 && !this.runnerBuilt && credits(last) >= credits(start);
    this.runnerIdle = idle ? this.runnerIdle + 1 : 0;
    if (this.runnerIdle === MISPLAY_READING.idleTurns) {
      const open = (id: string) => !last.corp.servers[id]?.ice.some(i => i.isRezzed);
      this.fire('Runner idle', last.turnNumber - MISPLAY_READING.idleTurns + 1, 'runner', `${MISPLAY_READING.idleTurns} turns with no run or install; ${last.runner.credits} credits in the pool, hosted: ${hostedBy}`, open('hq') && open('rd') ? 'HQ and R&D have no rezzed ice' : 'centrals iced');
    }
    // Hosted credits idle
    this.hostedIdle = hostedCredits(last) >= MISPLAY_READING.hostedCredits && !this.hostedSpent ? this.hostedIdle + 1 : 0;
    if (this.hostedIdle === MISPLAY_READING.hostedTurns) {
      const most = runnerCards(last).sort((a, b) => (b.tokens.credit ?? 0) - (a.tokens.credit ?? 0))[0];
      this.fire('hosted credits idle', last.turnNumber - MISPLAY_READING.hostedTurns + 1, 'runner', `${hostedCredits(last)} hosted credits unspent for ${MISPLAY_READING.hostedTurns} turns: ${hostedBy}`, title(most));
    }
    // Tag kept: ended tagged, though the turn began with a click and the credits to remove one
    const couldClear = start.runner.clicks >= 1 && start.runner.credits >= MISPLAY_READING.tagCredits;
    this.tagKept = last.runner.tags > 0 && couldClear ? this.tagKept + 1 : 0;
    if (this.tagKept === MISPLAY_READING.tagKeptTurns)
      this.fire('tag kept', last.turnNumber - MISPLAY_READING.tagKeptTurns + 1, 'runner', `${MISPLAY_READING.tagKeptTurns} turns ended with ${last.runner.tags} tag(s), ${last.runner.credits} credits; last tag from ${this.tagSource}`, this.tagSource);
    this.float('runner', last.turnNumber, credits(last), last.runner.score);
  }

  /** 'credits floating': a side's stretch of own turns ending on floatCredits or more with its score unchanged. */
  private float(side: Side, turn: number, credits: number, score: number) {
    const st = this.floating[side];
    if (credits < MISPLAY_READING.floatCredits || (st && st.score !== score)) {
      this.floating[side] = credits >= MISPLAY_READING.floatCredits ? { from: turn, turns: 1, score } : null;
      return;
    }
    if (!st) {
      this.floating[side] = { from: turn, turns: 1, score };
      return;
    }
    st.turns++;
    if (st.turns === MISPLAY_READING.floatTurns && !st.fired) {
      st.fired = true;
      this.fire('credits floating', st.from, side, `${st.turns} turns in a row ended on ${MISPLAY_READING.floatCredits}+ credits (${credits} now), score unchanged at ${score}`);
    }
  }

  /** At the game's end: 'Corp decked', with the last Corp turns' R&D sizes and draws by source, and the whole game's ledger as its data. */
  /** 'Corp agenda thrown away': the unforced agendas still in Archives as the Runner's turn begins (or the game ends). */
  private readThrown(s: GameState) {
    const inArchives = new Set(archived(s).map(c => c.instanceId));
    for (const t of this.thrown) {
      const still = t.ids.filter(id => inArchives.has(id)).length;
      if (Math.min(t.unforced, still) === 0) continue;
      const back = t.ids.length - still;
      this.fire('Corp agenda thrown away', t.turn, 'corp', t.note + (back ? `; ${back} left Archives again before the Runner's turn` : ''), t.source);
    }
    this.thrown = [];
  }

  done(end: GameState) {
    if (this.thrown.length) this.readThrown(end);
    if (!/decked/i.test(end.winReason ?? '')) return;
    const draws = new Map<string, number>();
    for (const t of this.corpTurns) for (const [k, n] of t.draws) draws.set(k, (draws.get(k) ?? 0) + n);
    const agendas = end.corp.hq.filter(isAgenda).length;
    const rd = this.corpTurns.map(t => `T${t.turn} ${t.rd}`).join(', ');
    const extra = top(draws).find(([k]) => k !== 'Corp turn start')?.[0] ?? 'turn-start draws only';
    const ledger = this.ledger.summary(end);
    const clock = ledger.clockTurn === null ? 'never on a clock' : `on the clock from T${ledger.clockTurn} at ${ledger.clockScore!.join('-')}`;
    this.fire('Corp decked', end.turnNumber, 'corp', `${agendas} agenda(s) in HQ; ${clock}; R&D at turn start: ${rd}; draws in those turns: ${list(draws)}`, extra, ledger);
  }
}
