/* R-383 count (count-only branch ai-rd-r383-count, never merges): what early hardware/economy installs actually return,
   and what an early clicked credit actually bought, against the leaf's prices. Same deals as rd-r382/leaf.ts (beta Runner v
   beta Corp, Jeff's fixtures, seed + 7919·k, k = 1..4) plus Jeff's saved games (moves replayed).
   Per card installed on turns 1-6 (hardware, or an economy card by text), over the rest of the game:
   - credits into the pool from it (its USE_ABILITY, or a log line "gained N [credit] (Title)" / "took N [credit] from Title");
   - hosted credits spent without reaching the pool (recurring, spend-hosted);
   - install discounts: "paid N [credit] to install X" below X's printed cost while a card with cost-cut text is in the rig;
   - MU: program installs whose memory used exceeds the limit less this card's MU (the program could not have gone in);
     with the enabled program's leaf rig term at its install;
   - extra accesses: accesses past the first on a successful HQ/R&D run while a card with "additional card" text is active;
   - draws attributed by log ("(Title)" or "Title: Runner drew"); ability uses and the clicks they took; turns in play.
   Each credit is valued at the slide's marginal (sideCreditValue(c) - sideCreditValue(c - 1), Runner frame) at the Runner
   turn start it arrived in. At install: the leaf's rig and credits terms (one step, inLeafFrame).
   Early credit: FIFO ledger of the Runner's pool; for credits from a click-for-credit on turns 1-6: when and on what each was
   spent, or still floating at turn 10 / game end; and the slide marginal when gained.
   Args: <beta|jeff> <fixture> <k> <out.jsonl>; SHARD=<k>/<n> (jeff rows ride in shard 0). */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { getCardScript } from '../../src/core/scripts';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { inDecision } from '../../tests/helpers/pricing';
import { inLeafFrame, runnerDecisionView } from '../../src/ai/turnPlanner';
import { runnerRigValue } from '../../src/ai/evaluate';
import { sideCreditValue } from '../../src/ai/valueModel';
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
const ECON = /\b(gain|take|place|load) \d+ ?(\[credit\]|credits?)|recurring[- ]credit|spend hosted credits/i;
const CUT = /costs? \d+ ?(\[credit\]|credits?) less|less to (install|play)/i;
const MORE = /access(es)? \d+ additional|additional card/i;
const cls = (c: CardInstance): string | null => def(c)?.type_code === 'hardware' ? 'hardware' : ECON.test(def(c)?.stripped_text ?? '') ? 'econ' : null;
type A = GameAction & { cardInstanceId?: string; targetServerId?: string };
const r3 = (x: number) => +x.toFixed(3);
const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const msgs = (b: GameState, s: GameState): string[] => ((s as unknown as { log: { message: string }[] }).log ?? []).slice(((b as unknown as { log: unknown[] }).log ?? []).length).map(e => e.message ?? '');
/** Leaf frame reads on the Runner's decision view (the AI's own frame; Jeff's boards the same way). */
const leafRead = <T>(s: GameState, fn: (v: GameState) => T): T => inDecision(structuredClone(s), 'runner', () => { const v = runnerDecisionView(structuredClone(s)); return inLeafFrame(v, 'runner', undefined, () => fn(v)); });
function marginal(s: GameState): number {
  try { return leafRead(s, v => { const c = v.runner.credits; const less = structuredClone(v); less.runner.credits = c - 1; return sideCreditValue(v, 'runner', 'runner') - sideCreditValue(less, 'runner', 'runner'); }); } catch { return NaN; }
}
type Card = { id: string; title: string; cls: string; type: string; cost: number; turn: number; out?: number; mu: number; cut: boolean; more: boolean;
  leafRig: number; leafCredits: number; credits: { n: number; at: number }[]; hostedSpent: number; cutSaved: number; muEnabled: { title: string; turn: number; rig: number }[]; extraAccess: number; draws: number; uses: number; clicks: number };
class Track {
  cards = new Map<string, Card>();
  lots: { turn: number; src: string; m: number }[] = [];
  spent: { gainTurn: number; src: string; m: number; spentTurn: number; on: string }[] = [];
  marg = new Map<number, number>();
  floatingT10: { src: string; m: number; turn: number }[] | null = null;
  runAcc = 0; runServer: string | null = null;
  step(b: GameState, a: A | null, s: GameState) {
    const m = msgs(b, s);
    if (s.activePlayer === 'runner' && !this.marg.has(s.turnNumber)) this.marg.set(s.turnNumber, marginal(s));
    const mt = this.marg.get(s.turnNumber) ?? this.marg.get(b.turnNumber) ?? NaN;
    // new installs of tracked classes, T1-6
    const had = new Set(rigOf(b).map(c => c.instanceId));
    for (const c of rigOf(s)) {
      if (had.has(c.instanceId) || this.cards.has(c.instanceId)) continue;
      const k = cls(c);
      if (!k || b.turnNumber > 6) continue;
      let leafRig = NaN, leafCredits = NaN;
      try { const r0 = leafRead(b, v => [runnerRigValue(v), sideCreditValue(v, 'runner', 'runner')]); const r1 = leafRead(s, v => [runnerRigValue(v), sideCreditValue(v, 'runner', 'runner')]); leafRig = r1[0] - r0[0]; leafCredits = r1[1] - r0[1]; } catch { /* leave NaN */ }
      const text = def(c)?.stripped_text ?? '';
      this.cards.set(c.instanceId, { id: c.instanceId, title: def(c)!.title, cls: k, type: def(c)!.type_code, cost: def(c)?.cost ?? 0, turn: b.turnNumber, mu: getCardScript(c.cardCode)?.modifiers?.memory ?? 0, cut: CUT.test(text), more: MORE.test(text),
        leafRig: r3(leafRig), leafCredits: r3(leafCredits), credits: [], hostedSpent: 0, cutSaved: 0, muEnabled: [], extraAccess: 0, draws: 0, uses: 0, clicks: 0 });
    }
    const live = [...this.cards.values()].filter(c => c.out === undefined && rigOf(b).some(x => x.instanceId === c.id));
    const byTitle = (t: string) => live.find(c => c.title === t.trim().replace(/\.$/, ''));
    // credits into the pool by card
    const dPool = s.runner.credits - b.runner.credits;
    let attributed = 0;
    const gainedBy = new Map<string, number>();
    for (const line of m) {
      let g = /^Runner gained (\d+) \[credit\] \((.+)\)\.?$/.exec(line);
      const t = g ? byTitle(g[2]) : undefined;
      if (g && t) { gainedBy.set(t.id, (gainedBy.get(t.id) ?? 0) + Number(g[1])); continue; }
      g = /^Runner took (\d+) \[credit\] from (.+?)\.?$/.exec(line);
      const t2 = g ? byTitle(g[2]) : undefined;
      if (g && t2) gainedBy.set(t2.id, (gainedBy.get(t2.id) ?? 0) + Number(g[1]));
      const d = /^(?:(.+?): )?Runner drew (\d+) card(?:\(s\))?\.?(?: \((.+)\))?\.?$/.exec(line);
      const t3 = d ? byTitle(d[1] ?? d[3] ?? '') : undefined;
      if (d && t3) t3.draws += Number(d[2]);
      const p = /^Runner paid (\d+) \[credit\] to install (.+?)(?: on .+)?\.$/.exec(line);
      if (p) {
        const inst = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(x => def(x)?.title === p[2]);
        const printed = inst ? def(inst)?.cost ?? 0 : NaN;
        const cutters = live.filter(c => c.cut);
        if (inst && Number(p[1]) < printed && cutters.length) for (const c of cutters) c.cutSaved += (printed - Number(p[1])) / cutters.length;
      }
    }
    if (a?.type === 'USE_ABILITY' && a.cardInstanceId && this.cards.has(a.cardInstanceId)) {
      const c = this.cards.get(a.cardInstanceId)!; c.uses++; c.clicks += Math.max(0, b.runner.clicks - s.runner.clicks);
      if (!gainedBy.has(c.id) && dPool > 0) gainedBy.set(c.id, dPool);
    }
    for (const [id, n] of gainedBy) { const c = this.cards.get(id)!; c.credits.push({ n, at: mt }); attributed += n; }
    // hosted credits spent without reaching the pool
    for (const c of live) {
      const was = rigOf(b).find(x => x.instanceId === c.id)?.tokens.credit ?? 0;
      const now = rigOf(s).find(x => x.instanceId === c.id)?.tokens.credit;
      if (now === undefined) continue;
      const drop = was - now - (gainedBy.get(c.id) ?? 0);
      if (drop > 0) c.hostedSpent += drop;
    }
    // MU: a program installed past what the limit less this card's MU would allow
    const progs = s.runner.rig.programs.filter(p => !b.runner.rig.programs.some(x => x.instanceId === p.instanceId));
    if (progs.length) for (const c of live.filter(c => c.mu > 0)) {
      if (s.runner.memoryUnitsUsed > s.runner.memoryUnitsTotal - c.mu) {
        let rig = NaN;
        try { rig = leafRead(s, v => runnerRigValue(v)) - leafRead(b, v => runnerRigValue(v)); } catch { /* NaN */ }
        for (const p of progs) c.muEnabled.push({ title: def(p)!.title, turn: s.turnNumber, rig: r3(rig) });
      }
    }
    // extra accesses on a central breach
    if (m.some(l => /^Run successful on (HQ|R&D)/.test(l))) { this.runAcc = 0; this.runServer = 'central'; }
    for (const l of m) if (/^Runner accessed/.test(l) && this.runServer) this.runAcc++;
    if (this.runServer && !s.activeRun) {
      const more = live.filter(c => c.more);
      if (this.runAcc > 1 && more.length) for (const c of more) c.extraAccess += (this.runAcc - 1) / more.length;
      this.runServer = null; this.runAcc = 0;
    }
    // cards gone
    const nowIds = new Set(rigOf(s).map(c => c.instanceId));
    for (const c of live) if (!nowIds.has(c.id)) c.out = s.turnNumber;
    // FIFO credit ledger
    if (dPool > 0) {
      const src = a?.type === 'GAIN_CREDIT' && b.activePlayer === 'runner' ? 'click' : gainedBy.size ? 'card' : (a?.type ?? 'other');
      for (let i = 0; i < dPool; i++) this.lots.push({ turn: b.turnNumber, src, m: mt });
    } else if (dPool < 0) {
      const c = a?.cardInstanceId ? [...b.runner.grip, ...rigOf(b)].find(x => x.instanceId === a.cardInstanceId) : undefined;
      const on = b.activeRun || s.activeRun ? 'run' : a ? a.type.replace('_CARD', '').replace('PLAY_OPERATION_OR_EVENT', 'PLAY') + (c ? ':' + (def(c)?.type_code ?? '') : '') : 'other';
      for (let i = 0; i < -dPool && this.lots.length; i++) { const l = this.lots.shift()!; this.spent.push({ gainTurn: l.turn, src: l.src, m: l.m, spentTurn: s.turnNumber, on }); }
    }
    if (!this.floatingT10 && s.turnNumber >= 10) this.floatingT10 = this.lots.map(l => ({ ...l }));
  }
  row(end: GameState) {
    const clickEarly = (x: { src: string; turn?: number; gainTurn?: number }) => x.src === 'click' && (x.turn ?? x.gainTurn ?? 99) <= 6;
    return {
      cards: [...this.cards.values()].map(c => ({ ...c, out: c.out ?? null, inPlay: (c.out ?? end.turnNumber) - c.turn, cutSaved: r3(c.cutSaved), extraAccess: r3(c.extraAccess),
        creditsN: c.credits.reduce((n, x) => n + x.n, 0), creditsLeaf: r3(c.credits.reduce((n, x) => n + x.n * (Number.isFinite(x.at) ? x.at : 1), 0)), credits: undefined })),
      clickSpent: this.spent.filter(clickEarly).map(x => ({ g: x.gainTurn, s: x.spentTurn, on: x.on, m: r3(x.m) })),
      clickFloatT10: (this.floatingT10 ?? this.lots).filter(clickEarly).length,
      clickFloatEnd: this.lots.filter(clickEarly).length,
      marg: Object.fromEntries([...this.marg].filter(([t]) => t <= 12).map(([t, v]) => [t, r3(v)])),
    };
  }
}
function game(file: string, k: number, OUT: string) {
  const report = JSON.parse(readFileSync(join('tests/fixtures/human-games', file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t = new Track();
  let n = 0;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
    const b = gr.state;
    if (!gr.step()) break;
    t.step(b, b.activePlayer === 'runner' || b.activeRun ? (gr.last as A) : null, gr.state);
  }
  appendFileSync(OUT, JSON.stringify({ arm: 'beta', game: file, k, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, ...t.row(gr.state) }) + '\n');
}
function jeff(out: string) {
  const dir = 'tests/fixtures/human-games';
  for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const t = new Track();
    let err: string | null = null;
    try { for (const move of report.moves as A[]) { const b = s; s = executeAction(s, move); t.step(b, (move as { player?: string }).player === 'runner' || b.activePlayer === 'runner' ? move : null, s); } } catch (e) { err = String(e).slice(0, 120); }
    appendFileSync(out, JSON.stringify({ arm: 'jeff', game: file, winner: s.winner ?? null, turns: s.turnNumber, err, ...t.row(s) }) + '\n');
  }
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  if (shard === 0) jeff(outFile);
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(file, k, outFile); }
  }
} else {
  const a = process.argv.slice(2).filter(x => x !== '--');
  if (a[0] === 'jeff') jeff(a[3] ?? a[1]); else game(a[1], Number(a[2]), a[3]);
}
