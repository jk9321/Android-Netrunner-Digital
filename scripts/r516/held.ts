/** One reading of a spend for every arm: a piece put or used on an iced remote, sure or not (r506/brief.md). */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function heldCheck(t: any, b: any, m: any, s: any, power: (s: any) => number, KEPT: string[]): 'sure' | 'unsure' | null {
  if (m.player !== 'runner') return null;
  const run = b.activeRun?.server; let srv: string | undefined;
  if (m.type === 'INSTALL_CARD' && m.hostInstanceId) { const c = t.core.findCardAnywhere(b, m.cardInstanceId); if (c && t.core.hasKeyword(c, 'trojan')) srv = (Object.values(b.corp.servers) as any[]).find(v => v.ice.some((i: any) => i.instanceId === m.hostInstanceId))?.id; }
  if (run && m.type === 'USE_ABILITY' && (m.cardInstanceId === b.runner.identity.instanceId || KEPT.includes(t.core.findCardAnywhere(b, m.cardInstanceId)?.cardCode))) srv = run;
  if (run && power(s) < power(b)) srv = run;
  const v = srv && b.corp.servers[srv]; if (!v?.isRemote || !v.ice.length) return null;
  const hid = v.root.filter((c: any) => t.helpers.hiddenFromRunner(c));
  if (v.root.some((c: any) => !t.helpers.hiddenFromRunner(c) && t.core.cardDef(c).type_code === 'agenda') || hid.some((c: any) => c.advancementCounters > 0)) return 'sure';
  if (!hid.length) return v.root.length ? 'sure' : 'unsure';
  return t.pricing.asSide('runner', () => t.hand.inDecision(b, 'runner', () => { const p = t.hidden.onePool(b, 'runner'); return 1 - hid.reduce((n: number, c: any) => n * (1 - t.hidden.rootAgendaBelief(b, p, c)), 1); })) < 0.75 ? 'unsure' : 'sure';
}
