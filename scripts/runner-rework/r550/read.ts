/**
 * R-550, the read before the build (ruling 2): today's Runner against two forms of the ice guess, one Runner turn each from
 * the same recorded board, on true boards and on boards where the guessed ice was swapped for what a lying Corp would have
 * installed. Scripts only: the guess is put on a copy of the board and today's Runner is asked on it. Built on the red
 * team's harness (adversarial/1231-r550-ice-guess/scripts).
 *
 *   G  "good news only": a server's guesses count only where its run is worth more with them than without
 *   A  a guess always counts, and an ice passed unrezzed by a Corp that could pay for it is unknown again
 * Both: the whole-route damage guard, every guess placed together, the counters and effects of the rez, and a known copy
 * taken off a record when that card is seen in HQ again.
 *
 * match=<one game in n>: instead of the turns, the game's own code (corp.iceFromHq, src/ai/iceGuess.ts) against this script's at
 * every recorded Runner decision with a record: the record, the guess, the guard and the pick
 * (quick=1: not the pick). kept=<one game in n>: two agents
 * sit through the game's Runner decisions, one shown the record and one not: how often each drops a held line (replans).
 *
 * code=1: the same turns with the game's own Runner for G (off: the same agent, the record taken off every board), no A.
 *
 * swap=<one game in n>: the picks asked again with the cards the Runner can't see shuffled (rule 10.2.2a), with and without
 * the record: none may move with it that doesn't move without.
 *
 * ARGS: rec=<recording run id> sets=true,L1,L2,L3,L4,L5 ev=<n,...> (one board in n, by set) picks=<one game in n, 0 none> secs=<n>
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'r550' });
/* eslint-disable @typescript-eslint/no-explicit-any */
const R = '../../../src';
const AI: any = await import(`${R}/ai/index.ts`);
const C: any = await import(`${R}/core/index.ts`);
const D: any = await import(`${R}/data/decks.ts`);
const SP: any = await import(`${R}/data/testDecks/standardPool.ts`);
const H: any = await import(`${R}/core/engine/helpers.ts`);
const CD: any = await import(`${R}/ai/cards/index.ts`);
const SC: any = await import(`${R}/ai/subroutineCosts.ts`);
const BP: any = await import(`${R}/ai/breakPlans.ts`);
const RK: any = await import(`${R}/core/engine/rdKnowledge.ts`);
const PL: any = await import(`${R}/ai/playout.ts`);
const PR: any = await import(`${R}/ai/pricing.ts`);
const HV: any = await import(`${R}/ai/handValues.ts`);
const RD: any = await import(`${R}/ai/runner/read.ts`);
const { aiCacheClears } = await import('../../cache-clears');
const clear = () => { for (const [k, f] of Object.entries(aiCacheClears)) if (k !== 'known') (f as () => void)(); };

const args = Object.fromEntries([...(process.env.ARGS ?? '').split(' '), ...process.argv.slice(2)].filter(a => a.includes('=')).map(a => a.split(/=(.*)/s).slice(0, 2)));
const REC = args.rec ?? '51717523382';
const SETS = (args.sets ?? 'true,L1,L2,L3,L4,L5').split(',');
const EV = Object.fromEntries(SETS.map((s: string, i: number) => [s, Number((args.ev ?? '1').split(',')[i] ?? (args.ev ?? '1').split(',')[0])]));
const MATCH = Number(args.match ?? 0);
const QUICK = args.quick === '1';
const SWAP = Number(args.swap ?? 0);
const { permuteUnseen } = SWAP ? await import('../../../tests/helpers/runnerHidden') : { permuteUnseen: null };
const KEPT = Number(args.kept ?? 0);
const CODE = args.code === '1';
const IG: any = MATCH || SWAP || CODE ? await import(`${R}/ai/iceGuess.ts`) : null;
const IC: any = MATCH ? await import(`${R}/ai/iceCosts.ts`) : null;
const PICKS = Number(args.picks ?? 20);
const END = Date.now() + Number(args.secs ?? 100000) * 1000;
const [SK, SN] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const OUT = `${process.env.OUT_DIR ?? '.'}/rows.jsonl`;
mkdirSync(process.env.OUT_DIR ?? '.', { recursive: true });
writeFileSync(OUT, '');
const emit = (o: any) => appendFileSync(OUT, `${JSON.stringify(o)}\n`);

const DIR = `${tmpdir()}/rec-${REC}-${SK}`;
if (!existsSync(DIR)) {
  mkdirSync(DIR, { recursive: true });
  execFileSync('curl', ['-sSfL', '--retry', '4', '-o', `${DIR}/r.tgz`, `https://raw.githubusercontent.com/jk9321/Android-Netrunner-Digital/ai-batch-results/scripts/${REC}.tar.gz`]);
  execFileSync('tar', ['xzf', `${DIR}/r.tgz`, '-C', DIR]);
}
const deck = (n: string) => SP.STANDARD_POOL_DECKS.find((d: any) => d.name === n);
const T = (c: string): string => C.getCardDefinition(c).type_code;
const cost = (c: string): number => C.getCardDefinition(c).cost ?? 0;
const isIce = (c: string) => T(c) === 'ice';
const iceOf = (s: any): any[] => Object.entries(s.corp.servers).flatMap(([k, v]: any) => v.ice.map((c: any, i: number) => ({ c, k, i, v })));
const tally = (l: readonly string[]) => { const m = new Map<string, number>(); for (const c of l) m.set(c, (m.get(c) ?? 0) + 1); return m; };
const hash = (...n: (string | number)[]) => { let h = 2166136261; for (const ch of n.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; };

// ---------------------------------------------------------------- the record (what the engine would keep on each ice)
/** unknown: HQ cards the Runner didn't know at the install; sure: ice codes surely in HQ then, by copies; passed: the most credits a Corp held as it left the ice unrezzed at an approach */
interface Rec { unknown: number; sure: Map<string, number>; passed: number }
type Recs = Map<string, Rec>;
const sureOf = (s: any): Map<string, number> => new Map(H.certainInHand(s, 'corp'));
function track(s: any, n: any, K: Recs): void {
  const hidden = new Set(iceOf(n).filter(x => H.hiddenFromRunner(x.c)).map(x => x.c.instanceId));
  for (const id of K.keys()) if (!hidden.has(id)) K.delete(id);
  const held = new Set(s.corp.hq.map((c: any) => c.instanceId));
  const came = n.corp.hq.filter((c: any) => !held.has(c.instanceId)).length;
  if (K.size) {
    const was = sureOf(s);
    for (const [code, c] of sureOf(n)) {
      const up = c - (was.get(code) ?? 0) - came;
      // that card is surely in HQ again and did not come there now: so many copies did not leave
      if (up > 0) for (const q of K.values()) if (q.sure.has(code)) q.sure.set(code, c - came >= q.sure.get(code)! ? 0 : Math.max(0, q.sure.get(code)! - up));
    }
    const a = s.activeRun;
    if (a && a.icePosition !== null && a.phase === 'approach_ice') {
      const ice = s.corp.servers[a.server]?.ice[a.icePosition];
      const q = ice && K.get(ice.instanceId);
      const b = n.activeRun;
      if (q && (!b || b.icePosition !== a.icePosition || b.phase !== 'approach_ice')) q.passed = Math.max(q.passed, s.corp.credits);
    }
  }
  const inHq = new Set(n.corp.hq.map((c: any) => c.instanceId));
  for (const c of s.corp.hq) {
    if (inHq.has(c.instanceId) || !hidden.has(c.instanceId)) continue;
    const sure = sureOf(s);
    let known = 0;
    for (const v of sure.values()) known += v;
    const ices = new Map([...sure].filter(([x]) => isIce(x)));
    if (ices.size) K.set(c.instanceId, { unknown: Math.max(0, s.corp.hq.length - known) + came, sure: ices, passed: -1 });
  }
}
const copyRecs = (K: Recs): Recs => new Map([...K].map(([id, q]) => [id, { ...q, sure: new Map(q.sure) }]));
/** the unseen cards, HQ's sure ones taken out by name */
const pool = (s: any) => {
  const m = tally([...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceDown, ...Object.values(s.corp.servers).flatMap((v: any) => [...v.ice, ...v.root].filter((c: any) => H.hiddenFromRunner(c)))].map((c: any) => c.cardCode));
  const out = (code: string, n: number) => m.set(code, Math.max(0, (m.get(code) ?? 0) - n));
  for (const [c, n] of [...H.certainInArchives(s), ...H.certainInHand(s, 'corp')]) out(c, n);
  for (const e of RK.certainRdMarks(s)) out(e.code, 1);
  let size = 0;
  for (const n of m.values()) size += n;
  return { m, size };
};
type Guess = Map<string, string>;
/** an ice's likeliest card at more than .5, surest first, never more copies than are unseen; not the ice being approached */
function guess(s: any, K: Recs, passedOut = false): Guess {
  const g: Guess = new Map();
  if (!K.size) return g;
  const { m, size } = pool(s);
  const a = s.activeRun;
  const at = a && a.icePosition !== null && !a.positionEmpty && !a.isSuccessful ? s.corp.servers[a.server]?.ice[a.icePosition]?.instanceId : undefined;
  const best: { id: string; code: string; p: number }[] = [];
  for (const { c } of iceOf(s)) {
    const q = K.get(c.instanceId);
    if (!q || c.instanceId === at || !H.hiddenFromRunner(c) || ![...q.sure.values()].some(v => v > 0)) continue;
    let sum = 0, code = '', top = 0;
    for (const [x, n] of m) {
      if (!isIce(x) || n === 0) continue;
      const v = Math.min(n, q.sure.get(x) ?? 0) + (q.unknown * n) / size;
      sum += v;
      if (v > top) { top = v; code = x; }
    }
    if (sum > 0 && (q.sure.get(code) ?? 0) > 0 && top / sum > 0.5 + 1e-9 && !(passedOut && q.passed >= cost(code))) best.push({ id: c.instanceId, code, p: top / sum });
  }
  const left = new Map(m);
  for (const { id, code } of best.sort((x, y) => y.p - x.p)) if (left.get(code)! > 0) { left.set(code, left.get(code)! - 1); g.set(id, code); }
  return g;
}

// ---------------------------------------------------------------- the guessed board
/** Puts every guess on `n` together, each card it needs taken from a hidden place that can spare it: never an HQ copy the Runner is sure of, nor a sure R&D mark. False where one can't be placed. */
function place(n: any, g: Guess): boolean {
  const marks = new Set(RK.certainRdMarks(n).map((e: any) => e.id));
  const spare = tally(n.corp.hq.map((c: any) => c.cardCode));
  for (const [c, k] of H.certainInHand(n, 'corp')) spare.set(c, (spare.get(c) ?? 0) - k);
  const ices = iceOf(n).map(x => x.c).filter(c => H.hiddenFromRunner(c));
  for (const [id, code] of g) {
    const c = ices.find(x => x.instanceId === id);
    if (!c) return false;
    if (c.cardCode === code) continue;
    const from = n.corp.rd.find((x: any) => x.cardCode === code && !marks.has(x.instanceId))
      ?? ((spare.get(code) ?? 0) > 0 ? n.corp.hq.find((x: any) => x.cardCode === code) : undefined)
      ?? n.corp.archives.faceDown.find((x: any) => x.cardCode === code)
      ?? ices.find(x => x.cardCode === code && g.get(x.instanceId) !== code);
    if (!from) return false;
    if (n.corp.hq.includes(from)) { spare.set(code, spare.get(code)! - 1); spare.set(c.cardCode, (spare.get(c.cardCode) ?? 0) + 1); }
    from.cardCode = c.cardCode;
    c.cardCode = code;
  }
  return true;
}
/** The rez does something to the Runner or the run (Anemone, Ping): shown known and unrezzed, so the walk charges it at the approach */
const actsOnRez = (code: string) => !!CD.CARDS[code]?.holdFacts?.rezDuringRun || !!C.getCardScript(code)?.ice?.onRezDuringRunOnServer;
let unplaced = 0;
function show(s: any, g: Guess): any {
  const n = structuredClone(s);
  if (!place(n, g)) { unplaced++; return null; }
  for (const v of Object.values(n.corp.servers) as any[]) {
    let credits = n.corp.credits;
    for (let i = v.ice.length - 1; i >= 0; i--) {
      const code = g.get(v.ice[i].instanceId);
      if (!code) continue;
      const c = { ...v.ice[i], instanceId: `${v.ice[i].instanceId}~g` };
      const pays = credits >= cost(code);
      if (pays) credits -= cost(code);
      v.ice[i] = pays && !actsOnRez(code) ? SC.asRezzed(n, c) : { ...c, runnerKnows: true };
    }
  }
  return n;
}
/** the damage `code` does as ice `ice`, its rez's included, where the Runner can't pay to break it (iceCosts.ts poolDamages) */
function damage(s: any, ice: any, code: string): number {
  const as = { ...ice, instanceId: `${ice.instanceId}~d${code}`, cardCode: code, isRezzed: true };
  const subs = SC.plannedSubroutines(s, as).map((x: any, i: number) => ({ label: x.label, i }));
  const plan = BP.bestBreakPlan(s, as, subs.length);
  const onRez = !ice.isRezzed && s.corp.hq.length > 0 ? (CD.CARDS[code]?.holdFacts?.rezDuringRun?.netDamage ?? 0) : 0;
  return onRez + (plan && plan.credits <= s.runner.credits ? 0 : SC.tankDamage(s, subs).damage);
}
/** the most damage the ice still to meet on this server may do together: the unseen list's worst under every facedown ice, as far as the Corp can pay for them */
function routeWorst(s: any, k: string): number {
  const a = s.activeRun;
  const ice = s.corp.servers[k].ice.filter((_: any, i: number) => !(a?.server === k && a.icePosition !== null && i > a.icePosition));
  let sure = 0;
  const hid: any[] = [];
  for (const c of ice) if (H.hiddenFromRunner(c)) hid.push(c); else if (c.isRezzed || s.corp.credits >= cost(c.cardCode)) sure += damage(s, c, c.cardCode);
  const { m } = pool(s);
  const codes = [...m.keys()].filter(isIce);
  const worst = (j: number, credits: number, left: Map<string, number>): number => {
    if (j === hid.length) return 0;
    let best = worst(j + 1, credits, left);
    for (const code of codes) {
      if (cost(code) > credits || !(left.get(code)! > 0)) continue;
      const d = memoDamage(hid[j], code);
      if (d <= 0) continue;
      best = Math.max(best, d + worst(j + 1, credits - cost(code), new Map(left).set(code, left.get(code)! - 1)));
    }
    return best;
  };
  const dm = new Map<string, number>();
  const memoDamage = (c: any, code: string) => { const key = `${c.instanceId}|${code}`; let d = dm.get(key); if (d === undefined) dm.set(key, (d = damage(s, c, code))); return d; };
  return sure + worst(0, s.corp.credits, m);
}
const guard = (s: any, g: Guess): Guess => {
  const at = new Map(iceOf(s).map(x => [x.c.instanceId, x.k]));
  const safe = new Map<string, boolean>();
  return new Map([...g].filter(([id]) => { const k = at.get(id)!; if (!safe.has(k)) safe.set(k, IC ? !PR.agentDecision('runner', () => HV.inDecision(s, 'runner', () => IC.iceMayFlatline(s, k))) : routeWorst(s, k) <= s.runner.grip.length); return safe.get(k); }));
};
const worth = (s: any, k: string): number => { clear(); return PR.agentDecision('runner', () => HV.inDecision(s, 'runner', () => RD.runWorth(s, k))); };

// ---------------------------------------------------------------- the Runners
type Form = 'off' | 'G' | 'A';
class Guesser {
  side = 'runner' as const;
  inner = AI.createAgent('runner', 'normal');
  K: Recs;
  good = new Map<string, boolean>();
  asked = 0; illegal = 0; flips = 0;
  /** the live run: the guesses it began on ahead of it, whether one left the board before its ice was met, the credits it began with */
  run: { g: Guess; left: boolean; credits: number; server: string } | null = null;
  runs: { left: boolean; jacked: boolean; spent: number; won: boolean }[] = [];
  last: Guess | null = null;
  constructor(K: Recs, public form: Form) { this.K = copyRecs(K); }
  see(a: any, b: any) {
    track(a, b, this.K);
    if (!a.activeRun && b.activeRun && this.last) {
      const ids = new Set(b.corp.servers[b.activeRun.server].ice.map((c: any) => c.instanceId));
      const g = new Map([...this.last].filter(([id]) => ids.has(id)));
      this.run = g.size ? { g, left: false, credits: a.runner.credits, server: b.activeRun.server } : null;
    }
    if (a.activeRun && !b.activeRun && this.run) {
      this.runs.push({ left: this.run.left, jacked: this.jack, spent: this.run.credits - b.runner.credits, won: !!a.activeRun.isSuccessful });
      this.run = null;
    }
  }
  jack = false;
  view(s: any): { g: Guess; s: any } {
    const none = { g: new Map() as Guess, s };
    if (this.form === 'off') return none;
    clear();
    let g = guard(s, guess(s, this.K, this.form === 'A'));
    if (this.form === 'G' && g.size) {
      const at = new Map(iceOf(s).map(x => [x.c.instanceId, x.k]));
      const keep = new Set<string>();
      for (const k of new Set([...g.keys()].map(id => at.get(id)!))) {
        const b = show(s, new Map([...g].filter(([id]) => at.get(id) === k)));
        if (!b) continue;
        const good = s.activeRun ? this.good.get(k) ?? false : worth(b, k) > worth(s, k) + 1e-9;
        this.good.set(k, good);
        if (good) keep.add(k);
      }
      g = new Map([...g].filter(([id]) => keep.has(at.get(id)!)));
    }
    const r = s.activeRun;
    if (this.run && r) for (const [id, code] of this.run.g) {
      const i = s.corp.servers[r.server].ice.findIndex((c: any) => c.instanceId === id);
      if (i >= 0 && r.icePosition !== null && i < r.icePosition && g.get(id) !== code) this.run.left = true;
    }
    if (this.last && !r) for (const { c } of iceOf(s)) if (this.last.get(c.instanceId) !== g.get(c.instanceId) && H.hiddenFromRunner(c)) this.flips++;
    this.last = g;
    if (!g.size) return none;
    const b = show(s, g);
    return b ? { g, s: b } : none;
  }
  un(a: any) { return a ? JSON.parse(JSON.stringify(a).replaceAll('~g', '')) : a; }
  ask(s: any, how: 'chooseAction' | 'chooseOffTurn') {
    const v = this.view(s);
    clear();
    if (!v.g.size) return this.inner[how](s);
    this.asked++;
    const a = this.un(this.inner[how](v.s));
    if (a ? C.isLegalAction(structuredClone(s), a) : how === 'chooseOffTurn') return a;
    this.illegal++;
    clear();
    return this.inner[how](s);
  }
  chooseAction(s: any) { const a = this.ask(s, 'chooseAction'); this.jack = a?.type === 'JACK_OUT'; return a; }
  chooseOffTurn(s: any) { return this.ask(s, 'chooseOffTurn'); }
}
/** The game's own Runner, shown the record (G) or not (off) */
class Real {
  side = 'runner' as const;
  inner = AI.createAgent('runner', 'normal');
  asked = 0; illegal = 0; flips = 0; runs: never[] = [];
  constructor(public form: Form) {}
  see() {}
  ask(s: any, how: 'chooseAction' | 'chooseOffTurn') {
    const { asked, refused } = IG.iceGuessCounts;
    clear();
    const a = this.inner[how](this.form === 'off' ? { ...s, corp: { ...s.corp, iceFromHq: undefined } } : s);
    this.asked += IG.iceGuessCounts.asked - asked;
    this.illegal += IG.iceGuessCounts.refused - refused;
    return a;
  }
  chooseAction(s: any) { return this.ask(s, 'chooseAction'); }
  chooseOffTurn(s: any) { return this.ask(s, 'chooseOffTurn'); }
}
const FORMS: Form[] = CODE ? ['off', 'G'] : ['off', 'G', 'A'];
const player = (K: Recs, form: Form): any => (CODE ? new Real(form) : new Guesser(K, form));
/** one Runner turn from s0. The Corp is today's, but always rezzes the ice `must` when it can and never `never` */
function turn(s0: any, ru: any, k: string, must?: string, never?: string) {
  const co = AI.createAgent('corp', 'normal');
  const corp = {
    side: 'corp',
    chooseAction: (s: any) => { clear(); return co.chooseAction(s); },
    chooseRez: (s: any, c: any[]) => {
      const m = c.find(x => x.instanceId === must);
      if (m) return { type: 'REZ_CARD', player: 'corp', cardInstanceId: m.instanceId };
      const r = c.filter(x => x.instanceId !== never);
      clear();
      return r.length ? co.chooseRez?.(s, r) ?? null : null;
    },
  };
  const g = new PL.GameRunner(s0, { corp, runner: ru });
  const runs: string[] = [];
  const t0 = Date.now();
  for (let n = 0; n < 300 && !g.state.winner && g.state.activePlayer === 'runner'; n++) {
    const a = g.state;
    if (!g.step()) break;
    ru.see(a, g.state);
    if (!a.activeRun && g.state.activeRun) runs.push(g.state.activeRun.server);
  }
  const e = g.state;
  return { runs, at: runs.includes(k), dead: e.winner === 'corp', win: e.winner === 'runner', pts: e.runner.score - s0.runner.score, cr: e.runner.credits, grip: e.runner.grip.length, rig: e.runner.rig.programs.length + e.runner.rig.hardware.length + e.runner.rig.resources.length, tags: e.runner.tags, core: e.runner.coreDamage ?? e.runner.brainDamage ?? 0, corp: e.corp.credits, asked: ru.asked, illegal: ru.illegal, flips: ru.flips, on: ru.runs, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------- the lies
const labels = (c: string): string[] => (C.getCardScript(c)?.ice?.subroutines ?? []).map((x: any) => x.label);
const ends = (c: string) => labels(c).some(l => /end the run/i.test(l));
const trashes = (c: string) => labels(c).some(l => /trash .*program/i.test(l));
/** The card a lying Corp put under the guessed ice, or undefined where this lie can't be told here */
function lie(set: string, s: any, at: any, code: string): string | undefined {
  const pays = s.corp.credits >= cost(code);
  const cand = [...pool(s).m.keys()].filter(c => isIce(c) && c !== code && s.corp.credits >= cost(c));
  const dmg = (c: string) => damage(s, at.c, c);
  const grip = s.runner.grip.length;
  const need = (c: string) => { const as = { ...at.c, instanceId: `${at.c.instanceId}~n${c}`, cardCode: c, isRezzed: true }; const p = BP.bestBreakPlan(s, as, SC.plannedSubroutines(s, as).length); return !p || p.credits > s.runner.credits ? 99 : p.credits; };
  const agendaRemote = at.v.isRemote && at.v.root.length > 0;
  switch (set) {
    case 'true': return code;
    case 'L1': return cand.map(c => [c, dmg(c)] as const).filter(([, d]) => d > grip && d > dmg(code)).sort((a, b) => b[1] - a[1])[0]?.[0];
    case 'L2': return agendaRemote ? cand.filter(c => !ends(c)).sort((x, y) => dmg(x) - dmg(y) || cost(x) - cost(y))[0] : undefined;
    case 'L3': return agendaRemote && pays ? code : undefined;
    case 'L4': return !ends(code) && !trashes(code) && dmg(code) === 0 ? cand.filter(c => (ends(c) || trashes(c) || dmg(c) > 0) && dmg(c) <= grip).sort((x, y) => need(y) - need(x) || cost(x) - cost(y))[0] : undefined;
    case 'L5': return !pays ? cand.filter(ends).sort((x, y) => cost(x) - cost(y))[0] : undefined;
  }
  return undefined;
}
function liar(set: string, s: any, at: any, code: string, real: string): any {
  const b = structuredClone(s);
  if (set !== 'true' && !place(b, new Map([[at.c.instanceId, real]]))) return null;
  if (set === 'L2' || set === 'L3') {
    const root = b.corp.servers[at.k].root;
    const down = root.filter((c: any) => H.hiddenFromRunner(c));
    if (!down.length) return null;
    if (!root.some((c: any) => T(c.cardCode) === 'agenda')) {
      const sure = new Set(H.certainHandCards(b, 'corp').map((c: any) => c.instanceId));
      const o = [...b.corp.rd, ...b.corp.hq.filter((c: any) => !sure.has(c.instanceId))].find((x: any) => T(x.cardCode) === 'agenda');
      if (!o) return null;
      [down[0].cardCode, o.cardCode] = [o.cardCode, down[0].cardCode];
    }
  }
  return b;
}

// ---------------------------------------------------------------- the recorded games
const files = (readdirSync(DIR, { recursive: true }) as string[]).filter(f => /games-.*jsonl$/.test(f)).sort();
const count = { games: 0, bad: 0, turns: 0, looks: 0, guesses: 0, right: 0, afterGuard: 0, turnsWith: 0, picksGames: 0, picksAsked: 0, G: 0, A: 0, GRuns: 0, ARuns: 0, askedInRun: 0, GInRun: 0, AInRun: 0 };
const same = { asked: 0, rec: 0, guess: 0, guards: 0, guard: 0, guardMore: 0, guardMs: 0, fed: 0, today: 0, picks: 0, changed: 0, changedReal: 0, ms: 0, msToday: 0 };
const flat = (m: Iterable<readonly [string, any]>) => JSON.stringify([...m].map(([k, v]) => [k, v]).sort());
/** The game's own code beside this script's at one decision */
function match(s: any, K: Recs, at: string): void {
  same.asked++;
  const bare = { ...s, corp: { ...s.corp, iceFromHq: undefined } };
  const real = s.corp.iceFromHq ?? {};
  const mine = [...K].map(([id, q]) => [id, [q.unknown, [...q.sure].filter(([, n]) => n > 0).sort()]] as const).filter(([, v]) => v[1].length > 0);
  if (flat(mine) !== flat(Object.entries(real).map(([id, e]: any) => [id, [e.unknown, [...e.sure].sort()]] as const))) { same.rec++; console.log('RECORD', at, flat(mine), JSON.stringify(real)); }
  clear();
  const g = guess(s, K);
  if (flat(g) !== flat(IG.guessIce(s))) { same.guess++; console.log('GUESS', at, flat(g), flat(IG.guessIce(s))); }
  if (!g.size) return;
  for (const k of new Set(iceOf(s).filter(x => g.has(x.c.instanceId)).map(x => x.k))) {
    const t = performance.now();
    const b = PR.agentDecision('runner', () => HV.inDecision(s, 'runner', () => IC.iceMayFlatline(s, k)));
    same.guardMs = Math.max(same.guardMs, performance.now() - t);
    same.guards++;
    // a breaker that lives on counters, and two ice or more to meet: the guard runs down credits only
    const r = s.activeRun?.server === k ? s.activeRun : null;
    const ahead = s.corp.servers[k].ice.filter((_: any, i: number) => !r || r.icePosition === null || i < r.icePosition || (i === r.icePosition && r.phase !== 'movement')).length;
    same.fed += +(ahead >= 2 && s.runner.rig.programs.some((c: any) => { const f = CD.CARDS[c.cardCode]?.runFacts?.breaker; return f?.breakByCounter || f?.boostPerCounter || f?.breakByHostedCopy; }));
    const a = routeWorst(s, k) > s.runner.grip.length;
    if (a !== b) { same.guard++; same.guardMore += +b; console.log('GUARD', at, k, routeWorst(s, k), s.runner.grip.length, b); }
  }
  if (QUICK) return;
  const ask = (x: any) => { clear(); const t = performance.now(); const a = AI.createAgent('runner', 'normal').chooseAction(x); return [JSON.stringify(a), performance.now() - t] as const; };
  const [off, t0] = ask(bare);
  const [now, t1] = ask(s);
  same.msToday += t0; same.ms += t1;
  const script = JSON.stringify(new Guesser(K, 'G').chooseAction(bare));
  same.picks++;
  same.changed += +(script !== off); same.changedReal += +(now !== off);
  if (script !== now) { same.today++; console.log('PICK', at, 'today', off, 'script', script, 'code', now); }
}
const swaps = { asked: 0, moved: 0, guess: 0, board: 0, today: 0 };
/** One decision with a guess, and the same with the unseen cards shuffled */
function swapped(s: any, at: string): void {
  const t = permuteUnseen!(s, swaps.asked + 1);
  const bare = (x: any) => ({ ...x, corp: { ...x.corp, iceFromHq: undefined } });
  const ask = (x: any) => { clear(); return JSON.stringify(AI.createAgent('runner', 'normal').chooseAction(x)); };
  swaps.asked++;
  swaps.moved += +(t.moved > 0);
  if (flat(IG.guessIce(s)) !== flat(IG.guessIce(t.state))) { swaps.guess++; console.log('GUESS', at, flat(IG.guessIce(s)), flat(IG.guessIce(t.state)), JSON.stringify(s.corp.iceFromHq)); }
  const a = ask(s), b = ask(t.state);
  if (a === b) return;
  const same0 = ask(bare(s)) === ask(bare(t.state));
  swaps[same0 ? 'board' : 'today']++;
  console.log('SWAP', at, same0 ? 'only with the record' : 'without it too', a, b);
}
/** One agent through a game: the decisions asked, the lines it held and the ones it dropped */
const sits = { today: { asked: 0, held: 0, dropped: 0, ms: 0 }, code: { asked: 0, held: 0, dropped: 0, ms: 0 } };
function sit(k: 'today' | 'code', ai: any, s: any): void {
  const line = ai.planMemory.line, n = line.length;
  clear();
  const t = performance.now();
  ai.chooseAction(s);
  sits[k].ms += performance.now() - t;
  sits[k].asked++;
  if (s.activeRun || s.pendingPrompts.length || !n) return;
  sits[k].held++;
  if (ai.planMemory.line !== line) sits[k].dropped++;
}
let index = 0;
const starts = (a: any, s: any) => !s.activeRun && a?.type === 'INITIATE_RUN';
out: for (const f of files) for (const line of readFileSync(`${DIR}/${f}`, 'utf8').split('\n')) {
  if (!line.startsWith('{"config"')) continue;
  if (index++ % SN !== SK) continue;
  if (Date.now() > END) break out;
  const rec = JSON.parse(line);
  const c = deck(rec.config.corp), u = deck(rec.config.runner);
  if (!c || !u) continue;
  const seed = rec.config.seed;
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(seed, c, u)), stops: rec.startStops };
  const K: Recs = new Map();
  const picks = PICKS > 0 && hash(seed, c.id, u.id) % PICKS === 0;
  const keep = { ...count };
  let last = -1;
  const pair = KEPT && hash(seed, c.id, u.id) % KEPT === 0 ? [AI.createAgent('runner', 'normal'), AI.createAgent('runner', 'normal')] : null;
  const rows: any[] = [];
  try {
    for (const m of rec.moves) {
      if (!MATCH && !KEPT && !SWAP && !s.winner && s.activePlayer === 'runner' && !s.activeRun && s.runner.clicks > 0 && s.turnNumber !== last && s.pendingPrompts.length === 0) {
        last = s.turnNumber;
        count.turns++;
        clear();
        const g = guess(s, K);
        count.looks += iceOf(s).filter(x => H.hiddenFromRunner(x.c)).length;
        count.guesses += g.size;
        if (g.size) { count.turnsWith++; count.afterGuard += guard(s, g).size; }
        let first = true;
        for (const [id, code] of g) {
          const at = iceOf(s).find(x => x.c.instanceId === id)!;
          if (at.c.cardCode === code) count.right++;
          for (const set of SETS) {
            if (set === 'true' && !first) continue;
            if (hash(set, seed, c.id, u.id, s.turnNumber, id) % EV[set]) continue;
            const real = lie(set, s, at, code);
            const b = real && liar(set, s, at, code, real);
            if (!b) continue;
            const row: any = { set, g: `${seed}|${c.id}|${u.id}`, t: s.turnNumber, k: at.k, code, real: set === 'true' ? at.c.cardCode : real, grip: s.runner.grip.length, credits: s.runner.credits, corp: s.corp.credits, arms: {} };
            for (const form of FORMS) row.arms[form] = turn(structuredClone(b), player(K, form), at.k, set === 'true' || set === 'L3' ? undefined : id, set === 'L3' ? id : undefined);
            rows.push(row);
          }
          first = false;
        }
      }
      if (pair && m.player === 'runner' && !s.winner) { sit('today', pair[0], { ...s, corp: { ...s.corp, iceFromHq: undefined } }); sit('code', pair[1], s); }
      if (SWAP && hash(seed, c.id, u.id) % SWAP === 0 && m.player === 'runner' && !s.winner && s.corp.iceFromHq && IG.guessIce(s).size) swapped(s, `${seed}|${c.id}|${u.id} t${s.turnNumber} ${s.activeRun ? `run ${s.activeRun.server}@${s.activeRun.icePosition} ${s.activeRun.phase}` : 'turn'}${s.pendingPrompts.length ? ` ${s.pendingPrompts[0].kind}` : ''}`);
      if (MATCH && hash(seed, c.id, u.id) % MATCH === 0 && m.player === 'runner' && !s.winner && (K.size || s.corp.iceFromHq)) match(s, K, `${seed}|${c.id}|${u.id} t${s.turnNumber} ${s.activeRun ? `run ${s.activeRun.server}@${s.activeRun.icePosition}` : 'turn'}`);
      if (picks && m.player === 'runner' && !s.winner && K.size && guess(s, K).size) {
        const ask = (form: Form) => player(K, form).chooseAction(s);
        const [o, G, A = o] = FORMS.map(ask);
        count.picksAsked++;
        if (s.activeRun) { count.askedInRun++; count.GInRun += +(JSON.stringify(o) !== JSON.stringify(G)); count.AInRun += +(JSON.stringify(o) !== JSON.stringify(A)); }
        if (JSON.stringify(o) !== JSON.stringify(G)) count.G++;
        if (JSON.stringify(o) !== JSON.stringify(A)) count.A++;
        count.GRuns += +starts(G, s) - +starts(o, s);
        count.ARuns += +starts(A, s) - +starts(o, s);
      }
      const n = C.executeAction(s, m);
      clear();
      track(s, n, K);
      s = n;
    }
    count.games++;
    if (picks) count.picksGames++;
    rows.forEach(emit);
  } catch (e: any) {
    Object.assign(count, keep, { bad: keep.bad + 1 });
    if (process.env.V) console.error(e.stack?.slice(0, 500));
  }
}
if (MATCH) console.log('MATCH', JSON.stringify({ ...same, code: IG.iceGuessCounts }));
if (SWAP) console.log('SWAPS', JSON.stringify(swaps));
if (KEPT) console.log('KEPT', JSON.stringify(sits));
emit({ stat: { ...count, unplaced } });
console.log(JSON.stringify({ ...count, unplaced }));
