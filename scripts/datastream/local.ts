/**
 * Our AI against itself in Datastream's own rules engine, on this machine (table.py): both sides play through the bridge,
 * each on the pages the site would show it. Counts the safe answers and why each was needed, and lists what the two
 * engines see differently.
 * GUESS=1 keeps both decklists hidden, so each side plays on its guess (standIn.ts).
 *   DATASTREAM_CLI=<unpacked wheel> CORP=std-... RUNNER=std-... SEED=1 [OUT=x.json] npx vite-node scripts/datastream/local.ts
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { getLegalActions, type GameAction, type SideCode } from '../../src/core';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { STARTER_DECKS } from '../../src/data/decks';
import { Bridge, titleOf } from '../../src/datastream/bridge';
import { CannotTranslate } from '../../src/datastream/board';
import { optionFor } from '../../src/datastream/moves';
import type { DsDecks, DsPage } from '../../src/datastream/page';
import { standIn, type StandIn } from '../../src/datastream/standIn';
import { dsDeck } from '../../src/datastream/cards';

const { CORP, RUNNER, SEED = '1', OUT, SAVE } = process.env;
const maxMs = Number(process.env.MS ?? 400_000);
/** `more`: copies by title, as JSON, for a deck that has to bring up a card the pool lacks. */
const deck = (id: string, more = '{}') => {
  const list = [...STANDARD_POOL_DECKS, ...STARTER_DECKS].find(d => d.id === id)!;
  return { ...list, cards: { ...list.cards, ...(JSON.parse(more) as Record<string, number>) } };
};
const decks = { corp: deck(CORP!, process.env.CORP_MORE), runner: deck(RUNNER!, process.env.RUNNER_MORE) };
const lists: Record<SideCode, DsDecks> = {
  corp: { own: dsDeck(decks.corp), opponent: dsDeck(decks.runner) },
  runner: { own: dsDeck(decks.runner), opponent: dsDeck(decks.corp) },
};
const bridges: Record<SideCode, Bridge> = { corp: new Bridge('corp', lists.corp), runner: new Bridge('runner', lists.runner) };
const guesses: Record<SideCode, StandIn | null> = { corp: null, runner: null };

const table = spawn('python3', [new URL('./table.py', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: table.stdout })[Symbol.asyncIterator]();
type Page = Omit<DsPage, 'game_id'> & { player: SideCode; over: boolean };
async function send(ask: object): Promise<Page> {
  table.stdin.write(`${JSON.stringify(ask)}\n`);
  const { value, done } = await lines.next();
  if (done) throw new Error('the table closed');
  return JSON.parse(value) as Page;
}

interface Ask { side: SideCode; turn: number; kind: string; asker?: string; options: string[]; took: string; /** The move it stands for. */ meant?: string; ms: number; fallback?: string; crashed?: string; notes: string[]; unmatched?: string[] }
const asks: Ask[] = [];
const start = Date.now();
let stopped = '';
let page = await send({ corp: decks.corp, runner: decks.runner, seed: `local-${SEED}` });
while (!page.over) {
  if (Date.now() - start > maxMs) { stopped = 'time'; break; }
  const { player, view, log } = page;
  const prompt = view.prompt!;
  const before = performance.now();
  const bridge = bridges[player];
  if (process.env.GUESS) {
    guesses[player] = standIn(view, guesses[player]);
    lists[player].opponent = guesses[player]!.deck;
  }
  let answer: ReturnType<Bridge['answer']> = null;
  let crashed: string | undefined;
  const memory = SAVE ? structuredClone(bridge.memory) : null;
  try {
    answer = bridge.answer({ game_id: `local-${SEED}`, view, log });
  } catch (e) {
    crashed = (e as Error).stack?.split('\n').slice(0, 5).join(' | ');
  }
  const option = answer?.option ?? prompt.options[0];
  const ask: Ask = { side: player, turn: view.turn.number, kind: prompt.context?.at ?? prompt.kind, asker: prompt.asked_by?.title, options: prompt.options.map(o => o.label), took: option.label, meant: answer?.action && meant(bridge, answer.action), ms: Math.round(performance.now() - before), notes: answer?.notes ?? [], ...(answer?.fallback && { fallback: answer.fallback }), ...(crashed && { crashed }) };
  if (prompt.options.some(o => o.action) && answer && !answer.fallback) ask.unmatched = unmatched(bridge, prompt);
  asks.push(ask);
  if (SAVE && (ask.fallback || crashed)) writeFileSync(`${SAVE}-${asks.length}.json`, JSON.stringify({ corp: CORP, runner: RUNNER, side: player, page: { game_id: 'local', view, log }, memory }));
  page = await send({ option: option.id });
}
table.kill();

/** Our move in words, to hold against the option it was sent as. */
function meant(bridge: Bridge, action: GameAction): string {
  const state = bridge.lastBoard!;
  const named = (id: string) => titleOf(state, id);
  if (action.type !== 'RESOLVE_PROMPT') return JSON.stringify({ ...action, player: undefined }).replace(/inst-\d+/g, named);
  const { choice } = action;
  const asked = state.pendingPrompts[0];
  if (choice.kind === 'effect_choice' && asked?.kind === 'effect_choice') return `${asked.message} = ${asked.options.find(o => o.id === choice.optionId)?.label ?? choice.optionId}`;
  if (choice.kind === 'effect_cards') return `${asked?.message ?? ''} = ${choice.cardInstanceIds.map(named).join(', ') || 'none'}`;
  return JSON.stringify(choice).replace(/inst-\d+/g, named);
}

/** What the page offers on a turn and our engine doesn't, and the reverse. */
function unmatched(bridge: Bridge, prompt: NonNullable<DsPage['view']['prompt']>): string[] {
  const state = bridge.lastBoard!;
  const reached = new Set<string>();
  const ours: string[] = [];
  for (const a of getLegalActions(state, bridge.side)) {
    try {
      reached.add(optionFor(state, a, prompt, bridge.memory.carried.ids).id);
    } catch (e) {
      if (!(e instanceof CannotTranslate)) throw e;
      ours.push(`ours only: ${JSON.stringify(a)}`);
    }
  }
  return [...ours, ...prompt.options.filter(o => !reached.has(o.id) && o.category !== 'pass').map(o => `theirs only: ${o.label}`)];
}

const mb = Math.round(process.resourceUsage().maxRSS / 1024);
const safe = asks.filter(a => a.fallback || a.crashed);
const chosen = asks.filter(a => a.options.length > 1).map(a => a.ms).sort((a, b) => a - b);
const at = (p: number) => chosen[Math.min(chosen.length - 1, Math.floor(p * chosen.length))];
if (OUT) writeFileSync(OUT, JSON.stringify({ corp: CORP, runner: RUNNER, seed: SEED, winner: page.view.winner, reason: (page.view as { win_reason?: string }).win_reason, turn: page.view.turn.number, stopped, ms: Date.now() - start, mb, asks }));
console.log(`${CORP} v ${RUNNER} seed ${SEED}: ${asks.length} asks, ${safe.length} safe answers; turn ${page.view.turn.number} ${page.view.winner ?? stopped}; ${mb} MB, move ms p50 ${at(0.5)} p95 ${at(0.95)} max ${at(1)}`);
for (const a of safe) console.log(`  ${a.side} t${a.turn} ${a.kind} ${a.asker ?? ''} [${a.options.slice(0, 5).join(' / ').slice(0, 200)}] -> ${a.took}: ${a.crashed ?? a.fallback}`);
