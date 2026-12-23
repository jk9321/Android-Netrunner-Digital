import { GameAction, GameState, activePrompt, cardDef, executeAction, getLegalActions, findCardAnywhere } from '../../src/core';
import { iceSubroutines } from '../../src/core/engine/ice';
import { bestBreakPlan, runBudget } from '../../src/ai/breakPlans';
export const T = (s: GameState, id: string) => { const c = findCardAnywhere(s, id); return c ? cardDef(c).title : id; };
export const enc = (s: GameState) => { const r = s.activeRun as any; if (!r?.encounter || r.icePosition == null) return undefined; return (s.corp.servers as any)[r.server].ice[r.icePosition]; };
export const canBreak = (s: GameState, ice: any): number | null => { const n = iceSubroutines(s, ice).length; if (!n) return 0; const p = bestBreakPlan(s, ice, n); return p && p.credits <= runBudget(s) ? p.credits : null; };
/** in-run answers from an encounter: every line of up to `depth` install abilities (identity, SMC, Simulchip) that makes a full affordable break */
export function reach(s0: GameState, depth = 2, only?: RegExp): { line: string[]; acts: GameAction[]; left: number; state: GameState; uses?: number }[] {
  const ice0 = enc(s0); if (!ice0) return [];
  const out: { line: string[]; acts: GameAction[]; left: number; state: GameState; uses?: number }[] = [];
  const start = s0.runner.credits;
  const go = (s: GameState, line: string[], acts: GameAction[], d: number) => {
    const ice = enc(s); if (!ice || ice.instanceId !== ice0.instanceId) return;
    if (line.length) { const c = canBreak(s, ice); if (c !== null) { out.push({ line, acts, left: runBudget(s) - c, state: s, uses: acts.filter(x => x.type === 'USE_ABILITY').length } as any); return; } }
    if (!d) return;
    const seen = new Set<string>();
    for (const a of getLegalActions(s, 'runner') as any[]) {
      if (a.type !== 'USE_ABILITY') continue;
      const src = T(s, a.cardInstanceId);
      if (!/Arissana|Self-modifying|Simulchip/.test(src) || (only && !only.test(src)) || seen.has(src)) continue;
      seen.add(src);
      const follow = (st: GameState, l: string[], ac: GameAction[], k: number) => {
        const p = activePrompt(st) as any;
        if (!p) return go(st, l, ac, d - 1);
        if (p.side !== 'runner' || k > 6) return;
        const sn = new Set<string>();
        for (const x of getLegalActions(st, 'runner') as any[]) {
          if (x.type !== 'RESOLVE_PROMPT') continue;
          const c = x.choice; let lab = '';
          if (c.kind === 'effect_cards') { if (!c.cardInstanceIds?.length) continue; lab = c.cardInstanceIds.map((i: string) => T(st, i)).join('+') + (c.trashFirst?.length ? ' trashing ' + c.trashFirst.map((i: string) => T(st, i)).join('+') : ''); }
          else if (c.kind === 'effect_choice') { const o = p.options.find((o: any) => o.id === c.optionId); const isIce = p.options.some((o: any) => o.id === ice0.instanceId); if (isIce && c.optionId !== ice0.instanceId) continue; lab = isIce ? 'on this ice' : String(o?.label ?? c.optionId); }
          else continue;
          if (sn.has(lab)) continue; sn.add(lab);
          let n: GameState; try { n = executeAction(st, x); } catch { continue; }
          follow(n, [...l, lab], [...ac, x], k + 1);
        }
      };
      let n: GameState; try { n = executeAction(s, a); } catch { continue; }
      follow(n, [...line, src], [...acts, a], 0);
    }
  };
  go(s0, [], [], depth);
  return out.sort((a, b) => (a as any).uses - (b as any).uses || b.left - a.left);
}
