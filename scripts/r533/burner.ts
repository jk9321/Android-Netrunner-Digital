/**
 * R-538, a count: Emerald turns with Burner in hand and payable. The games are the recorded ones played again (srcbase = beta f5c2dbd1,
 * r533/record's jobs and seeds); each board is played on by srcnew (beta 1260259f), HQ and the unseen part of R&D reshuffled in every try, to
 * the end of the Corp's next turn: ours, Burner first, Burner first with an R&D run forced for each agenda on top.
 *   ARGS="from=58100000 per=22 tries=8" SHARD=0/256
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = async (t: string, ms: string[]) => {
  const out: any[] = [];
  for (const m of ms) out.push(await import(`${process.cwd()}/${t}/${m}.ts`)); // in turn: the core's index first
  return out;
};
const [C, A, D, P, L] = await load('srcbase', ['core/index', 'ai/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout']);
const [N, B, , , M, BP, HP, RR, SC, H] = await load('srcnew', ['core/index', 'ai/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'ai/breakPlans', 'ai/hiddenPool', 'ai/runnerReply', 'ai/subroutineCosts', 'core/engine/helpers']);
const arg = (n: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${n}=(\\S+)`))?.[1];
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), from = Number(arg('from')), per = Number(arg('per')), tries = Number(arg('tries') ?? 8);
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const runner = pool.find(d => d.id === 'std-the-emerald-tablet'), corps = pool.filter(d => d.side === 'corp');
const jobs = Array.from({ length: per }, (_, i) => i).flatMap(i => corps.map((c, ci) => ({ c, seed: from + i * 10000 + ci })));
const BURNER = '34085';
const agenda = (c: any) => !!c && N.cardDef(c).type_code === 'agenda';
const ledger = (s: any) => ({ r: s.runner.score, c: s.corp.score, cr: s.runner.credits, ccr: s.corp.credits, dead: s.winner === 'corp' && s.corp.score < 7 ? 1 : 0, win: s.winner ?? '' });

/** The known cost of getting in: every rezzed ice's cheapest break of all its subroutines, or null where one can't be broken. */
function known(s: any, server: string): number | null {
  let sum = 0;
  for (const ice of s.corp.servers[server].ice.filter((i: any) => i.isRezzed)) {
    const plan = BP.bestBreakPlan(s, ice, SC.plannedSubroutines(s, ice).length);
    if (!plan) return null;
    sum += plan.credits;
  }
  return sum;
}
function board(s: any) {
  const cost = 1, cr = s.runner.credits, ice = s.corp.servers.hq.ice, hq = known(s, 'hq'), rd = known(s, 'rd');
  const group = !ice.length ? 'A' : hq !== null && rd !== null && cr - cost >= hq + rd ? 'B' : 'C';
  return { group, cr, clicks: s.runner.clicks, hqIce: ice.length, hqRez: ice.filter((i: any) => i.isRezzed).map((i: any) => N.cardDef(i).title), rdIce: s.corp.servers.rd.ice.length, hqCost: hq, rdCost: rd, hq: s.corp.hq.length, ag: s.corp.hq.filter(agenda).length, odds: +HP.zoneAgendaOdds(s).hq.toFixed(3), score: [s.runner.score, s.corp.score], rig: s.runner.rig.programs.map((c: any) => N.cardDef(c).title) };
}
/** `s` with the cards of HQ and of R&D the Runner can't place dealt again among those slots, and the stack shuffled. */
function reshuffled(s0: any, memory: any, seed: number) {
  const s = structuredClone(s0);
  let h = seed >>> 0;
  const rnd = () => (h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 5; i++) rnd();
  const mix = (a: any[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // The cards the Runner surely knows in HQ stay, one copy a code and count (helpers.ts knownInHandMarked)
  const seen = new Set<string>();
  for (const e of H.knownInHandMarked(s, 'corp')) if (e.sure) { const c = s.corp.hq.find((x: any) => x.cardCode === e.code && !seen.has(x.instanceId)); if (c) seen.add(c.instanceId); }
  const free = new Set(RR.runnerUnknownSlots(s, memory).loose.map((c: any) => c.instanceId).filter((id: string) => !seen.has(id)));
  const cards = mix([...s.corp.hq, ...s.corp.rd].filter((c: any) => free.has(c.instanceId)));
  s.corp.hq = s.corp.hq.map((c: any) => (free.has(c.instanceId) ? cards.pop() : c));
  s.corp.rd = s.corp.rd.map((c: any) => (free.has(c.instanceId) ? cards.pop() : c));
  mix(s.runner.stack);
  s.id += `-b${seed}`;
  return s;
}
function play(st: any, memory: Map<string, string>, arm: 'own' | 'burn' | 'script') {
  let s = structuredClone(st);
  const T = s.turnNumber, rg: any = B.createAgent('runner', 'normal');
  for (const [a, b] of memory) rg.runnerContext().memory.set(a, b);
  if (arm !== 'own') s = N.executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: s.runner.grip.find((c: any) => c.cardCode === BURNER).instanceId });
  const seen = { burner: arm === 'own' ? 0 : 1, revealed: -1, top: 0, forced: 0, runs: [] as string[], stop: '' };
  const g: any = new M.GameRunner(s, { corp: B.createAgent('corp', 'normal'), runner: Object.assign(Object.create(rg), { chooseAction: (q: any) => {
    const p = N.activePrompt(q), mine = q.turnNumber === T && q.activePlayer === 'runner';
    if (arm === 'script' && mine && !p && !q.activeRun && q.runner.clicks > 0 && seen.top > seen.forced) {
      const run = N.getLegalActions(q, 'runner').find((a: any) => a.type === 'INITIATE_RUN' && a.targetServerId === 'rd');
      if (run) { seen.forced++; return run; }
    }
    const a = rg.chooseAction(q);
    if (mine && p?.source?.cardCode === BURNER && p.side === 'runner' && p.kind !== 'effect_cards' && a?.choice?.optionId === 'top' && agenda(N.findCardAnywhere(q, String(p.source.data?.cardId)))) seen.top++;
    if (mine && a?.type === 'PLAY_OPERATION_OR_EVENT' && N.findCardAnywhere(q, a.cardInstanceId)?.cardCode === BURNER) seen.burner = 1;
    return a;
  } }) });
  let last = s.activePlayer, n = 0, turn: any = null;
  if (s.activeRun) seen.runs.push(s.activeRun.server);
  while (!g.state.winner && n++ < 1500) {
    const b = g.state;
    if (!g.step()) break;
    const x = g.state;
    if (x.turnNumber === T && x.activePlayer === 'runner') {
      if (x.activeRun && !b.activeRun) seen.runs.push(x.activeRun.server);
      for (const l of x.log.slice(b.log.length)) {
        const m = /^Runner revealed (.*) from HQ \(Burner\)/.exec(l.message);
        if (m && seen.revealed < 0) seen.revealed = m[1].split(', ').length;
        if (seen.burner && seen.revealed < 0 && b.activeRun?.server === 'hq' && !seen.stop && (!x.activeRun || /run was ended|jack/i.test(l.message))) seen.stop = `${N.cardDef(N.findCardAnywhere(b, b.activeRun.encounter?.iceId) ?? b.corp.servers.hq.ice[0] ?? b.runner.identity).title}|${g.last?.type}|cr ${b.runner.credits}`;
      }
    }
    if (last === 'runner' && x.activePlayer === 'corp') turn ??= ledger(x);
    if (last === 'corp' && x.activePlayer === 'runner') break;
    last = x.activePlayer;
  }
  return { ...ledger(g.state), turn: turn ?? ledger(g.state), ...seen };
}
const probe = process.env.PROBE;
for (const { c, seed } of jobs.filter((_, i) => i % of === k)) {
  const rg = A.createAgent('runner', 'normal');
  const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, c, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: rg });
  const boards: any[] = [];
  let at = -1, turns = 0, n = 0;
  while (!g.state.winner && n++ < 6000) {
    const s = g.state;
    if (s.activePlayer === 'runner' && !C.activePrompt(s) && !s.activeRun && s.runner.clicks > 0 && C.actingSide(s) === 'runner' && at !== s.turnNumber) {
      const b = s.runner.grip.find((x: any) => x.cardCode === BURNER);
      if (b && C.getLegalActions(s, 'runner').some((a: any) => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === b.instanceId)) {
        at = s.turnNumber;
        rg.runnerContext().remember(s);
        boards.push({ s, memory: new Map(rg.runnerContext().memory), t: s.turnNumber, played: 0 });
      }
    }
    if (!g.step()) break;
    if (g.last?.type === 'PLAY_OPERATION_OR_EVENT' && at === s.turnNumber && C.findCardAnywhere(s, g.last.cardInstanceId)?.cardCode === BURNER) boards.at(-1).played = 1;
    if (s.activePlayer === 'corp' && g.state.activePlayer === 'runner') turns++;
  }
  console.log(JSON.stringify({ game: 1, seed, corp: c.id, T: g.state.turnNumber, winner: g.state.winner ?? '', score: [g.state.runner.score, g.state.corp.score], turns }));
  for (const b of boards) {
    const info = { board: 1, seed, corp: c.id, t: b.t, played: b.played, ...board(b.s) };
    console.log(JSON.stringify(info));
    if (info.group === 'C' || probe === 'boards') continue;
    for (let v = 0; v < tries; v++) {
      const st = reshuffled(b.s, b.memory, seed * 31 + b.t * 1009 + v);
      console.log(JSON.stringify({ try: 1, seed, t: b.t, group: info.group, v, ag: st.corp.hq.filter(agenda).length, own: play(st, b.memory, 'own'), burn: play(st, b.memory, 'burn'), script: play(st, b.memory, 'script') }));
    }
  }
}
