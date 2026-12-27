/** The list at each of Jeff's turn starts: bun scripts/r502/lists.ts <report> <from> <to> */
import { readFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks';
import { bigServer, complete, damageList, funds, isDeck, readList } from './list';
/* eslint-disable @typescript-eslint/no-explicit-any */
const [rep, lo, hi] = process.argv.slice(2).map(Number); const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${rep}.json`, 'utf8'));
let x: any = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }; let turn = 0;
console.log(rep, 'deck', isDeck(x), 'damage list', damageList(x));
const T = (id: string) => { const c = findCardAnywhere(x, id); return c ? cardDef(c).title : id; };
for (const m of r.moves) {
  if (x.activePlayer === 'runner' && x.turnNumber !== turn && x.runner.clicks > 0 && !x.activeRun && !activePrompt(x) && m.player === 'runner') { turn = x.turnNumber;
    if (turn >= lo && turn <= hi) { const b = bigServer(x); if (!b) { console.log(`T${turn} no big server`); } else { const o = readList(x, b); console.log(`T${turn} ${b} cr ${x.runner.credits} need ${o.credits} have ${funds(x, o)} clicks ${o.clicks} ${complete(x, o) ? 'COMPLETE' : ''} | ${o.answers.map(a => `${a.known ? '' : '?'}${T(a.ice)}: ${a.how}${a.weak ? ' weak' : ''} ${a.cards.map(T).join('+')} (${a.credits})`).join('; ')} | missing ${o.missing.map(q => (q.what === 'engine' ? 'Umbrella' : T(q.ice))).join(', ') || '-'} | listed ${[...o.listed].map(([c, h]) => T(c) + (h ? '>' + T(h) : '')).join(', ')}`); } } }
  x = executeAction(x, m);
}
