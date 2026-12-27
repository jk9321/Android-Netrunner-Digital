/**
 * R-502 readiness reader, the same for both arms: r497/scripts/ready.ts check() with strength read (Umbrella's own against the ice's, Propeller's and
 * Revolver's counters by the ice). `loose`: a cheap trojan by Arissana counts on a facedown ice too. Titles are fine here: it reads this one deck.
 */
import { cardDef, hasKeyword } from '../../src/core';
import { breakerStrength, iceStrength, iceSubtypes } from '../../src/core/engine/ice';
import { onePool, rootAgendaOdds } from '../../src/ai/hiddenPool';
/* eslint-disable @typescript-eslint/no-explicit-any */
const title = (c: any): string => cardDef(c).title;
const cost = (t: string): number => ({ Umbrella: 3, Chromatophores: 1 } as any)[t] ?? 1;

export function check(s: any, id: string, loose = false): any {
  const v = s.corp.servers[id], prog = s.runner.rig.programs, all = [...prog, ...s.runner.rig.hardware];
  const hosted = (ice: any) => [...prog, ...(ice.hosted ?? [])].filter((c: any) => c.hostedOnId === ice.instanceId || (ice.hosted ?? []).includes(c));
  const grip = s.runner.grip.map((c: any) => c), has = (t: string) => all.some((c: any) => title(c) === t);
  const n = (list: any[], f: (c: any) => boolean) => list.filter(f).length;
  const chroma = (c: any) => title(c) === 'Chromatophores', other = (c: any) => hasKeyword(c, 'trojan') && !chroma(c);
  let C = n(grip, chroma), O = n(grip, other);
  let S = n(prog, (c: any) => title(c) === 'Self-modifying Code'), M = s.runner.heap.some(chroma) ? n(all, (c: any) => title(c) === 'Simulchip') : 0;
  const power = (t: string) => prog.filter((c: any) => title(c) === t).reduce((m: number, c: any) => m + (c.tokens?.power ?? 0), 0);
  let prop = power('Propeller'), rev = power('Revolver');
  let umb = has('Umbrella'), clicks = s.runner.clicks - 1, credits = s.runner.credits + (grip.some((c: any) => title(c) === 'Overclock') ? 5 : 0);
  let spend = 0; const prep: any[] = [], lacks: string[] = [], how: string[] = [];
  let needUmb = false, arissana = 1;
  const umbStr = (() => { const u = prog.find((c: any) => title(c) === 'Umbrella'); return u ? breakerStrength(s, u) : 5; })();
  for (const ice of [...v.ice].reverse()) {
    const known = ice.isRezzed || ice.runnerKnows, types: string[] = known ? iceSubtypes(ice, s) : [], on = hosted(ice), nm = (known ? '' : '?') + title(ice), str = known ? iceStrength(s, ice) : 0, fits = !known || str <= umbStr, subs = known ? ((cardDef(ice).text ?? '').match(/\[subroutine\]/g) ?? ['']).length : 0;
    if (fits && (on.some(chroma) || (known && types.includes('code gate') && on.some((c: any) => hasKeyword(c, 'trojan'))))) { needUmb = true; spend += 2; how.push(nm + ' hosted'); continue; }
    if (known && !cardDef(ice).text?.match(/[Ee]nd the run/)) { how.push(nm + ' no end'); continue; }
    if (known && types.includes('barrier') && prop >= Math.ceil(str / 2)) { prop -= Math.ceil(str / 2); how.push(nm + ' Propeller'); continue; }
    if (known && types.includes('sentry') && rev >= subs) { rev -= subs; how.push(nm + ' Revolver'); continue; }
    if (known && fits && types.includes('code gate') && O && clicks > 0) { O--; clicks--; needUmb = true; spend += 3; prep.push([ice.instanceId, 'other']); how.push(nm + ' trojan first'); continue; }
    if (known && fits && C && clicks > 0) { C--; clicks--; needUmb = true; spend += 3; prep.push([ice.instanceId, 'chroma']); how.push(nm + ' Chromatophores first'); continue; }
    if (fits && arissana && !s.activeRun && C) { arissana = 0; C--; needUmb = true; spend += 3; how.push(nm + ' Arissana Chromatophores'); continue; }
    if (fits && S) { S--; needUmb = true; spend += 5; how.push(nm + ' Self-modifying Code'); continue; }
    if (fits && M) { M--; needUmb = true; spend += 3; how.push(nm + ' Simulchip'); continue; }
    if (arissana && O && prop >= 2 && rev >= 1) { arissana = 0; O--; needUmb = true; spend += 3; how.push(nm + ' Arissana trojan, Propeller, Revolver'); continue; }
    if (fits && C && clicks > 0) { C--; clicks--; needUmb = true; spend += 3; prep.push([ice.instanceId, 'chroma']); how.push(nm + ' Chromatophores first'); continue; }
    if (loose && !known && arissana && O) { arissana = 0; O--; needUmb = true; spend += 3; how.push(nm + ' Arissana trojan, a guess'); continue; }
    lacks.push(nm);
  }
  let lackUmb = false;
  if (needUmb && !umb) { const g = grip.some((c: any) => title(c) === 'Umbrella'); if (g && clicks > 0) { clicks--; spend += cost('Umbrella'); prep.unshift([null, 'Umbrella']); umb = true; } else if (S) { S--; spend += 2 + cost('Umbrella'); how.push('Umbrella by Self-modifying Code'); } else lackUmb = true; }
  const root = v.root.filter((c: any) => !c.isRezzed); let odds = 0;
  try { const p = onePool(s, 'runner'); odds = Math.max(0, ...root.map((c: any) => rootAgendaOdds(s, p, c))); } catch { odds = -1; }
  const adv = Math.max(0, ...root.map((c: any) => c.advancementCounters ?? 0));
  return { lacks, lackUmb, short: Math.max(0, spend - credits), spare: clicks, spend, prep, how, adv, odds: +odds.toFixed(2), prize: adv > 0 || odds >= 0.5 };
}
