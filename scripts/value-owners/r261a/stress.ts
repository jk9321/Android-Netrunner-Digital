// R-261a's stress-deck smoke: the Parhelion red team's AI-vs-AI harness (adversarial/2026-12-04-parhelion-ai/probes/stress.ts)
// with its Parhelion-heavy decks, counting the uses R-261a adds from the game log (Matryoshka hosts and breaks, Poison Vial
// breaks, WAKE's extra accesses, Raindrops plays) plus errors and stuck games. Measurement only. Run from a tree's root:
//   SEEDS=1,2,3 OUT=<file.json> npx vite-node scripts/value-owners/r261a/stress.ts
import { createInitialGameState, activePrompt, cardDef, GameAction, GameState } from '../../../src/core';
import { deckGameSetup, DeckList } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { swallowed } from '../../../src/ai/stepCounts';
import { writeFileSync } from 'node:fs';
import { IDENTITY_TEST_DECKS } from '../../../src/data/testDecks/identityDecks';
import { NRDB_TEST_DECKS } from '../../../src/data/testDecks/nrdb';
const byId = (id?: string) => id ? [...IDENTITY_TEST_DECKS, ...NRDB_TEST_DECKS].find(d => d.id === id) : undefined;
swallowed.on = true;

const corp: DeckList = { id: 'rt-corp', name: 'rt corp', side: 'corp', identity: process.env.CID ?? 'Thule Subsea: Safety Below', source: 'custom', cards: {
  'Anvil': 3, 'Hafrún': 3, 'Klevetnik': 2, 'Unsmiling Tsarevna': 2, 'Pulse': 3, 'Bloop': 2, 'Vampyronassa': 1,
  'ZATO City Grid': 2, 'Nanisivik Grid': 2, 'Mr. Hendrik': 2, 'Djupstad Grid': 1, 'Yakov Erikovich Avdakov': 1,
  'Hostile Architecture': 1, 'Superdeep Borehole': 1, 'Reaper Function': 1, 'Vera Ivanovna Shuyskaya': 1, 'Gaslight': 1, 'Dr. Vientiane Keeling': 1, 'Nightmare Archive': 2,
  'Hypoxia': 1, 'End of the Line': 2, 'Shipment from Vladisibirsk': 1, 'Distributed Tracing': 1, 'Nonequivalent Exchange': 2, 'Simulation Reset': 1, 'Hedge Fund': 3,
  'Ontological Dependence': 2, 'Freedom of Information': 2, 'Regulatory Capture': 1, 'Kimberlite Field': 2, 'Hybrid Release': 1, 'Post-Truth Dividend': 2, 'Offworld Office': 1,
} };
const runner: DeckList = { id: 'rt-runner', name: 'rt runner', side: 'runner', identity: process.env.RID ?? 'Nova Initiumia: Catalyst & Impetus', source: 'custom', cards: {
  'Tunnel Vision': 2, 'Matryoshka': 4, 'Abaasy': 2, 'Num': 1, 'Orca': 1, 'Tremolo': 2, 'Nanuq': 1, 'K2CP Turbine': 1, 'Hush': 2, 'Flux Capacitor': 1, 'Nga': 1,
  'Poison Vial': 2, 'WAKE Implant v2A-JRJ': 1, 'Zenit Chip JZ-2MJ': 1, 'Hippocampic Mechanocytes': 1, 'Basilar Synthgland 2KVJ': 1, 'Time Bomb': 1,
  'Tsakhia "Bankhar" Gantulga': 2, 'Concerto': 2, 'Raindrops Cut Stone': 2, 'Finality': 2, 'Katorga Breakout': 2, 'Reprise': 1, 'Spark of Inspiration': 1,
  'Asmund Pudlat': 1, 'Info Bounty': 1, 'World Tree': 1, 'Dr. Nuka Vrolyck': 1, 'Sure Gamble': 3,
} };

const PH = (code?: string) => !!code && code >= '33066' && code <= '33128';
const seeds = (process.env.SEEDS ?? '1').split(',').map(Number);
const out: unknown[] = [];
for (const seed of seeds) {
  const t0 = Date.now();
  const state: GameState = createInitialGameState(deckGameSetup(seed, byId(process.env.CDECK) ?? corp, byId(process.env.RDECK) ?? runner));
  const agents = { corp: createAgent('corp'), runner: createAgent('runner') };
  const g = new GameRunner(state, agents);
  const answers: string[] = [];
  let error: string | null = null;
  let steps = 0;
  const slow: string[] = [];
  let same = 0, lastKey = '';
  try {
    while (steps < 4000 && g.state.turnNumber <= 60) {
      const s = g.state;
      const p = activePrompt(s);
      const t = Date.now();
      const before = s.log.length;
      if (!g.step()) break;
      const dt = Date.now() - t;
      steps++;
      const a = g.last as GameAction;
      if (p && 'source' in p && PH(p.source.cardCode)) {
        answers.push(`T${s.turnNumber} ${cardDef({ cardCode: p.source.cardCode } as never).title}:${p.source.step} ${p.side} -> ${JSON.stringify((a as { choice?: unknown }).choice ?? a.type)} | ${dt}ms | ${(p as { message?: string }).message ?? ''}`);
      }
      if (dt > 20000) slow.push(`T${s.turnNumber} ${dt}ms ${p ? p.kind + ':' + ('source' in p ? p.source.cardCode + ':' + p.source.step : '') : a.type}`);
      const key = JSON.stringify(a) + g.state.log.length;
      same = key === lastKey ? same + 1 : 0; lastKey = key;
      void before;
    }
  } catch (e) {
    error = e instanceof Error ? `${e.name}: ${e.message}\n${e.stack?.split('\n').slice(0, 8).join('\n')}` : String(e);
  }
  const st = g.state;
  const res = { seed, winner: st.winner, reason: (st as { winReason?: string }).winReason, turn: st.turnNumber, steps, score: [st.corp.score, st.runner.score], ms: Date.now() - t0, error, slow, swallowed: swallowed.failures.splice(0), answers };
  out.push(res);
  const lines = st.log.map(l => (l as { message?: string }).message ?? '');
  const count = (re: RegExp) => lines.filter(l => re.test(l)).length;
  const uses = {
    matryoshkaInstall: count(/to install Matryoshka/),
    matryoshkaHost: count(/hosted a copy of Matryoshka/),
    matryoshkaBreak: count(/turned a hosted Matryoshka facedown/),
    vialInstall: count(/to install Poison Vial/),
    vialBreak: count(/power counter on Poison Vial to break/),
    wakeAccess: count(/from WAKE Implant to access/),
    raindrops: count(/Runner spent .* to play Raindrops Cut Stone/),
  };
  Object.assign(res, { uses });
  console.log(JSON.stringify({ ...res, answers: res.answers.length }));
}
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
