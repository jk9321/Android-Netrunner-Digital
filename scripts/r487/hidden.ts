/** R-481 attack, bar 7: on recorded boards of the build's pool games with Phật or Djupstad Grid rezzed, the Corp's unseen cards are swapped; the reads and the Runner's pick must not change. */
import { readFileSync } from 'node:fs';
import { CardInstance, GameState, actingSide, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { certainHandCards, certainInArchives, hiddenFromRunner, isAdvanceableCode, runnerRootKinds } from '../../src/core/engine/helpers';
import { rdOddsMarks } from '../../src/core/engine/rdKnowledge';
import { onePool, sureHqCodes } from '../../src/ai/hiddenPool';
import { createAgent as createBase } from '../../srcbase/ai';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { flatlineOdds } from '../../src/ai/damageClock';
import { scoreOdds } from '../../src/ai/scoreChance';
const [k, m] = (process.env.SHARD ?? '0/4').split('/').map(Number);
const deck = (id: string) => STANDARD_POOL_DECKS.find(x => x.id === id) as any;
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', 'std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool']);
const rows = readFileSync('/tmp/s81/C.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.moves && !HELD.has(r.corp) && !HELD.has(r.runner));
rows.sort((a, b) => (a.seed * 7919) % 10007 - (b.seed * 7919) % 10007);
let rnd = 7 + k; const next = (n: number) => { rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0; return Math.floor((rnd / 2 ** 32) * n); };
const t0 = Date.now(), LIMIT = Number(process.env.SECS ?? '95') * 1000; let boards = 0, picks = 0, readsMoved = 0, picksMoved = 0, games = 0, replayed = 0, cards = 0, live = 0;
const by = new Set<string>();
/** Unseen cards dealt anew: HQ, R&D and facedown Archives among themselves; each unseen facedown root card for one that could lie there (an advanced one for a card that can be advanced). */
function swapped(from: GameState): GameState {
  const s = structuredClone(from);
  const out = new Set<string>([...certainHandCards(s, 'corp').map(c => c.cardCode), ...sureHqCodes(s), ...rdOddsMarks(s).map(e => e.code), ...certainInArchives(s).map(([c]) => c), ...onePool(s, 'runner').removed]);
  const seen = new Set(JSON.stringify([(s as any).corp.hqKnownToRunner, (s as any).corp.archKnownToRunner, (s as any).corp.rdKnownToRunner]).match(/\d{5}/g) ?? []);
  const free = (c: CardInstance) => !out.has(c.cardCode) && !seen.has(c.cardCode) && !c.runnerKnows;
  const pile = [...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceDown].filter(free);
  for (let i = pile.length - 1; i > 0; i--) { const j = next(i + 1); [pile[i].cardCode, pile[j].cardCode] = [pile[j].cardCode, pile[i].cardCode]; }
  for (const sv of Object.values(s.corp.servers).filter(v => v.isRemote)) for (const c of sv.root.filter(hiddenFromRunner)) {
    if (!free(c)) continue;
    const only = runnerRootKinds(s, c)?.upgradeOnly;
    const can = pile.filter(x => { const t = cardDef(x).type_code; return c.advancementCounters > 0 ? t !== 'ice' && isAdvanceableCode(x.cardCode) : only ? t === 'upgrade' : ['agenda', 'asset', 'upgrade'].includes(t); });
    if (!can.length || (only && cardDef(c).type_code !== 'upgrade')) continue;
    const x = can[next(can.length)]; [c.cardCode, x.cardCode] = [x.cardCode, c.cardCode];
  }
  return s;
}
const read = (s: GameState): number[] => (['runner', 'corp'] as const).flatMap(side => asSide(side, () => inDecision(s, side, () => { const g = Math.min(s.runner.handSizeLimit ?? 5, s.runner.grip.length); return [0, 1, 2, 3, 4, 5].flatMap(d => [scoreOdds(s, Math.max(0, g - d)), flatlineOdds(s, Math.max(0, g + 1 - d), true), flatlineOdds(s, Math.max(0, g + 1 - d), false)]); })));
for (const r of rows.filter((_, i) => i % m === k)) {
  if (Date.now() - t0 > LIMIT) break;
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.seed, deck(r.corp), deck(r.runner))), stops: { corp: 'ai', runner: 'ai' } } as never;
  let n = 0; games++; by.add(r.corp);
  for (const a of r.moves) {
    if (Date.now() - t0 > LIMIT) break;
    const main = !s.activeRun && !s.pendingPrompts.length && ((s.activePlayer === 'runner' && s.runner.clicks > 0) || (s.activePlayer === 'corp' && s.corp.clicks > 0)) && actingSide(s) === s.activePlayer;
    if (main && s.turnNumber > 2 && n++ % 5 === 0) {
      boards++;
      const t = swapped(s);
      cards += [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => v.root)].filter((c, i) => c.cardCode !== [...t.corp.hq, ...Object.values(t.corp.servers).flatMap(v => v.root)][i].cardCode).length;
      const [x, y] = [read(s), read(t)];
      if (x.some(v => v > 0.02)) live++;
      if (x.some((v, i) => Math.abs(v - y[i]) > 1e-9)) { readsMoved++; const i = x.findIndex((v, i) => Math.abs(v - y[i]) > 1e-9); console.log('READ', r.seed, r.corp, s.turnNumber, s.activePlayer, 'at', i, x[i], y[i]); }
      if (s.activePlayer === 'runner' && boards % 3 === 0) {
        picks++;
        const [p, q] = [createAgent('runner', 'normal').chooseAction(structuredClone(s)), createAgent('runner', 'normal').chooseAction(t)];
        if (JSON.stringify(p) !== JSON.stringify(q)) { picksMoved++; const [b1, b2] = [createBase('runner', 'normal').chooseAction(structuredClone(s)), createBase('runner', 'normal').chooseAction(structuredClone(t))]; console.log('PICK', r.seed, r.corp, r.runner, s.turnNumber, JSON.stringify(p), JSON.stringify(q), 'base moves too:', JSON.stringify(b1) !== JSON.stringify(b2)); }
      }
    }
    try { s = executeAction(s, a); } catch { break; }
  }
  if (s.winner) replayed++;
}
console.log(JSON.stringify({ games, replayed, corps: [...by], boards, live, cardsChanged: cards, readsMoved, picks, picksMoved }));
