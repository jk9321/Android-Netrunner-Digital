/** R-481 attack, bar 7: on recorded boards of the build's pool games with Phật or Djupstad Grid rezzed, the Corp's unseen cards are swapped; the reads and the Runner's pick must not change. */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, actingSide, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { certainHandCards, hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { flatlineOdds, scoreOdds } from '../../src/ai/damageClock';
const [k, m] = (process.env.SHARD ?? '0/4').split('/').map(Number);
const deck = (id: string) => STANDARD_POOL_DECKS.find(x => x.id === id) as any;
const rows = readFileSync('/tmp/s81/C.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.moves && Object.keys(deck(r.corp).cards).some(t => /^(Phật|Djupstad)/.test(t)));
const upHit = (s: GameState) => Object.values(s.corp.servers).some(v => v.root.some(c => c.isRezzed && ['35051', '33102'].includes(c.cardCode)));
let rnd = 7 + k; const next = (n: number) => { rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0; return Math.floor((rnd / 2 ** 32) * n); };
const t0 = Date.now(); let boards = 0, readsMoved = 0, picksMoved = 0, games = 0, moved = 0, all = 0;
/** The unseen cards of HQ and R&D dealt anew among their places, and each unseen facedown root card swapped with an unseen card that could lie there. */
function swapped(from: GameState): GameState {
  const s = structuredClone(from);
  const known = new Set<string>([...certainHandCards(s, 'corp').map((c: any) => (typeof c === 'string' ? c : c.cardCode))]);
  const marked = new Set<string>(JSON.stringify((s as any).corp.rdKnown ?? (s as any).knownRd ?? '').match(/\d{5}/g) ?? []);
  const free = (c: CardInstance) => !known.has(c.cardCode) && !marked.has(c.cardCode) && !c.runnerKnows;
  const cards = [...s.corp.hq, ...s.corp.rd].filter(free);
  for (let i = cards.length - 1; i > 0; i--) { const j = next(i + 1); [cards[i].cardCode, cards[j].cardCode] = [cards[j].cardCode, cards[i].cardCode]; }
  for (const c of Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(hiddenFromRunner)) {
    const kinds = (c.advancementCounters ?? 0) ? ['agenda'] : ['agenda', 'asset', 'upgrade'];
    if ((c.advancementCounters ?? 0) && cardDef(c).type_code !== 'agenda') continue;
    const with_ = cards.filter(x => kinds.includes(cardDef(x).type_code)); if (!with_.length) continue;
    const x = with_[next(with_.length)]; [c.cardCode, x.cardCode] = [x.cardCode, c.cardCode];
  }
  return s;
}
const read = (s: GameState) => asSide('runner', () => inDecision(s, 'runner', () => { const g = Math.min(s.runner.handSizeLimit ?? 5, s.runner.grip.length); return [0, 1, 2].flatMap(d => [scoreOdds(s, Math.max(0, g - d)), flatlineOdds(s, Math.max(0, g - d), true)]); }));
for (const r of rows.filter((_, i) => i % m === k)) {
  if (Date.now() - t0 > 20000) break;
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.seed, deck(r.corp), deck(r.runner))), stops: { corp: 'ai', runner: 'ai' } } as never;
  let asked = 0; games++;
  for (const a of r.moves) {
    if (upHit(s) && actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && s.runner.clicks > 0 && asked < 4) {
      asked++; boards++;
      const t = swapped(s); moved += [...s.corp.hq, ...Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root)].filter((c, i) => c.cardCode !== [...t.corp.hq, ...Object.values(t.corp.servers).filter(v => v.isRemote).flatMap(v => v.root)][i].cardCode).length; all += s.corp.hq.length;
      const [x, y] = [read(s), read(t)];
      if (x.some((v, i) => Math.abs(v - y[i]) > 1e-9)) { readsMoved++; console.log('READ', r.seed, s.turnNumber, x.map(v => v.toFixed(4)).join(' '), '|', y.map(v => v.toFixed(4)).join(' ')); }
      const [p, q] = [createAgent('runner', 'normal').chooseAction(structuredClone(s)), createAgent('runner', 'normal').chooseAction(t)];
      if (JSON.stringify(p) !== JSON.stringify(q)) { picksMoved++; console.log('PICK', r.seed, s.turnNumber, JSON.stringify(p), JSON.stringify(q)); }
    }
    s = executeAction(s, a);
  }
}
console.log(JSON.stringify({ moved, all, games, boards, readsMoved, picksMoved }));
