/**
 * R-399 Standard-pool pair (count-only, never merges): today's Normal Corp v today's Normal Runner on the Standard pool
 * deal list (scripts/r399/std-deals.json = scripts/simple-corp/std-deals.json on ai-corp-simple-std: 2,700 deals, 15 v 15
 * std decks). One JSON line a game: winner, scores, turns, per-side agent ms, value loops. Base and arm run this same
 * script on their own trees. S7(b) count variant: per game also the Runner's runs and the open-target turns (a Runner turn
 * that starts with an advanced facedown agenda in a remote whose ice is all rezzed and costs no more than the Runner's
 * credits) and how many of them the Runner ran that server. R-406/R-407 count (same games): access.jsonl, one line per
 * access_trash prompt on an asset the Runner can afford (class by text: income, counter, ability), and turnends.jsonl, one
 * line per Runner turn end (tags, credits, whether the Corp deck holds a non-ice tag punisher) with the Corp's next turn:
 * punisher cards played, resources trashed, points scored, Corp win.
 *   ai-script script=r399/std-pair split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { iceCost } from '../../src/ai/runs';
import { ALL_CARDS, GameState, cardDef, findCardAnywhere, getCardDefinition } from '../../src/core';
import { valueLoops } from '../../src/ai/valueModel';
import { aiCacheClears } from '../cache-clears';

const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
/** Remotes holding an advanced facedown agenda behind ice that is all rezzed and costs no more than the Runner's credits. */
function openTargets(st: GameState): string[] {
  return Object.values(st.corp.servers)
    .filter(sv => sv.isRemote && sv.root.some(c => c.advancementCounters > 0 && !c.isRezzed && cardDef(c).type_code === 'agenda'))
    .filter(sv => !sv.ice.some(i => !i.isRezzed) && sv.ice.reduce((m, i) => m + iceCost(st, i), 0) <= st.runner.credits)
    .map(sv => sv.id);
}
/** An asset's class by its text: income (gains or takes credits), counter (places counters other than credits), ability. */
function assetClass(text: string): 'income' | 'counter' | 'ability' {
  if (/gain \d+ ?\[credit\]|take (all|\d+) ?\[credit\]|place \d+ ?\[credit\]|gain \[credit\]/i.test(text)) return 'income';
  if (/place .*(advancement|power|agenda|virus) counter/i.test(text)) return 'counter';
  return 'ability';
}
/** A non-ice card that pays off on a tagged Runner. */
const PUNISH = /is tagged|or more tags|for each tag|meat damage|has \d+ (or more )?tags?|at least \d+ tags?|trash (1|a) resource/i;
const punishers = (corpName: string) => {
  const codes = new Set<string>();
  for (const [title] of Object.entries(deckNamed(corpName).cards as Record<string, number>)) {
    const code = codeByTitle.get(title);
    if (!code) continue;
    const d = getCardDefinition(code);
    if (d.type_code !== 'ice' && PUNISH.test(d.text ?? '')) codes.add(code);
  }
  return codes;
};
let titles: Map<string, string> | null = null;
const codeByTitle = { get: (t: string) => (titles ??= new Map(ALL_CARDS.map(c => [c.title, c.code] as [string, string]))).get(t) };
const deals = JSON.parse(readFileSync(new URL('./std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
type Agent = ReturnType<typeof createAgent>;
/** Every choose* call of `agent` timed (outermost only). */
function timed(agent: Agent): { agent: Agent; clock: { ms: number } } {
  const clock = { ms: 0, depth: 0 };
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(agent))) {
    const f = (agent as unknown as Record<string, unknown>)[key];
    if (key === 'constructor' || typeof f !== 'function' || !/^choose/.test(key)) continue;
    (agent as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
      if (clock.depth > 0) return (f as (...x: unknown[]) => unknown).apply(agent, a);
      const t = performance.now();
      clock.depth++;
      try {
        return (f as (...x: unknown[]) => unknown).apply(agent, a);
      } finally {
        clock.depth--;
        clock.ms += performance.now() - t;
      }
    };
  }
  return { agent, clock };
}
function game(seed: number, corpName: string, runnerName: string, out: string) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corp = timed(createAgent('corp', 'normal'));
  const runner = timed(createAgent('runner', 'normal'));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: corp.agent, runner: runner.agent });
  const loops0 = [...valueLoops.values()].reduce((n, v) => n + v, 0);
  const t0 = Date.now();
  let n = 0;
  let runs = 0, open = 0, openRun = 0, side = gr.state.activePlayer, targets: string[] = [], ran = new Set<string>(), inRun = false;
  const pun = punishers(corpName);
  const accessOut = join(process.env.OUT_DIR ?? '.', 'access.jsonl'), endOut = join(process.env.OUT_DIR ?? '.', 'turnends.jsonl');
  type End = { seed: number; corp: string; turn: number; tags: number; credits: number; punDeck: boolean; cs: number; res: number; punPlayed: number; trashRes: number };
  let end: End | null = null;
  const finish = () => {
    if (!end) return;
    const st = gr.state;
    appendFileSync(endOut, JSON.stringify({ ...end, scored: st.corp.score - end.cs, resLost: Math.max(0, end.res - st.runner.rig.resources.length), corpWin: st.winner === 'corp', tagsAfter: st.runner.tags }) + '\n');
    end = null;
  };
  const close = () => { if (targets.length) { open++; if (targets.some(t => ran.has(t))) openRun++; } targets = []; ran = new Set(); };
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const st = gr.state;
    if (st.activePlayer !== side) {
      if (side === 'runner') {
        close();
        end = { seed, corp: corpName, turn: st.turnNumber, tags: st.runner.tags, credits: st.runner.credits, punDeck: pun.size > 0, cs: st.corp.score, res: st.runner.rig.resources.length, punPlayed: 0, trashRes: 0 };
      } else finish();
      side = st.activePlayer;
      if (side === 'runner') targets = openTargets(st);
    }
    const run = st.activeRun as { server?: string } | undefined | null;
    if (run?.server) { ran.add(run.server); if (!inRun) runs++; inRun = true; } else inRun = false;
    const p = st.pendingPrompts?.[0];
    const acc = p && p.kind === 'access_trash' && p.side === 'runner' && p.trashCost !== null ? findCardAnywhere(st, p.cardInstanceId) : undefined;
    const accDef = acc ? cardDef(acc) : undefined;
    const accRow = acc && accDef?.type_code === 'asset' && p?.kind === 'access_trash'
      ? { seed, corp: corpName, runner: runnerName, turn: st.turnNumber, code: acc.cardCode, title: accDef.title, cls: assetClass(accDef.text ?? ''), credits: st.runner.credits, trashCost: p.trashCost, zone: Object.values(st.corp.servers).find(sv => sv.root.some(c => c.instanceId === acc.instanceId))?.id ?? 'hidden', promptId: p.id }
      : null;
    const hand = side === 'corp' && end ? new Map(st.corp.hq.map(c => [c.instanceId, c.cardCode])) : null;
    if (!gr.step()) break;
    const last = gr.last as { type: string; player?: string; promptId?: string; choice?: { kind: string; trash?: boolean }; cardInstanceId?: string } | null;
    if (accRow) {
      const trashed = last?.type === 'RESOLVE_PROMPT' && last.promptId === accRow.promptId && last.choice?.kind === 'access_trash' ? !!last.choice.trash : null;
      appendFileSync(accessOut, JSON.stringify({ ...accRow, trash: trashed }) + '\n');
    }
    if (end && hand && last?.player === 'corp') {
      if (last.type === 'PLAY_OPERATION_OR_EVENT' && pun.has(hand.get(last.cardInstanceId ?? '') ?? '')) end.punPlayed++;
      if (last.type === 'TRASH_RESOURCE') end.trashRes++;
    }
  }
  if (side === 'runner') close();
  finish();
  const s = gr.state;
  const loops = [...valueLoops.values()].reduce((m, v) => m + v, 0) - loops0;
  appendFileSync(out, JSON.stringify({ seed, corp: corpName, runner: runnerName, winner: s.winner ?? null, cs: s.corp.score, rs: s.runner.score, turns: s.turnNumber, corpMs: Math.round(corp.clock.ms), runnerMs: Math.round(runner.clock.ms), loops, runs, open, openRun }) + '\n');
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const from = Number(process.env.FROM ?? 0), n = Number(process.env.N ?? deals.length);
deals.slice(from, from + n).forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const clear of Object.values(aiCacheClears)) clear();
  game(d[0], d[1], d[2], outFile);
});
