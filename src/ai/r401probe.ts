// R-401 count-only probe (branch ai-rd-r401-count, never merges): calls, time and sampled callers of the three
// "cost to get through" owners, by deciding side. Off unless globalThis.R401 is set by scripts/rd-r401/count.ts.
type Row = { calls: number; ms: number; depth: number; callers: Record<string, number> };
type Probe = { off?: boolean; side: string; rows: Record<string, Row> };
export function probe<T>(name: string, f: () => T): T {
  const P = (globalThis as { R401?: Probe }).R401;
  if (!P || P.off) return f();
  const r = (P.rows[`${P.side}:${name}`] ??= { calls: 0, ms: 0, depth: 0, callers: {} });
  r.calls++;
  if (r.calls % 50 === 1) {
    const st = (new Error().stack ?? '').split('\n').slice(3, 8).map(l => l.trim().replace(/^at /, '').split(' ')[0]).join(' < ');
    r.callers[st] = (r.callers[st] ?? 0) + 1;
  }
  if (r.depth++) {
    try { return f(); } finally { r.depth--; }
  }
  const t = performance.now();
  try { return f(); } finally { r.ms += performance.now() - t; r.depth--; }
}
