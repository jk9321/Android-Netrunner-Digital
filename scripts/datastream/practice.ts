/**
 * Our AI plays Datastream's public practice pages through the bridge: the check that the bridge reads the site's real
 * words. The practice scenarios and puzzles are stateless (the moves so far go in, the page comes out), so this needs no
 * account and starts no game. Prints every question the bridge could not put to the AI.
 *   [ONLY=runner-opening] [MOVES=60] [OUT=pages.jsonl] npx vite-node scripts/datastream/practice.ts
 */
import { appendFileSync } from 'node:fs';
import type { SideCode } from '../../src/core';
import { Bridge, titleOf } from '../../src/datastream/bridge';
import type { DsDecks } from '../../src/datastream/page';
import { standIn, type StandIn } from '../../src/datastream/standIn';
import { deckOf, type Practice } from './practiceDecks';

const API = 'https://api.datastream.cone.be/v1';
const limit = Number(process.env.MOVES ?? 60);
const headers = { 'Content-Type': 'application/json', 'X-Datastream-Client': 'bridge-check/0.1' };

/** One request, at a pace that is no burden to the site. */
async function ask<T>(path: string, body?: unknown): Promise<T> {
  await new Promise(done => setTimeout(done, 400));
  const reply = await fetch(`${API}${path}`, { headers, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }) });
  if (!reply.ok) throw new Error(`${path}: ${reply.status} ${(await reply.text()).slice(0, 200)}`);
  return ((await reply.json()) as { data: T }).data;
}

const list = async (kind: string) => (await ask<{ items: { id: string; side: SideCode }[] }>(`/${kind}`)).items.map(({ id, side }) => ({ kind, id, side }));
const all = [...(await list('learn')), ...(await list('puzzles'))].filter(p => !process.env.ONLY || p.id === process.env.ONLY);
let questions = 0;
let fallbacks = 0;
for (const { kind, id, side } of all) {
  const moves: string[] = [];
  let bridge: Bridge | null = null;
  let guess: StandIn | null = null;
  const decks: DsDecks = { own: { identity: '', cards: [] }, opponent: null };
  for (;;) {
    const page = await ask<Practice>(`/${kind}/${id}`, { moves });
    if (process.env.OUT) appendFileSync(process.env.OUT, JSON.stringify({ id, moves, page }) + '\n');
    const { view } = page;
    if (!view.prompt || view.winner || moves.length >= limit) {
      console.log(`${id}: ${moves.length} moves, turn ${view.turn.number}, winner ${view.winner ?? 'none'}, outcome ${JSON.stringify(page.outcome ?? null)}`);
      break;
    }
    guess = standIn(view, guess);
    decks.opponent = guess.deck;
    if (!bridge) decks.own = deckOf(view);
    bridge ??= new Bridge(side, decks);
    const answer = bridge.answer({ game_id: page.game.id, view, log: page.log });
    if (!answer) break;
    questions++;
    if (answer.fallback) fallbacks++;
    const action = answer.action && bridge.lastBoard ? JSON.stringify(answer.action).replace(/inst-\d+/g, i => titleOf(bridge!.lastBoard!, i)) : '';
    console.log(`${id} ${moves.length} ${view.prompt.kind} -> ${answer.option.label}${answer.fallback ? `  FALLBACK: ${answer.fallback}` : ''}${answer.notes.length ? `  (${answer.notes.join('; ')})` : ''}${process.env.LIST ? ` ${action}` : ''}`);
    moves.push(answer.option.id);
  }
}
console.log(`${questions} questions, ${fallbacks} fallbacks`);
