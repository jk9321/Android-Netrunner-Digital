/** Both sides' picks on recorded games at each form of the price of a lost hand slot, one JSON line a game. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { activePrompt, actingSide, cardDef, createInitialGameState, executeAction, wantsStop } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { CORE_DAMAGE_DECKS } from '../simple-corp/core-damage-decks';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { rezCandidates } from '../../src/ai/playout';
import { K, PLAY_TABLES } from '../../src/ai/params';
import { withParams } from '../../src/ai/pricing';
const D: any[] = [...STANDARD_POOL_DECKS, ...CORE_DAMAGE_DECKS] as any[]; const deck = (x: string) => D.find(d => d.name === x);
const HELD = /KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|twink by the pool/i;
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const U = 0.46862730534365576;
const side = (t: any, id: string, x: number) => { const v = [...t.values]; v[K.coreSlotUse] = x; return { id: t.id + id, values: Object.freeze(v) }; };
const tab = (x: number): any => ({ corp: side(PLAY_TABLES.corp, 'c' + x, x), runner: side(PLAY_TABLES.runner, 'c' + x, x) });
const T = [U, -U, -U - 20, -U - 10, -1].map(tab);
const title = (s: any, m: any) => { const z = [...s.runner.grip, ...Object.values(s.runner.rig).flat() as any[], ...s.corp.hq, ...Object.values(s.corp.servers).flatMap((v: any) => [...v.ice, ...v.root])]; const c = m?.cardInstanceId && z.find((c: any) => c?.instanceId === m.cardInstanceId); return [m?.type ?? 'none', m?.targetServerId, c && cardDef(c).title, m?.choice && JSON.stringify(m.choice.optionId ?? m.choice.cardInstanceIds ?? m.choice.kind)].filter(Boolean).join(':'); };
const all: any[] = gunzipSync(readFileSync(new URL('./recorded.jsonl.gz', import.meta.url))).toString().split('\n').map(l => JSON.parse(l));
all.forEach((g, i) => {
  if (i % n !== k) return;
  let s: any = { ...createInitialGameState(deckGameSetup(g.config.seed, deck(g.config.corp), deck(g.config.runner))), stops: g.startStops };
  const row: any = { seed: g.config.seed, corp: g.config.corp, runner: g.config.runner, asks: [0, 0], ms: [0, 0, 0, 0, 0], ch: [] }; let err = '';
  const seen = T.map(() => ({ runner: createAgent('runner', 'normal') as any, corp: new SimpleCorpAI() as any }));
  let j = 0;
  try {
    for (const m of g.moves) {
      j++;
      const who = actingSide(s), w = s.priority, off = !s.pendingPrompts.length && w && w.holder !== s.activePlayer;
      if (who && m.player === who) {
        const ask = (a: any) => {
          if (!off) return a[who].chooseAction(s);
          if (!wantsStop(s, who, w)) return undefined;
          if (who === 'corp' && (w.step === 'approach_ice' || w.step === 'approach_server')) return a.corp.chooseRez?.(s, rezCandidates(s, w.step)) ?? { type: 'PASS' };
          return undefined;
        };
        const a = T.map((t, x) => { const t0 = performance.now(); const r = withParams(t, () => ask(seen[x])); row.ms[x] += performance.now() - t0; return r; });
        if (a[0]) row.asks[who === 'runner' ? 0 : 1]++;
        const ks = a.map(x => JSON.stringify(x));
        if (ks.some(x => x !== ks[0])) row.ch.push({ j, who, t: s.turnNumber, cl: s[who].clicks, cr: s.runner.credits, grip: s.runner.grip.length, lim: s.runner.handSizeLimit, core: s.runner.coreDamage, rig: Object.values(s.runner.rig).flat().some((c: any) => c?.cardCode === '33006'), sc: [s.corp.score, s.runner.score], p: String((activePrompt(s) as any)?.message ?? '').slice(0, 60), run: s.activeRun?.server, a: a.map(x => title(s, x)) });
      }
      s = executeAction(s, m);
    }
  } catch (e) { err = String(e).slice(0, 120); }
  console.log(JSON.stringify({ ...row, src: g.src, coreEnd: s.runner.coreDamage, err, j, of: g.moves.length }));
});
