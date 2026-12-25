/**
 * Does our AI make the same move on a board translated from Datastream as on the real one? Our AI plays one side through
 * the bridge, on pages the mirror (tests/datastream/mirror.ts) makes of our own game; the other side is our AI playing
 * plainly. At every question the AI is also asked on the real board, and on the real board with the cards it can't see
 * dealt again (the control: how often our AI changes its mind over nothing).
 *   SIDE=corp CORP=std-... RUNNER=std-... SEED=1 [OUT=x.json] npx vite-node scripts/datastream/match.ts
 */
import { writeFileSync } from 'node:fs';
import { actingSide, activePrompt, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, isLegalAction, wantsStop, type GameAction, type GameState, type SideCode } from '../../src/core';
import { createAgent, GameRunner } from '../../src/ai';
import { computerStops } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { Bridge, titleOf } from '../../src/datastream/bridge';
import { differences } from '../../tests/datastream/compare';
import { dsDeck } from '../../src/datastream/cards';
import { Mirror } from '../../tests/datastream/mirror';
import { redealt } from '../../tests/datastream/redealt';

const side = (process.env.SIDE ?? 'corp') as SideCode;
const other: SideCode = side === 'corp' ? 'runner' : 'corp';
const seed = Number(process.env.SEED ?? 1);
const maxMs = Number(process.env.MS ?? 100_000);
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
const decks = { corp: deck(process.env.CORP!), runner: deck(process.env.RUNNER!) };

let state: GameState = computerStops(createInitialGameState(deckGameSetup(seed, decks.corp, decks.runner)));
const mirror = new Mirror(side);
const bridge = new Bridge(side, { own: dsDeck(decks[side]), opponent: dsDeck(decks[other]) });
const plain = new Bridge(side, { own: dsDeck(decks[side]), opponent: null });
const control = new Bridge(side, { own: dsDeck(decks[side]), opponent: null });
const theirs = createAgent(other);

/** A move by what it does, not by ids: a card on the table by its place, any other by its name. */
function said(s: GameState, action: GameAction): string {
  const place = (id: string): string => {
    for (const v of Object.values(s.corp.servers)) {
      for (const zone of ['ice', 'root'] as const) {
        const at = v[zone].findIndex(c => c.instanceId === id);
        if (at >= 0) return `${v.id}/${zone}${at}`;
      }
    }
    return `c${findCardAnywhere(s, id)?.cardCode ?? '?'}`;
  };
  const bare = { ...action, promptId: undefined };
  const text = JSON.stringify(bare).replace(/inst-\d+/g, place);
  return text.replace(/"cardInstanceIds":\[([^\]]*)\]/g, (_, l: string) => `"cards":[${l.split(',').sort().join()}]`);
}

const kindOf = (s: GameState): string => activePrompt(s)?.kind ?? (s.activeRun ? `run: ${s.priority?.step ?? s.activeRun.phase}` : s.priority ? `window: ${s.priority.step}` : 'turn action');
interface Row { asks?: string; kind: string; same: boolean; control: boolean; fallback?: string; notes: string[]; real?: string; ours?: string; turn: number; differs?: string[] }
const rows: Row[] = [];
const start = Date.now();
let forced = 0;
let stopped = '';

for (let i = 0; i < 4000 && !state.winner; i++) {
  if (Date.now() - start > maxMs) { stopped = 'time'; break; }
  if (state.turnNumber > 40) { stopped = 'turns'; break; }
  mirror.see(state);
  if (actingSide(state) !== side) {
    const table = new GameRunner(state, { corp: theirs, runner: theirs });
    table.step();
    state = table.state;
    continue;
  }
  const page = mirror.page();
  if (!page) { // a step only our engine has (the moment after approaching the server)
    const table = new GameRunner(state, { corp: theirs, runner: createAgent('runner') });
    table.step();
    state = table.state;
    continue;
  }
  const real = plain.pick(state);
  let move: GameAction | undefined;
  let answer = bridge.answer(page)!;
  const window = state.priority;
  const asks = page.view.prompt!.options.length > 1 && !(window && !activePrompt(state) && !wantsStop(state, side, window));
  if (asks) {
    const redone = redealt(state, side, seed);
    const ours = answer.action && bridge.lastBoard ? said(bridge.lastBoard, answer.action) : undefined;
    const want = said(state, real);
    const differs = answer.action && bridge.lastBoard ? differences(state, bridge.lastBoard, side) : undefined;
    rows.push({ ...(differs?.length && { differs }), kind: kindOf(state), asks: JSON.stringify(activePrompt(state) ?? null).slice(0, 420), turn: state.turnNumber, same: ours === want, control: said(redone, control.pick(redone)) === want, notes: answer.notes, ...(answer.fallback && { fallback: answer.fallback }), ...(ours !== want && { real: want, ours: ours ?? answer.option.label }) });
    if (process.env.ABLATE && ours && ours !== want) {
      // Which missing fact changes the move: the real board without it
      const without: Record<string, (s: GameState) => void> = {
        flags: s => void (s.turnFlags = {}),
        bareAssets: s => void delete s.bareAssets,
        hqKnown: s => void delete s.corp.knownToRunner,
        rdKnown: s => void (delete s.corp.rdKnownToRunner, delete s.corp.rdKnownToCorp),
        gripKnown: s => void delete s.runner.knownToCorp,
        roots: s => void (delete s.corp.rootUpgradesKnownToRunner, delete s.corp.archKnownToRunner),
        log: s => void (s.log = []),
        id: s => void (s.id = bridge.lastBoard!.id),
        hidden: s => void Object.assign(s, redealt(s, side, seed)),
        nothing: () => {},
      };
      const flips = Object.entries(without).flatMap(([name, change]) => {
        const copy = structuredClone(state);
        change(copy);
        const now = said(copy, plain.pick(copy));
        return now === want ? [] : [`${name}${now === ours ? '=ours' : ''}`];
      });
      console.log('ABLATE', state.turnNumber, kindOf(state), flips.join(' '), 'ours by plain:', said(bridge.lastBoard!, plain.pick(bridge.lastBoard!)) === ours);
    }
  } else forced++;
  // The move the option stands for: of several (which host, which subroutines), the one the bridge meant
  for (;;) {
    const meant = answer.action && bridge.lastBoard ? said(bridge.lastBoard, answer.action) : '';
    const behind = mirror.behind.get(answer.option.id)!;
    move = behind.find(a => said(state, a) === meant) ?? behind[0];
    if (move) break;
    const oid = answer.option.card_oid;
    const asked = activePrompt(state)!;
    const id = oid ? mirror.real(oid)! : asked.kind === 'effect_cards' ? asked.candidateIds.find(c => !mirror.picked.includes(c) && answer.option.label.endsWith(titleOf(state, c)))! : '';
    mirror.picked.push(id);
    answer = bridge.answer(mirror.page()!)!;
  }
  // The option alone may need programs trashed first to make room: the first way the engine takes
  if (!isLegalAction(state, move)) move = behindWithRoom(move) ?? move;
  // Jacking out is our engine's move in the window, theirs after it
  if (answer.action?.type === 'JACK_OUT') move = answer.action;
  state = executeAction(state, move);
}

function behindWithRoom(a: GameAction): GameAction | undefined {
  if (a.type !== 'RESOLVE_PROMPT') return undefined;
  const { choice } = a;
  const same = JSON.stringify({ ...choice, trashFirst: undefined });
  return getLegalActions(state, side).find(x => x.type === 'RESOLVE_PROMPT' && JSON.stringify({ ...x.choice, trashFirst: undefined }) === same);
}

const out = { side, corp: decks.corp.id, runner: decks.runner.id, seed, winner: state.winner, turn: state.turnNumber, stopped, ms: Date.now() - start, forced, rows };
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(out));
const n = rows.length;
console.log(`${side} seed ${seed}: ${n} questions, same ${rows.filter(r => r.same).length}, control ${rows.filter(r => r.control).length}, fallback ${rows.filter(r => r.fallback).length}; turn ${state.turnNumber} ${state.winner ?? stopped} ${Math.round((Date.now() - start) / 1000)}s`);
if (process.env.LIST) for (const r of rows) if (!r.same) console.log(JSON.stringify(r));
