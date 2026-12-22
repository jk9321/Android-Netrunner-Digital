import { readFileSync, readdirSync } from 'node:fs';
import { GameAction, GameState, CardInstance, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
export type Rec = { config: { seed: number; corp: string; runner: string }; winner: string; turns: number; corpPts: number; runnerPts: number; startStops: any; moves: GameAction[] };
export const HELD = ['KhusYUM', 'Up in Arms', 'goodstuff MuslihaT', 'BLUE TSUNAMI'];
export const isHeld = (r: Rec) => HELD.some(h => r.config.runner.startsWith(h));
export const load = (dir: string): Rec[] =>
  readdirSync(dir).filter(f => f.startsWith('games-')).flatMap(f => readFileSync(`${dir}/${f}`, 'utf8').split('\n').filter(Boolean).filter(l => l.includes('Kingly')).map(l => JSON.parse(l) as Rec)).sort((a, b) => a.config.seed - b.config.seed);
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n)!;
export const start = (r: Rec): GameState => ({ ...createInitialGameState(deckGameSetup(r.config.seed, deck(r.config.corp) as never, deck(r.config.runner) as never)), stops: r.startStops }) as GameState;
export const T = (c: CardInstance) => cardDef(c).title;
export const type = (c: CardInstance) => cardDef(c).type_code;
export const servers = (s: GameState) => Object.values(s.corp.servers).map(v => `${v.id}:[${v.ice.map(c => T(c) + (c.isRezzed ? '+' : '')).join(',')}]${v.root.length ? '{' + v.root.map(c => T(c) + (c.isRezzed ? '+' : '') + (c.advancementCounters ? '*' + c.advancementCounters : '')).join(',') + '}' : ''}`).join(' ');
export const cardOf = (s: GameState, id?: string) => id ? [...s.corp.hq, ...s.corp.archives.faceUp, ...s.corp.archives.faceDown, ...s.corp.rd, ...s.corp.scoreArea, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(c => c.instanceId === id) : undefined;
export const show = (s: GameState, a: GameAction): string => {
  const x = a as any; const c = cardOf(s, x.cardInstanceId);
  let t = x.type + (c ? ' ' + T(c) : '') + (x.asNewRemote ? '->new' : x.targetServerId ? '->' + x.targetServerId : '');
  if (x.choice) t += ' ' + (x.choice.cardInstanceIds ? '[' + x.choice.cardInstanceIds.map((i: string) => { const k = cardOf(s, i); return k ? T(k) : i; }).join(',') + ']' : JSON.stringify(x.choice.optionId ?? x.choice).slice(0, 80));
  return t;
};
