/**
 * SimpleCorpAI (src/ai/simpleCorp.ts) against today's Runner on fixed deals, one JSON line a game with
 * the result and Jeff's four behaviour bars (locked windows a game, ice on the remote at an agenda install, share of
 * installed ice rezzed, agendas held in HQ at turn start). Measurement only.
 *
 *   DEALS=scripts/gameplan/g3-deals.json FROM=0 N=40 SHARD=0/4 bun scripts/simple-corp/play.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, activePrompt, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { agendaCountersOf } from '../../src/ai/cards';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { STARTUP_POOL_DECKS } from '../../src/data/testDecks/startupPool';
import { WIDE_LIST_DECKS } from './wide-lists-decks';
import { createAgent } from '../../src/ai';
import { SIMPLE, SimpleCorpAI, locked } from '../../src/ai/simpleCorp';
import { scoringRemoteNow } from '../../src/ai/board';
import { lockRezCost, serverBreakIn } from '../../src/ai/iceFit';
import { BLOCK } from '../../src/ai/subroutineCosts';
import { applyPlanOff } from '../../src/ai/synergy';
import { scorecardRecorder } from './scorecard';
import { lastTurnsNow } from '../../src/ai/lastTurns';

// The Corp with pieces off, e.g. PLAN_OFF=corp:runnerReply (no imagined Runner), from env or ARGS planoff=a,b
// (CI sets PLAN_OFF empty when its plan_off input is unset, so an empty one falls through)
applyPlanOff(process.env.PLAN_OFF || (process.env.ARGS?.match(/planoff=(\S+)/)?.[1] ?? ''));

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
const from = Number(process.env.FROM ?? 0);
const n = Number(process.env.N ?? deals.length);
const jobs = deals.slice(from, from + n).filter((_, i) => i % shards === shard);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS, ...STARTUP_POOL_DECKS, ...WIDE_LIST_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const typ = (c: { cardCode: string }) => cardDef(c as never).type_code;
const pts = (cs: { cardCode: string }[]) => cs.reduce((m, c) => m + (cardDef(c as never).agenda_points ?? 0), 0);
const ARGS = process.env.ARGS ?? '';
// CORP=beta played the old Corp (HeuristicCorpAI), deleted: only SimpleCorpAI plays
if ((process.env.CORP ?? ARGS.match(/corp=(\w+)/)?.[1] ?? 'simple') !== 'simple') throw new Error('CORP=beta was the old Corp, deleted: only SimpleCorpAI plays');
const TRACE = !!process.env.TRACE && process.env.TRACE !== '0';
// An arm: steps=a,b,c (SIMPLE.steps) and opt=key:value;key:value (other SIMPLE settings), from ARGS or env
const stepsArg = process.env.STEPS ?? ARGS.match(/steps=(\S+)/)?.[1];
if (stepsArg) SIMPLE.steps = stepsArg.split(',');
const optArg = process.env.OPT ?? ARGS.match(/opt=(\S+)/)?.[1];
for (const kv of (optArg ?? '').split(';').filter(Boolean)) {
  const [k, v] = kv.split(':');
  if (!(k in SIMPLE)) throw new Error(`no SIMPLE setting named ${k}`);
  (SIMPLE as Record<string, unknown>)[k] = v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : Number.isNaN(Number(v)) ? v : Number(v);
}
const ARM = process.env.ARM ?? ARGS.match(/arm=(\S+)/)?.[1] ?? 'simple';
// scorecard=1: the wide plan's scorecard and rails a game (scorecard.ts)
const SCORECARD = /(?:^|\s)scorecard=1(?:\s|$)/.test(ARGS);

for (const [seed, corpName, runnerName] of jobs) {
  const t0 = Date.now();
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corp = new SimpleCorpAI();
  // Corp think time: every agent call timed (chooseAction, chooseRez, prompts), so B3's budget reads per decision.
  const clock = { ms: 0, calls: 0, depth: 0 };
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(corp)) as (keyof typeof corp)[]) {
    const f = corp[key];
    if (String(key) === 'constructor' || typeof f !== 'function' || !/^choose/.test(String(key))) continue;
    (corp as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
      if (clock.depth > 0) return (f as (...x: unknown[]) => unknown).apply(corp, a);
      const t = performance.now();
      clock.depth++;
      try {
        return (f as (...x: unknown[]) => unknown).apply(corp, a);
      } finally {
        clock.depth--;
        clock.ms += performance.now() - t;
        clock.calls++;
      }
    };
  }
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
  let windows = 0,
    windowsUsed = 0,
    hqAgendaTurns = 0,
    corpTurns = 0,
    hqAgendaSum = 0,
    iceSeen = 0,
    iceRezzed = 0,
    brokeTurns = 0;
  const installIce: number[] = [];
  const installGap: number[] = [];
  let firstRemoteIce = 0;
  let openWindowTurn = -1;
  let lastTurn = -1;
  const stolen: Record<string, number> = {};
  // Ice installs and credits spent on ice (install + rez) by server kind: HQ v R&D v Archives v remote
  const iceSpend: Record<string, { n: number; cr: number; rez: number }> = {};
  const iceAt = (st: typeof gr.state, id: string) => {
    const e = Object.entries(st.corp.servers).find(([, v]) => v.ice.some(c => c.instanceId === id));
    return e ? (e[1].isRemote ? 'remote' : e[0]) : null;
  };
  let acted = false;
  // Per Corp card title: [turns held in HQ at turn start, plays, installs, rezzes, abilities, advances]
  const cards: Record<string, number[]> = {};
  const kinds: Record<string, number> = {};
  const leaks: Record<string, number> = {};
  const advancedUnheld = new Set<string>();
  const fate = new Map<string, { id: string; server: string; bare: boolean; turn: number; state: string; rc?: number; ran?: boolean }>();
  const fateEx: string[] = [];
  const agendaIn = new Map<string, { turn: number; lockedAt: boolean; ice: number }>();
  const remoteSteals: string[] = [];
  const engineTurns: { t: number; pieces: string; wide: number; bareRoots: number; cr: number; score0: number; scored?: number }[] = [];
  const scatter: string[] = [];
  // agendaCounters cards (Moon Pool): uses, HQ agendas trashed, counters placed on agendas
  const agendaLine = { uses: 0, hqAgendas: 0, counters: 0, onAgenda: 0 };
  const use = (t: string) => (cards[t] ??= [0, 0, 0, 0, 0, 0]);
  // The Runner's own clicks on basic draws and credits, and per watched card title: [played or installed, ability uses, turns in the grip]
  const runnerBasics = { draws: 0, credits: 0 };
  const watched: Record<string, number[]> = { 'Dr. Nuka Vrolyck': [0, 0, 0], 'The Class Act': [0, 0, 0] };
  // The Runner's hand-limit discards; last = no other copy left in the grip or installed
  const disc = { all: 0, last: 0 };
  let lastRunnerTurn = -1;
  const card = SCORECARD ? scorecardRecorder() : undefined;
  let steps = 0;
  // Last turns (F382): Corp main-phase decisions where lastTurnsNow reads true (in both arms: off counts where it would fire), the first one's turn
  const lastTurns = { decisions: 0, firstTurn: 0 };
  for (; steps < 20000; steps++) {
    const s = gr.state;
    if (s.winner) break;
    if (s.activePlayer === 'corp' && s.phase === 'corp_turn' && !s.activeRun && s.corp.clicks > 0 && !activePrompt(s) && lastTurnsNow(s)) {
      lastTurns.decisions++;
      lastTurns.firstTurn ||= s.turnNumber;
    }
    if (!gr.step()) break;
    const a = gr.state;
    const act = gr.last as GameAction;
    card?.step(s, act, a);
    const discarding = activePrompt(s);
    if (discarding?.kind === 'discard' && discarding.side === 'runner') {
      const kept = new Set(a.runner.grip.map(c => c.instanceId));
      const rig = a.runner.rig;
      const have = new Set([...a.runner.grip, ...rig.programs, ...rig.hardware, ...rig.resources].map(c => cardDef(c).title));
      const gone = s.runner.grip.filter(c => !kept.has(c.instanceId)).map(c => cardDef(c).title);
      disc.all += gone.length;
      disc.last += new Set(gone.filter(t => !have.has(t))).size;
    }
    if (act.player === 'runner' && s.activePlayer === 'runner') {
      if (s.turnNumber !== lastRunnerTurn) {
        lastRunnerTurn = s.turnNumber;
        for (const t of new Set(s.runner.grip.map(c => cardDef(c).title))) if (watched[t]) watched[t][2]++;
      }
      if (act.type === 'DRAW_CARD') runnerBasics.draws++;
      if (act.type === 'GAIN_CREDIT') runnerBasics.credits++;
      if (act.type === 'INSTALL_CARD' || act.type === 'PLAY_OPERATION_OR_EVENT' || act.type === 'USE_ABILITY') {
        const c = findCardAnywhere(s, act.cardInstanceId);
        const w = c && watched[cardDef(c).title];
        if (w) w[act.type === 'USE_ABILITY' ? 1 : 0]++;
      }
    }
    // Corp turn start (its first main-phase action, after the mandatory draw): HQ agendas, windows
    if (s.activePlayer === 'corp' && act.player === 'corp' && !s.turnStep && !s.activeRun && s.corp.clicks === s.corp.maxClicks && s.turnNumber !== lastTurn && !s.pendingPrompts.length) {
      lastTurn = s.turnNumber;
      for (const c of new Set(s.corp.hq.map(c => cardDef(c).title))) use(c)[0]++;
      corpTurns++;
      const hqAg = s.corp.hq.filter(c => typ(c) === 'agenda').length;
      hqAgendaSum += hqAg;
      if (s.corp.credits < 3 && s.turnNumber > 3) brokeTurns++;
      openWindowTurn = -1;
      acted = false;
      // Engine-deck read (go-wide HB): turns starting with Flood the Market and an agenda in HQ, what Flood counts
      // (remotes with a root card and ice), and whether an agenda is scored this turn
      const flood = s.corp.hq.filter(c => cardDef(c).title === 'Flood the Market' || cardDef(c).title === 'Nanomanagement').map(c => cardDef(c).title);
      if (flood.length && hqAg) {
        const wide = Object.values(s.corp.servers).filter(v => v.isRemote && v.root.length > 0 && v.ice.length > 0).length;
        const bareRoots = Object.values(s.corp.servers).filter(v => v.isRemote && v.root.length > 0 && !v.ice.length).length;
        engineTurns.push({ t: s.turnNumber, pieces: flood.join('+'), wide, bareRoots, cr: s.corp.credits, score0: s.corp.score });
      }
      if (s.turnNumber >= 3 && hqAg) {
        hqAgendaTurns++;
        const open = Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length > 0 && v.root.every(c => typ(c) === 'upgrade'));
        if (open.some(v => { const b = serverBreakIn(s, v.id); return b === BLOCK || b > s.runner.credits + 3; })) {
          windows++;
          openWindowTurn = s.turnNumber;
        }
      }
    }
    const lp = activePrompt(s);
    const lineFact = lp && 'source' in lp ? agendaCountersOf(lp.source.cardCode) : undefined;
    if (lineFact && lp && 'source' in lp && act.type === 'RESOLVE_PROMPT' && act.choice.kind === 'effect_cards') {
      const ids = act.choice.cardInstanceIds;
      if (lp.source.step === lineFact.steps.trash) {
        agendaLine.uses++;
        agendaLine.hqAgendas += s.corp.hq.filter(c => ids.includes(c.instanceId) && typ(c) === 'agenda').length;
      }
      if (lp.source.step === lineFact.steps.place && ids.length) {
        agendaLine.counters += ids.length;
        agendaLine.onAgenda += Object.values(s.corp.servers).flatMap(v => v.root).filter(c => ids.includes(c.instanceId) && typ(c) === 'agenda').length;
      }
    }
    if (act.player === 'corp') {
      const id = (act as { cardInstanceId?: string }).cardInstanceId;
      const card = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(c => c.instanceId === id) : undefined;
      if (card) {
        const k = act.type === 'PLAY_OPERATION_OR_EVENT' ? 1 : act.type === 'INSTALL_CARD' ? 2 : act.type === 'REZ_CARD' ? 3 : act.type === 'USE_ABILITY' ? 4 : act.type === 'ADVANCE_CARD' ? 5 : -1;
        if (k > 0) use(cardDef(card).title)[k]++;
      }
    }
    if (act.player === 'corp' && s.activePlayer === 'corp') {
      if (act.type === 'INSTALL_CARD') {
        const card = s.corp.hq.find(c => c.instanceId === act.cardInstanceId);
        if (card && typ(card) === 'agenda') {
          const sv = Object.values(a.corp.servers).find(v => v.root.some(c => c.instanceId === card.instanceId));
          if (sv) {
            installIce.push(sv.ice.length);
            // The Runner's break-in to the agenda's remote (ice read as rezzed) less its credits: <= 0 = open; 99 = a wall
            const b = sv.ice.length ? serverBreakIn(a, sv.id) : 0;
            installGap.push(b === BLOCK ? 99 : Math.round(b - a.runner.credits));
          }
          acted = true;
        }
      }
      if (act.type === 'SCORE_AGENDA') acted = true;
    }
    if (act.player === 'corp' && (act.type === 'INSTALL_CARD' || act.type === 'REZ_CARD')) {
      const where = iceAt(a, act.cardInstanceId);
      const wasRezzed = act.type === 'REZ_CARD' && !!s.corp.servers && Object.values(s.corp.servers).some(v => v.ice.some(c => c.instanceId === act.cardInstanceId && c.isRezzed));
      if (where && !wasRezzed) {
        const b = (iceSpend[where] ??= { n: 0, cr: 0, rez: 0 });
        if (act.type === 'INSTALL_CARD') b.n++;
        else b.rez++;
        b.cr += Math.max(0, s.corp.credits - a.corp.credits);
      }
    }
    // Corp main-phase play by kind (the action kinds the Simple Corp's steps never propose; action-coverage-1220.md)
    if (act.player === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !s.pendingPrompts.length) {
      const k = (n: string) => (kinds[n] = (kinds[n] ?? 0) + 1);
      const at = (st: typeof s, id: string) => Object.entries(st.corp.servers).find(([, v]) => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id));
      const sr = scoringRemoteNow(s);
      if (act.type === 'INSTALL_CARD') {
        const card = s.corp.hq.find(c => c.instanceId === act.cardInstanceId);
        const t = card ? typ(card) : '';
        const to = act.asNewRemote ? 'new' : (act.targetServerId ?? '');
        if (act.trashFirst?.length) k('1 install over a root card');
        if (t === 'agenda' && (to === 'new' || (sr && to !== sr.id))) k('2 agenda outside the scoring remote');
        if (t === 'asset' && to !== 'new') k('3 asset into an existing remote');
        if (t === 'upgrade' && to !== 'hq' && to !== sr?.id) k('4 upgrade outside scoring remote/HQ');
        if (t === 'ice' && to === 'archives') k('5 ice on Archives');
        if (act.faceUp) k('8 faceup install');
      }
      if (act.type === 'REZ_CARD') {
        const c = at(s, act.cardInstanceId)?.[1].root.find(x => x.instanceId === act.cardInstanceId) ?? at(s, act.cardInstanceId)?.[1].ice.find(x => x.instanceId === act.cardInstanceId);
        const t = c ? typ(c) : '?';
        const start = s.turnStep?.kind === 'corp_turn_start';
        if (!(start && t === 'asset')) k(`6 own-turn rez: ${t}${start ? ' (turn start)' : ''}`);
      }
      if (act.type === 'ADVANCE_CARD') {
        const e = at(s, act.cardInstanceId);
        const c = e?.[1].root.find(x => x.instanceId === act.cardInstanceId) ?? e?.[1].ice.find(x => x.instanceId === act.cardInstanceId);
        const t = c ? typ(c) : '?';
        if (t === 'agenda' && e?.[0] !== sr?.id) k('7 advance: agenda outside the scoring remote');
        if (t !== 'agenda') k(`7 advance: ${t}`);
      }
      if (act.type === 'PURGE_VIRUS') k('purge');
    }
    // Leaks (butts in seats trace, 12-20): agendas a prompt installs into a remote with no ice; agendas advanced in a
    // remote that fails the lock read, and stolen later; steals past unrezzed ice the Corp could have paid to rez
    if (act.player === 'corp' && act.type === 'RESOLVE_PROMPT') {
      for (const v of Object.values(a.corp.servers)) {
        if (!v.isRemote || v.ice.length) continue;
        for (const c of v.root) if (typ(c) === 'agenda' && !Object.values(s.corp.servers).some(w => w.root.some(x => x.instanceId === c.instanceId))) leaks.promptBareAgenda = (leaks.promptBareAgenda ?? 0) + 1;
      }
    }
    // Fate of an agenda advanced in an unlocked remote (bare / iced): scored that turn, or the Runner's next turn
    if (act.player === 'corp' && act.type === 'ADVANCE_CARD') {
      const e = Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === act.cardInstanceId && typ(c) === 'agenda'));
      if (e && e.isRemote && !locked(s, e) && !fate.has(act.cardInstanceId + ':' + s.turnNumber)) fate.set(act.cardInstanceId + ':' + s.turnNumber, { id: act.cardInstanceId, server: e.id, bare: !e.ice.length, turn: s.turnNumber, state: 'corp' });
    }
    for (const f of fate.values()) {
      if (f.state === 'corp' && a.corp.scoreArea.some(c => c.instanceId === f.id)) f.state = 'scoredSameTurn';
      else if (f.state === 'corp' && s.activePlayer === 'corp' && a.activePlayer === 'runner') {
        f.state = 'runner';
        f.rc = a.runner.credits;
      } else if (f.state === 'runner') {
        if (act.type === 'INITIATE_RUN' && (act as { targetServerId?: string }).targetServerId === f.server) f.ran = true;
        if (a.runner.scoreArea.some(c => c.instanceId === f.id)) f.state = 'stolen';
        else if (s.activePlayer === 'runner' && a.activePlayer === 'corp') {
          f.state = f.ran ? 'ranFailed' : 'notRun';
          if (!f.ran && fateEx.length < 3) fateEx.push(`seed ${seed} T${f.turn} ${f.server}${f.bare ? ' bare' : ''} rc ${f.rc}`);
        }
      }
    }
    if (act.player === 'corp' && act.type === 'ADVANCE_CARD') {
      const e = Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === act.cardInstanceId && typ(c) === 'agenda'));
      if (e && e.isRemote && !locked(s, e)) {
        leaks.advanceUnheld = (leaks.advanceUnheld ?? 0) + 1;
        if (!e.ice.length) leaks.advanceBare = (leaks.advanceBare ?? 0) + 1;
        advancedUnheld.add(act.cardInstanceId);
      }
    }
    if (act.player === 'corp' && act.type === 'INSTALL_CARD' && s.corp.hq.some(c => c.instanceId === act.cardInstanceId && typ(c) === 'agenda')) {
      const sv = Object.values(a.corp.servers).find(v => v.root.some(c => c.instanceId === act.cardInstanceId));
      if (sv?.isRemote) agendaIn.set(act.cardInstanceId, { turn: s.turnNumber, lockedAt: locked(a, sv), ice: sv.ice.length });
    }
    if (a.runner.scoreArea.length > s.runner.scoreArea.length && s.activeRun?.server.startsWith('remote')) {
      const got = a.runner.scoreArea[a.runner.scoreArea.length - 1];
      const inf = agendaIn.get(got.instanceId);
      const sv = s.corp.servers[s.activeRun.server];
      remoteSteals.push(`${cardDef(got).title.slice(0, 14)} T${s.turnNumber}${inf ? ` in T${inf.turn} ${inf.lockedAt ? 'LOCKED' : 'open'} ${inf.ice}ice` : ' (prompt/other)'} now ${sv?.ice.length ?? 0}ice/${sv?.ice.filter(c => c.isRezzed).length ?? 0}r rc${s.runner.credits} cc${s.corp.credits}`);
    }
    if (a.runner.scoreArea.length > s.runner.scoreArea.length) {
      const got = a.runner.scoreArea[a.runner.scoreArea.length - 1];
      if (advancedUnheld.has(got.instanceId)) leaks.advanceUnheldStolen = (leaks.advanceUnheldStolen ?? 0) + 1;
      const sv = s.activeRun ? s.corp.servers[s.activeRun.server] : undefined;
      const unrezzed = sv ? sv.ice.filter(c => !c.isRezzed) : [];
      if (unrezzed.length) {
        leaks.stealPastUnrezzed = (leaks.stealPastUnrezzed ?? 0) + 1;
        const cheapest = Math.min(...unrezzed.map(c => cardDef(c).cost ?? 0));
        if (s.corp.credits >= cheapest) leaks.stealPastAffordable = (leaks.stealPastAffordable ?? 0) + 1;
        if (unrezzed.some(c => /bioroid/i.test(cardDef(c).keywords ?? ''))) leaks.stealPastUnrezzedBioroid = (leaks.stealPastUnrezzedBioroid ?? 0) + 1;
      }
    }
    if (s.activePlayer === 'corp' && a.activePlayer === 'runner') {
      const last = engineTurns[engineTurns.length - 1];
      if (last && last.t === s.turnNumber) last.scored = a.corp.score - last.score0;
      for (const v of Object.values(a.corp.servers)) for (const c of v.ice) if (cardDef(c).title === 'Scatter Field') scatter.push(`${v.isRemote ? 'remote' : v.id}:${v.ice.length}`);
    }
    // End of the Corp's turn: rez share, window used
    if (s.activePlayer === 'corp' && a.activePlayer === 'runner') {
      if (openWindowTurn === s.turnNumber && acted) windowsUsed++;
      if (!firstRemoteIce && Object.values(a.corp.servers).some(v => v.isRemote && v.ice.length > 0)) firstRemoteIce = s.turnNumber;
      if (s.turnNumber >= 4) {
        for (const v of Object.values(a.corp.servers)) {
          iceSeen += v.ice.length;
          iceRezzed += v.ice.filter(c => c.isRezzed).length;
        }
      }
    }
    if (a.runner.scoreArea.length > s.runner.scoreArea.length) {
      const where = s.activeRun?.server ?? '?';
      const k = where.startsWith('remote') ? 'remote' : where;
      stolen[k] = (stolen[k] ?? 0) + (cardDef(a.runner.scoreArea[a.runner.scoreArea.length - 1]).agenda_points ?? 0);
    }
    if (process.env.TRACE === '2' && act.player === 'corp') {
      const id = (act as { cardInstanceId?: string }).cardInstanceId;
      const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
      const to = (act as { targetServerId?: string; asNewRemote?: boolean }).asNewRemote ? 'new' : ((act as { targetServerId?: string }).targetServerId ?? '');
      const sr = s.corp.hq.some(x => typ(x) === 'agenda') ? scoringRemoteNow(s) : undefined;
      const lk = sr ? ` [remote ${Object.entries(s.corp.servers).find(([, v]) => v === sr)?.[0]} breakIn ${serverBreakIn(s, sr.id)} lockRezCost ${lockRezCost(s, sr.id)}]` : '';
      console.error(`     T${s.turnNumber} ${act.type} ${c ? cardDef(c).title : ''} ${to} (cr ${s.corp.credits}, clicks ${s.corp.clicks})${lk}`);
    }
    if (TRACE && a.runner.scoreArea.length > s.runner.scoreArea.length) {
      const got = a.runner.scoreArea[a.runner.scoreArea.length - 1];
      console.error(`   STEAL T${s.turnNumber} ${cardDef(got).title} from ${s.activeRun?.server ?? '?'} (runner cr ${s.runner.credits})`);
    }
    if (TRACE && s.activePlayer === 'corp' && a.activePlayer === 'runner') {
      const sv = Object.entries(a.corp.servers).map(([id, v]) => `${id}:${v.ice.length}i${v.ice.filter(c => c.isRezzed).length}r/${v.root.map(c => cardDef(c).title + (typ(c) === 'agenda' ? '*' : '')).join('+')}`).join(' ');
      console.error(` T${s.turnNumber} cr${a.corp.credits} rc${a.runner.credits} pts${a.corp.score}-${pts(a.runner.scoreArea)} HQ[${a.corp.hq.map(c => cardDef(c).title + (typ(c) === 'agenda' ? '*' : '')).join(', ')}] | ${sv}`);
    }
  }
  const s = gr.state;
  console.log(
    JSON.stringify({
      seed,
      corp: corpName,
      runner: runnerName,
      arm: ARM,
      winner: s.winner ?? null,
      why: s.winReason ?? null,
      turns: s.turnNumber,
      corpPts: pts(s.corp.scoreArea),
      runnerPts: pts(s.runner.scoreArea),
      corpTurns,
      windows,
      windowsUsed,
      hqAgendaTurns,
      hqAgendaSum,
      installIce,
      installGap,
      firstRemoteIce,
      iceSeen,
      iceRezzed,
      brokeTurns,
      stolen,
      iceSpend,
      steps,
      runnerBasics,
      watched,
      disc,
      secs: (Date.now() - t0) / 1000,
      corpSecs: clock.ms / 1000,
      corpCalls: clock.calls,
      ...(card ? { scorecard: card.result(s) } : {}),
      cards,
      kinds,
      agendaLine,
      leaks,
      fate: [...fate.values()].map(f => `${f.bare ? 'bare' : 'iced'}:${f.state}${f.state === 'notRun' ? ':' + f.rc : ''}`),
      fateEx,
      remoteSteals,
      engineTurns,
      scatter,
      lastTurns,
    })
  );
}
