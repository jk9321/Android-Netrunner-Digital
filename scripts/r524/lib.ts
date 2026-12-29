/** Shared by R-524's count and fresh turns: the trees, the open lists, an agent's copy, a move in words. Measurement only. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const one = async (at: string) => {
  const m = (x: string) => import(`${process.cwd()}/${at}/${x}.ts`) as any;
  const A = await m('ai/index');
  const [C, D, P, L, RL, PR, HV, EV, CD] = await Promise.all(['core/index', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'ai/runner/runLine', 'ai/pricing', 'ai/handValues', 'ai/effectValues', 'ai/cards/index'].map(m));
  return { C, A, D, P, L, RL, PR, HV, EV, CD } as any;
};
export const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
export const T: Record<string, any> = { now: await one('srcnow'), loop: await one('srcloop'), flat: await one('srcflat') };
if (!(await import(`${process.cwd()}/srcflat/ai/runner/walkWorth.ts`) as any).flatArm.on) throw new Error('flat arm is off');
export const { C, D, P, L } = T.now;
export const hidden = (c: any) => !(c.isRezzed || c.faceUp || c.runnerKnows);
export const title = (c: any) => C.cardDef(c).title as string;
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const corps = pool.filter(d => d.side === 'corp'), runners = pool.filter(d => d.side === 'runner');
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const per = Number(arg('per') ?? 1), from = Number(arg('from'));
/** This shard's deals: every open Runner list against every open Corp list, `per` rounds of fresh seeds. */
export const deals: { runner: any; corp: any; seed: number }[] = Array.from({ length: per }, (_, i) => i).flatMap(i => runners.flatMap((runner, ri) => corps.map((corp, ci) => ({ runner, corp, seed: from + i * 10000 + ri * 100 + ci })))).filter((_, i) => i % of === k);
export const deal = (d: (typeof deals)[number]) => ({ ...C.createInitialGameState(D.deckGameSetup(d.seed, d.corp, d.runner)), stops: { corp: 'ai', runner: 'ai' } });
/** Agent `a` of the source game as tree X's own, with what it remembers. */
export const copy = (X: any, side: string, a: any) => {
  const c = X.A.createAgent(side, 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
export const words = (s: any, a: any): string => { const n = (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? title(c) : i; }; return !a ? '-' : [a.type, n(a.cardInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map(n).join('+'), a.choice?.optionId ? n(a.choice.optionId) : '', ...(a.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' '); };
/** Whether the agent of the side to act is asked for a play now, as GameRunner.step does (else a window it only passes or rezzes in). */
export const asked = (s: any): boolean => s.pendingPrompts.length > 0 || !s.priority || s.priority.holder === s.activePlayer;
export const say = (x: any) => console.log(JSON.stringify(x));
