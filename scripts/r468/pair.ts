/**
 * The trash price's pair, whole games on the Standard pool: the same script on beta and on the branch. One JSON line a game:
 * result, how it ended, a digest of its moves (equal in both arms: no pick changed), what the Runner did at each affordable
 * trash by where the card was, its credits after a trash, the tags it took, Manegarm Skunkworks' tolls it paid, the Corp's
 * actions by kind, points stolen by server, root cards the Runner trashed (how many facedown), each side's turns, the Corp's
 * credits as its turns 1 to 10 begin, and its thinking time. Measurement only.
 *   SHARD=0/256 ARGS="arm=base|leak|assets|both seeds=15000000 per=10" bun scripts/r468/pair.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GameState, activePrompt, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const arm = arg('arm', 'base');
const seeds = Number(arg('seeds', '15000000')), per = Number(arg('per', '10')), n = Number(arg('n', '100000'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const has = (file: string, text: string) => readFileSync(file, 'utf8').includes(text);
const built = has('src/ai/effectValues.ts', "type_code !== 'asset' ? P(K.payoutCorpBare) : left") ? 'assets' : has('src/ai/cardValues.ts', 'at?.left') ? 'both' : has('src/ai/cardProfiles.ts', 'runnerFrame() ? undefined') ? 'leak' : 'base';
if (built !== arm) throw new Error(`arm=${arm} on the wrong commit`);
/** The first `per` deals of every pairing of the Standard deal list, on new seeds. */
const seen = new Map<string, number>();
const deals = (JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][])
  .filter(([, corp, runner]) => {
    const k = corp + '|' + runner;
    seen.set(k, (seen.get(k) ?? 0) + 1);
    return seen.get(k)! <= per;
  })
  .map(([, corp, runner], i) => [seeds + i, corp, runner] as const);
const deck = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d as never;
};
const MANEGARM = '30042';
/** Where an accessed card is: an installed asset, upgrade or other card, or a card in HQ or R&D. */
const where = (s: GameState, id: string): string => {
  if (s.corp.hq.some(c => c.instanceId === id)) return 'hq';
  if (s.corp.rd.some(c => c.instanceId === id)) return 'rd';
  const c = findCardAnywhere(s, id);
  return c ? cardDef(c).type_code : 'none';
};
/** The zone of a Corp card: hq, rd, archives or remote (a root), undefined anywhere else. */
const zoneOf = (s: GameState, id: string): string | undefined => {
  const holds = (cards: readonly { instanceId: string }[]) => cards.some(c => c.instanceId === id);
  if (holds(s.corp.hq)) return 'hq';
  if (holds(s.corp.rd)) return 'rd';
  if (holds([...s.corp.archives.faceUp, ...s.corp.archives.faceDown])) return 'archives';
  const server = Object.values(s.corp.servers).find(v => holds(v.root));
  return server && (server.isRemote ? 'remote' : `${server.id} root`);
};
const rootCards = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root);
for (const [seed, corp, runner] of deals.slice(0, n).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } as const };
  const ai = createAgent('runner', 'normal');
  let ms = 0;
  const choose = ai.chooseAction.bind(ai);
  ai.chooseAction = (s: GameState) => {
    const t = performance.now();
    const a = choose(s);
    ms += performance.now() - t;
    return a;
  };
  const game = new GameRunner(start as GameState, { corp: createAgent('corp', 'normal'), runner: ai });
  const digest = createHash('sha1');
  /** Per place: affordable trashes asked, trashed, the credits left after those trashes. */
  const trash: Record<string, [number, number, number]> = {};
  /** The Corp's actions by type (score and rez among them), and the agendas it scored by their count. */
  const corpDid: Record<string, number> = {};
  /** Points stolen by the zone the agenda was in. */
  const stolen: Record<string, number> = {};
  const rootTrashed = { all: 0, facedown: 0 };
  const turnsOf = { corp: 0, runner: 0 };
  const corpCredits: number[] = [];
  const turnBegins = (s: GameState) => {
    turnsOf[s.activePlayer]++;
    if (s.activePlayer === 'corp' && corpCredits.length < 10) corpCredits.push(s.corp.credits);
  };
  turnBegins(game.state);
  let tags = 0, tollsMet = 0, tollsPaid = 0, steps = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    const prompt = activePrompt(before);
    if (!game.step()) break;
    const did = game.last;
    digest.update(JSON.stringify(did));
    const now = game.state;
    if (now.activePlayer !== before.activePlayer) turnBegins(now);
    for (const c of now.runner.scoreArea) {
      if (before.runner.scoreArea.some(x => x.instanceId === c.instanceId)) continue;
      const zone = zoneOf(before, c.instanceId);
      if (zone) stolen[zone] = (stolen[zone] ?? 0) + (cardDef(c).agenda_points ?? 0);
    }
    if (did?.player === 'runner') {
      for (const c of rootCards(before)) {
        if (zoneOf(now, c.instanceId) !== 'archives') continue;
        rootTrashed.all++;
        if (!c.isRezzed) rootTrashed.facedown++;
      }
    }
    tags += Math.max(0, game.state.runner.tags - before.runner.tags);
    if (did?.player === 'corp') corpDid[did.type] = (corpDid[did.type] ?? 0) + 1;
    if (prompt?.side === 'runner' && 'source' in prompt && prompt.source && findCardAnywhere(before, prompt.source.instanceId)?.cardCode === MANEGARM && did?.type === 'RESOLVE_PROMPT' && did.choice.kind === 'effect_choice') {
      tollsMet++;
      if (did.choice.optionId !== 'end') tollsPaid++;
    }
    if (prompt?.kind !== 'access_trash' || prompt.trashCost === null || did?.type !== 'RESOLVE_PROMPT' || did.choice.kind !== 'access_trash') continue;
    const row = (trash[where(before, prompt.cardInstanceId)] ??= [0, 0, 0]);
    row[0]++;
    if (!did.choice.trash) continue;
    row[1]++;
    row[2] += game.state.runner.credits;
  }
  const s = game.state;
  console.log(JSON.stringify({ seed, corp, runner, arm, winner: s.winner ?? null, why: s.winReason ?? null, corpPts: s.corp.score, runnerPts: s.runner.score, turns: s.turnNumber, steps, moves: digest.digest('hex').slice(0, 12), trash, tags, tollsMet, tollsPaid, corpDid, corpAgendas: s.corp.scoreArea.length, stolen, rootTrashed, turnsOf, corpCredits, runnerMs: Math.round(ms) }));
}
