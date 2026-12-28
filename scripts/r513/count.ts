/**
 * Beta plays open Standard games, both sides. At every Runner prompt answered outside a run on its own turn, with a click left, where
 * an answer puts a card it names into the rig or the grip (a search, an install, its host step): each different answer is settled on
 * the Runner's own view (its next question, a host mostly, tried both ways too), and the best run from that board this turn is priced
 * by the Runner's own ranking, also after a click to install the card found. A hit: another answer's board with its best run is worth
 * more than the pick's with its own, and its run is worth more. Hits, and the answer with the best run where that is `gap` better, are played on beside the pick, `seeds` id variants, to the end of the
 * Corp's next turn. One line a prompt, one a game. Measurement only.
 *   ARGS="from=50400000 per=2 seeds=8 [gap=1] [lists=umbrella,esa] [deals=seed,seed]" | ARGS="boards=b168,b72 seeds=8"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '50400000')), per = Number(arg('per', '2')), seeds = Number(arg('seeds', '8')), max = Number(arg('max', '1000000')), only = arg('boards', '');
const gap = Number(arg('gap', '1')), lists = arg('lists', ''), picked = arg('deals', '');
const [C, A, L, D, P, R, Pr, H, Ev, Rd, Vw, Rp, O, K, W] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/runnerAI', 'ai/pricing', 'ai/handValues', 'ai/evaluate', 'ai/runner/read', 'ai/runner/prompt', 'ai/runnerReply', 'ai/promptOutcome', 'ai/cards', 'ai/prompts'].map(m => import(`../../src/${m}`))) as any[];
const j = (x: any) => JSON.stringify(x), r2 = (x: number) => Math.round(x * 100) / 100;
const titled = (s: any) => (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; };
const say = (s: any, a: any) => { const n = titled(s); return [...(a.choice?.cardInstanceIds ?? []).map(n), a.choice?.optionId ? n(a.choice.optionId) : '', ...(a.trashFirst ?? a.choice?.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' ') || (a.type === 'RESOLVE_PROMPT' ? 'none' : a.type); };
const copy = (side: string, a: any) => {
  const c = A.createAgent(side, 'normal');
  for (const k of Object.keys(a ?? {})) {
    if (typeof a[k] === 'function') continue;
    try {
      const v = structuredClone(a[k]), d = Object.getOwnPropertyDescriptor(c, k), pr = c[k] && typeof c[k] === 'object' ? Object.getPrototypeOf(c[k]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[k] = v; else Object.assign(c[k], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const owned = (s: any) => new Set([...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map((c: any) => c.instanceId));
const free = (s: any) => s.activePlayer === 'runner' && !s.winner && !s.activeRun;
const named = (s: any, a: any) => [...(a.choice?.cardInstanceIds ?? []), C.activePrompt(s)?.source?.data?.cardId].filter(x => typeof x === 'string');

/** What the Runner's searches cost it at `s`, or null: no such prompt. `t`: the deciding agent, not asked yet. */
function look(s: any, t: any) {
  const p = C.activePrompt(s);
  if (!p || p.side !== 'runner' || !('source' in p) || !free(s) || s.runner.clicks < 1) return null;
  t.remember(s);
  const memory = new Map(t.memory);
  const view = Vw.honestPromptView(s, { view: t.ownView(s), slots: (x: any) => Rp.runnerUnknownSlots(x, memory) }).view;
  const roll = new R.HeuristicRunnerAI({ planner: false });
  roll.memory = new Map(memory as any);
  const had = owned(view);
  return Pr.asSide('runner', () => H.inDecision(view, 'runner', () => {
    // The different answers, copies of a card and equal options once
    const answers = (x: any) => { const seen = new Map<string, any>(); for (const a of W.promptAnswers(x, 'runner')) { const k = a.choice?.optionId ?? say(x, a); if (!seen.has(k)) seen.set(k, a); } return [...seen.values()]; };
    const first = answers(view).map(a => ({ a, x: O.simulate(view, a) })).filter(o => o.x);
    if (first.length < 2) return null;
    const settle = (x: any) => { for (let i = 0; i < 6 && x && free(x) && C.activePrompt(x); i++) { const q = C.activePrompt(x); x = O.simulate(x, W.answerPrompt(x, q.side, memory)); } return x; };
    const bestRun = (x: any) => {
      let best = { w: 0, at: '-' };
      if (!free(x) || x.runner.clicks < 1 || C.activePrompt(x)) return best;
      const before = Ev.evaluate(x, 'runner'), legal = C.getLegalActions(x, 'runner');
      roll.freeActions.start(x, x.runner.clicks); roll.b1 = new WeakMap();
      const runs = legal.filter((a: any) => a.type === 'INITIATE_RUN'), rows = Rd.rankRunRows(x, runs.map((a: any) => ({ server: a.targetServerId, options: { memory } })));
      runs.forEach((a: any, i: number) => { const w = roll.onBoard(rows[i], x, before); if (w > best.w) best = { w, at: a.targetServerId }; });
      for (const a of legal) if (a.type === 'PLAY_OPERATION_OR_EVENT' && K.CARDS[C.findCardAnywhere(x, a.cardInstanceId)?.cardCode]?.run) { const w = roll.scoreMain(x, a, before); if (w > best.w) best = { w, at: titled(x)(a.cardInstanceId)! }; }
      return best;
    };
    /** A settled board with its best run, now or after a click that installs what the answer brought into the grip. */
    const worth = (x: any) => {
      const e = Ev.evaluate(x, 'runner'), now = bestRun(x);
      let best = { v: e + now.w, e, run: now.w, at: now.at, via: '' };
      if (free(x) && x.runner.clicks > 1) {
        const got = new Set(x.runner.grip.filter((c: any) => !had.has(c.instanceId)).map((c: any) => c.instanceId));
        const plays = C.getLegalActions(x, 'runner').filter((a: any) => a.type === 'INSTALL_CARD' && got.has(a.cardInstanceId)).slice(0, 8);
        for (const a of plays) { const y = settle(O.simulate(x, a)); if (!y || !free(y)) continue; const g = Ev.evaluate(y, 'runner'), r = bestRun(y); if (r.w > 0 && g + r.w > best.v) best = { v: g + r.w, e: g, run: r.w, at: r.at, via: 'install ' + (a.hostInstanceId ? '@' + titled(x)(a.hostInstanceId) : '') }; }
      }
      return best;
    };
    let brings = false;
    const leaves: any[] = [];
    for (const { a, x } of first) {
      const q = C.activePrompt(x), next = q && q.side === 'runner' && free(x) && q.source?.instanceId === p.source.instanceId ? answers(x) : [];
      const ends = next.length > 1 && next.length <= 12 ? next.map(b => ({ line: [a, b], x: O.simulate(x, b), say: `${say(view, a)} > ${say(x, b)}` })) : [{ line: [a], x, say: say(view, a) }];
      for (const l of ends) {
        const y = settle(l.x);
        if (!y) continue;
        const mine = owned(y);
        if (l.line.some((b, i) => named(i ? x : view, b).some(id => mine.has(id) && !had.has(id)))) brings = true;
        leaves.push({ ...l, y });
      }
    }
    if (!brings || leaves.length < 2) return null;
    for (const l of leaves) Object.assign(l, worth(l.y));
    return { p, view, leaves, settleOwn: (a: any) => {
      // The pick's own line: its first answer, and its own answer to the next question
      const x = O.simulate(view, a); if (!x) return null;
      const q = C.activePrompt(x), b = q && q.side === 'runner' && free(x) && q.source?.instanceId === p.source.instanceId ? W.answerPrompt(x, 'runner', memory) : null;
      const line = b ? [a, b] : [a];
      const hit = leaves.find(l => j(l.line) === j(line)) ?? leaves.find(l => l.say === (b ? `${say(view, a)} > ${say(x, b)}` : say(view, a)));
      if (hit) return hit;
      const y = settle(b ? O.simulate(x, b) : x);
      return y ? { line, y, say: say(view, a), ...worth(y) } : null;
    } };
  }));
}
/** The rest of this turn and the Corp's next one, from `line` on. */
function play(s0: any, line: any[], agents: any, v: number) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const t = st.turnNumber, g: any = new L.GameRunner(st, { corp: copy('corp', agents.corp), runner: copy('runner', agents.runner) });
  for (const a of line) { if (!C.isLegalAction(g.state, a)) return null; g.apply(a); }
  let own = true, steps = 0;
  const o: any = { pts: 0, ag: 0, cp: 0, win: 0, dead: 0, runs: 0, ok: 0 };
  while (!g.state.winner && steps++ < 1500) {
    const b = g.state; if (!g.step()) break; const x = g.state;
    if (own && (x.winner || x.activePlayer !== 'runner')) { own = false; o.pts = x.runner.score - st.runner.score; o.ag = x.runner.scoreArea.length - st.runner.scoreArea.length; o.runs = b.runsThisTurn.length; o.ok = b.runsThisTurn.filter((r: any) => r.successful).length; }
    else if (!own && x.activePlayer === 'runner' && x.turnNumber > t) break;
  }
  o.cp = g.state.corp.score - st.corp.score; o.win = +(g.state.winner === 'runner'); o.dead = +(g.state.winner === 'corp' && g.state.corp.score < 7);
  return o;
}
const mean = (l: any[]) => Object.fromEntries(Object.keys(l[0]).map(k => [k, r2(l.reduce((n, o) => n + o[k], 0) / l.length)]));
/** One prompt: `pick` is what the agent answered. */
function row(s: any, seen: any, pick: any, before: any, note: any) {
  const own = Pr.asSide('runner', () => H.inDecision(seen.view, 'runner', () => seen.settleOwn(pick)));
  if (!own) return null;
  const alt = seen.leaves.reduce((a: any, b: any) => (b.v > a.v ? b : a)), run = seen.leaves.reduce((a: any, b: any) => (b.run > a.run ? b : a));
  const show = (l: any) => ({ say: l.say, v: r2(l.v), e: r2(l.e), run: r2(l.run), at: l.at, via: l.via });
  const hit = alt.v > own.v + 0.01 && alt.run > own.run + 0.01, big = run.run >= own.run + gap;
  const out: any = { prompt: 1, ...note, t: s.turnNumber, clicks: s.runner.clicks, cr: s.runner.credits, src: C.cardDef({ cardCode: seen.p.source.cardCode }).title, step: seen.p.source.step, n: seen.leaves.length, own: show(own), alt: show(alt), topRun: show(run), hit: +hit, runMore: +(run.run > own.run + 0.01) };
  if (hit || big) {
    const a: any[] = [], b: any[] = [], c: any[] = [], also = big && run !== alt;
    for (let v = 0; v < seeds; v++) {
      const x = play(s, [pick], before, v), y = hit ? play(s, alt.line, before, v) : x, z = also ? play(s, run.line, before, v) : y;
      if (x && y && z) { a.push(x); b.push(y); c.push(z); }
    }
    Object.assign(out, { played: a.length }, a.length ? { was: mean(a), ...(hit ? { now: mean(b) } : {}), ...(big ? { top: mean(c) } : {}) } : {});
  }
  return out;
}
if (only) {
  for (const b of only.split(',')) {
    const s = JSON.parse(readFileSync(new URL(`./${b}.json`, import.meta.url), 'utf8')), t = A.createAgent('runner', 'normal');
    const seen: any = look(structuredClone(s), t), pick = A.createAgent('runner', 'normal').chooseAction(structuredClone(s));
    for (const l of [...seen.leaves].sort((x, y) => y.v - x.v).slice(0, 8)) console.log(j({ leaf: l.say, v: r2(l.v), e: r2(l.e), run: r2(l.run), at: l.at, via: l.via }));
    console.log(j(row(s, seen, pick, {}, { board: b })));
  }
} else {
  const open = (P.STANDARD_POOL_DECKS as any[]).filter(d => !P.STANDARD_HELD_BACK.includes(d.id));
  const deals = open.filter(d => d.side === 'corp').flatMap(corp => open.filter(d => d.side === 'runner' && (!lists || lists.split(',').some(x => d.id.includes(x)))).flatMap(runner => Array.from({ length: per }, () => ({ corp, runner }))));
  const stride = [101, 103, 107].find(p => deals.length % p !== 0)!;
  const places = picked ? picked.split(',').map(x => Number(x) - from) : deals.map((_, i) => (i * stride) % deals.length);
  for (let i = shard, done = 0; i < places.length && done < max; i += shards, done++) {
    const at = places[i], { corp, runner } = deals[at], seed = from + at;
    const a: any = { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') };
    const g: any = { game: 1, seed, corp: corp.id, runner: runner.id, prompts: 0, hits: 0, err: 0, ms: 0 };
    let chain = '';
    const watched = new Proxy(a.runner, { get: (t: any, fn: string) => (fn !== 'chooseAction' ? (typeof t[fn] === 'function' ? t[fn].bind(t) : t[fn]) : (s: any) => {
      const p = C.activePrompt(s), same = p && chain === p.source?.instanceId; // the same card's next question: tried with the first
      chain = p?.source?.instanceId ?? '';
      const t0 = performance.now();
      let seen: any = null, before: any;
      if (p && !same && free(s)) try { before = { corp: copy('corp', a.corp), runner: copy('runner', t) }; seen = look(structuredClone(s), copy('runner', t)); } catch (e: any) { g.err++; g.msg = String(e.stack).slice(0, 300); }
      g.ms += performance.now() - t0;
      const pick = t.chooseAction(s);
      if (seen) { const t1 = performance.now(); try { const o = row(s, seen, pick, before, { seed, corp: corp.id, runner: runner.id }); if (o) { g.prompts++; g.hits += o.hit; console.log(j(o)); } } catch (e: any) { g.err++; g.msg = String(e.stack).slice(0, 300); } g.ms += performance.now() - t1; }
      return pick;
    }) });
    const x = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: a.corp, runner: watched });
    const t0 = performance.now();
    for (let m = 0; m < 20000 && !x.state.winner && x.step(); m++);
    g.turns = x.state.turnNumber; g.win = x.state.winner; g.all = Math.round(performance.now() - t0); g.ms = Math.round(g.ms);
    console.log(j(g));
  }
}
