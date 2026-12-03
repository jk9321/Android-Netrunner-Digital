/**
 * R-D 2e bar 2 (brief netrunner-ai/runner-rework/briefs/rd-2e-stoppers.md rev 1, section 8 and "Bars, as changed"; the R-D
 * coordinator's ask 2026-12-03 11:17Z): the named reads, from games each tree plays itself. Measurement only.
 *
 * Each tree's src comes from git (TREES=<full sha>,<full sha>, base first). Every deal is played on each tree, Normal v
 * Normal, as scripts/corp-losses.ts deals it (the batch's own seeds: the deck lists' pairing order, games 0..GAMES-1, seed
 * 1000 + (pairing - 1) * 10 + game + 1; POOL=nrdb adds the NetrunnerDB decks with ids vp-/lib-, as the NRDB batch). The
 * reads come from the engine's boards and actions only. Which Corp cards are stoppers, and whether one is usable, is read
 * from this checkout's facts (CARDS[].stopper with an endRun effect, walk/stoppers.ts serverStoppers), so both trees'
 * games are read by one rule.
 *
 * Per game (one JSON line, kind 'game'), summed by stopper-scan-sum.mjs:
 *  (a)  `stopEnds`: runs a stopper ended (a Corp USE_ABILITY on, or prompt answer from, a stopper card during the run, then
 *       the run ended unsuccessful and not jacked out), by card, with the clicks and credits the Runner spent in the run
 *       after it began (b).
 *  (c)  `scoredUnrun`: agendas the Corp scored from a server a usable stopper covered at the start of the Runner's turn
 *       before, which the Runner did not run that turn (the walk's own reach is not read here); `runs` on LEO decks.
 *  (c') HQ and R&D runs, breaches and accesses (the log's 'access' lines during the run).
 *  (d)  `steals`: agendas stolen on a run that met a usable stopper at its approach (6.9.4e; serverStoppers on the board
 *       the run first stands at approach_server), the stoppers by card; B-1001 kept apart in the sum.
 *  (e)  `stopperTurns`, `idleStopperTurns`: Runner turns that began with a usable stopper on some server, and of those the
 *       turns with no run.
 *  (f)  `bait`: a stopper-ended run, then a run on that server the same turn (reached or not); `failedThenSame`: a failed
 *       run, then a run on that server the same turn, by the first run's end (etr: ended by the Corp otherwise, stopper,
 *       jackOut).
 *  alarm `remoteNothing`: each run the batch's 'known remote run for nothing' alarm counts (scripts/alarms.ts: a successful
 *       run on a remote whose root was empty or fully known, no points, no Corp card gone, no credits gained), with what it
 *       was: the run card, the stoppers usable at its approach, and how earlier runs on that server this turn ended.
 *  2d   `alarm`: Alarm Clock (34078) installed in the game: HQ runs begun from its turn-start prompt and the agendas stolen on
 *       them; context: the Corp's ice installed on HQ and agendas it scored the turn they were installed.
 *
 *   TREES=<base sha>,<tip sha> POOL=batch GAMES=3 SHARD=0/64 npx vite-node scripts/runner-rework/rd2e/stopper-scan.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getCardDefinition, type CardInstance, type GameAction, type GameState } from '../../../src/core';
import { CARDS } from '../../../src/ai/cards';
import { serverStoppers } from '../../../src/ai/walk/stoppers';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { readArgs } from '../../untangle/trees';

readArgs();
const TREES = (process.env.TREES ?? '').split(',').filter(Boolean);
if (!TREES.length || TREES.some(t => !/^[0-9a-f]{40}$/.test(t))) throw new Error('TREES=<full sha>,<full sha> is required');
const POOL = process.env.POOL ?? 'batch';
const GAMES = Number(process.env.GAMES ?? 3);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rd2e-scan', String(shard));
const started = Date.now();
const elapsed = () => (Date.now() - started) / 60000;
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const LEO = '35035';
const ALARM = '34078';

/** corp-losses.ts's deals: every Corp deck against every Runner deck in list order, GAMES games each. */
function deals() {
  const decks = [...ALL_DECKS, ...(POOL === 'nrdb' ? NRDB_TEST_DECKS : [])];
  const prefixes = POOL === 'nrdb' ? ['vp-', 'lib-'] : [];
  const inPool = (id: string) => !prefixes.length || prefixes.some(p => id.startsWith(p));
  const corp = decks.filter(d => d.side === 'corp' && inPool(d.id));
  const runner = decks.filter(d => d.side === 'runner' && inPool(d.id));
  const list: { seed: number; c: (typeof decks)[number]; r: (typeof decks)[number] }[] = [];
  let pairing = 0;
  for (const c of corp)
    for (const r of runner) {
      pairing++;
      for (let g = 0; g < GAMES; g++) list.push({ seed: 1000 + (pairing - 1) * Math.max(10, GAMES) + g + 1, c, r });
    }
  return list.filter((d, k) => k % shards === shard && (!ONLY.length || ONLY.includes(d.seed)));
}

function fetchTree(sha: string, dir: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  mkdirSync(dir, { recursive: true });
  execSync(`git archive ${sha} src | tar -x -C ${dir}`);
}

const title = (c: CardInstance) => getCardDefinition(c.cardCode)?.title ?? c.cardCode;
const endStopper = (code: string) => CARDS[code]?.stopper?.effect.kind === 'endRun';
const servers = (s: GameState) => Object.keys(s.corp.servers);
/** The usable stoppers (endRun) on `server` as the Runner sees them, by title. */
const usable = (s: GameState, server: string, thisRun: boolean): string[] => {
  try {
    const all = [s.corp.identity, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])];
    return serverStoppers(s, server, thisRun, c => CARDS[c.cardCode]?.stopper, () => 0, () => 0).map(st => {
      const c = all.find(x => x.instanceId === st.id);
      return c ? title(c) : st.id;
    });
  } catch {
    return [];
  }
};
/** Where each Corp agenda is: its server, or hq / rd / archives. */
function agendaHomes(s: GameState): Map<string, string> {
  const m = new Map<string, string>();
  const isAgenda = (c: CardInstance) => getCardDefinition(c.cardCode)?.type_code === 'agenda';
  for (const [id, v] of Object.entries(s.corp.servers)) for (const c of v.root) if (isAgenda(c)) m.set(c.instanceId, id);
  for (const c of s.corp.hq) if (isAgenda(c)) m.set(c.instanceId, 'hq');
  for (const c of s.corp.rd) if (isAgenda(c)) m.set(c.instanceId, 'rd');
  for (const c of [...s.corp.archives.faceUp, ...s.corp.archives.faceDown]) if (isAgenda(c)) m.set(c.instanceId, 'archives');
  return m;
}
const gone = (s: GameState) => s.corp.archives.faceUp.length + s.corp.archives.faceDown.length;
const findCorp = (s: GameState, id: string): CardInstance | undefined =>
  [s.corp.identity, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]), ...s.corp.hq].find(c => c.instanceId === id);

type Run = {
  server: string;
  turn: number;
  clicks0: number;
  credits0: number;
  alarm: boolean;
  homes: Map<string, string>;
  score0: Set<string>;
  access: number;
  atApproach: string[] | null;
  stopper: string | null;
  jackOut: boolean;
  /** scripts/alarms.ts 'known remote run for nothing', as it begins: a remote whose root the Runner fully knew or empty */
  known: { root: 'empty root' | 'known root'; score: number; gone: number; credits: number; titles: string[] } | null;
  card: string | null;
};
type Ended = { server: string; turn: number; end: 'success' | 'stopper' | 'jackOut' | 'etr'; stopper: string | null; alarm: boolean };

async function main() {
  const mine = deals();
  out({ kind: 'start', shard, shards, pool: POOL, trees: TREES, deals: mine.length });
  rmSync(root, { recursive: true, force: true });
  const trees: { sha: string; t: any }[] = [];
  for (const [k, sha] of TREES.entries()) {
    const dir = join(root, `t${k}`);
    fetchTree(sha, dir);
    trees.push({ sha, t: await loadTree(`t${k}`, dir) });
  }
  for (const d of mine) {
    for (const { sha, t } of trees) {
      if (elapsed() > MAX_MIN) {
        out({ kind: 'cut', tree: sha, pool: POOL, seed: d.seed });
        continue;
      }
      try {
        t.clear();
        const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
        const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
        const leo = (g.state as GameState).corp.identity.cardCode === LEO;
        const rec = {
          runs: 0,
          hqRdRuns: 0,
          hqRdBreaches: 0,
          hqRdAccesses: 0,
          stopEnds: [] as { card: string; clicks: number; credits: number }[],
          scoredUnrun: 0,
          steals: [] as { server: string; stoppers: string[] }[],
          stopperTurns: 0,
          idleStopperTurns: 0,
          bait: { reached: 0, notReached: 0 },
          failedThenSame: { etr: 0, stopper: 0, jackOut: 0 },
          alarm: { installed: false, runs: 0, steals: 0 },
          hqIceInstalls: 0,
          scoredSameTurn: 0,
          remoteNothing: [] as Record<string, unknown>[],
          reruns: [] as Record<string, unknown>[],
          idle: [] as Record<string, unknown>[],
        };
        let run: Run | null = null;
        let alarmNext = false;
        // The Runner's actions this turn, by type (the idle stopper turns' detail)
        let acts: Record<string, number> = {};
        let turnEnded: Ended[] = [];
        let runnerTurn = -1;
        // The last Runner turn: the servers a usable stopper covered as it began, and the servers it ran
        let covered = new Set<string>();
        let ran = new Set<string>();
        let lastCovered = new Set<string>();
        let lastRan = new Set<string>();
        const installedTurn = new Map<string, number>();
        let step = 0;
        for (; step < MAX_STEPS && !g.state.winner; step++) {
          const prev: GameState = g.state;
          // A Runner turn begins: who covers what
          if (prev.activePlayer === 'runner' && prev.turnNumber !== runnerTurn) {
            if (runnerTurn >= 0) {
              lastCovered = covered;
              lastRan = ran;
            }
            runnerTurn = prev.turnNumber;
            covered = new Set(servers(prev).filter(id => usable(prev, id, false).length));
            ran = new Set();
            turnEnded = [];
            acts = {};
            alarmNext = false;
            if (covered.size) rec.stopperTurns++;
          }
          if (!g.step()) break;
          const s: GameState = g.state;
          const a = g.last as (GameAction & Record<string, any>) | undefined;
          if (!rec.alarm.installed && s.runner.rig.hardware.some(c => c.cardCode === ALARM)) rec.alarm.installed = true;
          // Alarm Clock's "run HQ?" answered yes: the next run is its
          if (a?.player === 'runner' && s.activePlayer === 'runner' && !prev.activeRun && a.type !== 'RESOLVE_PROMPT' && a.type !== 'PASS') acts[a.type] = (acts[a.type] ?? 0) + 1;
          // (the turn-start prompt only: its bypass prompt comes during a run)
          if (a?.type === 'RESOLVE_PROMPT' && a.player === 'runner' && !prev.activeRun) {
            const p = t.core.activePrompt(prev);
            if (p && 'source' in p && p.source.cardCode === ALARM && /yes|run/i.test(JSON.stringify(a.choice))) alarmNext = true;
          }
          // The Corp's HQ ice; an agenda's install turn
          if (a?.type === 'INSTALL_CARD' && a.player === 'corp') {
            const c = findCorp(s, a.cardInstanceId);
            if (c && getCardDefinition(c.cardCode)?.type_code === 'ice' && s.corp.servers.hq?.ice.includes(c)) rec.hqIceInstalls++;
            if (c && getCardDefinition(c.cardCode)?.type_code === 'agenda') installedTurn.set(c.instanceId, s.turnNumber);
          }
          // The Corp scores: from a covered server the Runner left alone (c); the turn it was installed (2d context)
          if (s.corp.scoreArea.length > prev.corp.scoreArea.length) {
            const homes = agendaHomes(prev);
            for (const c of s.corp.scoreArea.filter(x => !prev.corp.scoreArea.some(y => y.instanceId === x.instanceId))) {
              const home = homes.get(c.instanceId);
              if (home && lastCovered.has(home) && !lastRan.has(home)) rec.scoredUnrun++;
              if (installedTurn.get(c.instanceId) === s.turnNumber) rec.scoredSameTurn++;
            }
          }
          // A run begins
          if (!prev.activeRun && s.activeRun) {
            const rootOf = prev.corp.servers[s.activeRun.server]?.root ?? [];
            const isRemote = !!prev.corp.servers[s.activeRun.server]?.isRemote;
            const known = rootOf.every(c => c.isRezzed || c.faceUp || c.runnerKnows);
            run = {
              known: isRemote && (rootOf.length === 0 || known)
                ? { root: rootOf.length === 0 ? 'empty root' : 'known root', score: prev.runner.score, gone: gone(prev), credits: prev.runner.credits, titles: rootOf.map(title) }
                : null,
              card: s.activeRun.eventCode ? (getCardDefinition(s.activeRun.eventCode)?.title ?? s.activeRun.eventCode) : null,
              server: s.activeRun.server,
              turn: s.turnNumber,
              clicks0: s.runner.clicks,
              credits0: s.runner.credits,
              alarm: alarmNext,
              homes: agendaHomes(s),
              score0: new Set(s.runner.scoreArea.map(c => c.instanceId)),
              access: 0,
              atApproach: null,
              stopper: null,
              jackOut: false,
            };
            alarmNext = false;
            rec.runs++;
            ran.add(run.server);
          }
          if (run && prev.activeRun) {
            if (a?.type === 'JACK_OUT') run.jackOut = true;
            if (a?.player === 'corp' && a.type === 'USE_ABILITY') {
              const c = findCorp(prev, a.cardInstanceId);
              if (c && endStopper(c.cardCode)) run.stopper = title(c);
            }
            if (a?.player === 'corp' && a.type === 'RESOLVE_PROMPT') {
              const p = t.core.activePrompt(prev);
              if (p && 'source' in p && endStopper(p.source.cardCode)) run.stopper = getCardDefinition(p.source.cardCode)?.title ?? p.source.cardCode;
            }
          }
          // Accesses: the log's 'access' lines this step (a run's last accesses and its end come in one step)
          if (run && prev.activeRun) run.access += s.log.slice(prev.log.length).filter(e => e.event === 'access').length;
          if (run && s.activeRun) {
            if (run.atApproach === null && s.activeRun.phase === 'approach_server' && !s.activeRun.serverApproached) run.atApproach = usable(s, s.activeRun.server, true);
          }
          // A run ends
          if (run && prev.activeRun && !s.activeRun) {
            const last = s.runsThisTurn[s.runsThisTurn.length - 1];
            const success = !!last?.successful;
            const end: Ended['end'] = success ? 'success' : run.jackOut ? 'jackOut' : run.stopper ? 'stopper' : 'etr';
            const server = last?.server ?? run.server;
            if (server === 'hq' || server === 'rd') {
              rec.hqRdRuns++;
              if (success) rec.hqRdBreaches++;
              rec.hqRdAccesses += run.access;
            }
            if (end === 'stopper') rec.stopEnds.push({ card: run.stopper!, clicks: Math.max(0, run.clicks0 - s.runner.clicks), credits: Math.max(0, run.credits0 - s.runner.credits) });
            const stolen = s.runner.scoreArea.filter(c => !run!.score0.has(c.instanceId) && run!.homes.has(c.instanceId));
            for (const c of stolen) if (run.atApproach?.length) rec.steals.push({ server: run.homes.get(c.instanceId)!, stoppers: run.atApproach });
            if (run.alarm && run.server === 'hq') {
              rec.alarm.runs++;
              rec.alarm.steals += stolen.length;
            }
            // (f) and the S2 read: an earlier run on this server this turn
            const before = turnEnded.filter(e => e.server === run!.server && e.turn === run!.turn);
            // The batch alarm 'known remote run for nothing' (scripts/alarms.ts), with what the run was
            if (run.known && last?.server === run.server && success) {
              const k = run.known;
              const gained = s.runner.score > k.score || gone(s) > k.gone || s.runner.credits > k.credits;
              if (!gained)
                rec.remoteNothing.push({
                  turn: run.turn,
                  server: run.server,
                  root: k.root,
                  titles: k.titles,
                  card: run.card,
                  stoppersAtApproach: run.atApproach ?? [],
                  after: before.map(e => e.end),
                  spent: { clicks: Math.max(0, run.clicks0 - s.runner.clicks), credits: Math.max(0, k.credits - s.runner.credits) },
                });
            }
            const firstFailed = before.find(e => e.end !== 'success');
            if (firstFailed) {
              rec.failedThenSame[firstFailed.end as 'etr' | 'stopper' | 'jackOut']++;
              rec.reruns.push({ turn: run.turn, server: run.server, first: firstFailed.end, stopper: firstFailed.stopper, reached: success, card: run.card });
            }
            if (before.some(e => e.end === 'stopper')) rec.bait[success ? 'reached' : 'notReached']++;
            turnEnded.push({ server: run.server, turn: run.turn, end, stopper: run.stopper, alarm: run.alarm });
            run = null;
          }
          // (e): the Runner's turn ends with no run while a stopper stood
          if (prev.activePlayer === 'runner' && s.activePlayer !== 'runner' && covered.size && !ran.size) {
            rec.idleStopperTurns++;
            rec.idle.push({ turn: prev.turnNumber, covered: Object.fromEntries([...covered].map(id => [id, usable(prev, id, false)])), acts });
          }
        }
        const s: GameState = g.state;
        out({ kind: 'game', tree: sha, pool: POOL, seed: d.seed, corp: d.c.name, runner: d.r.name, leo, winner: s.winner ?? null, turns: s.turnNumber, steps: step, ...rec });
      } catch (e) {
        out({ kind: 'error', tree: sha, pool: POOL, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
      }
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
