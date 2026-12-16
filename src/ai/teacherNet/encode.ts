/**
 * Teacher net inputs (N1, teacher-run/net-step0.md): a fixed-length vector from a Corp-view board snapshot
 * (snapshot.ts), the same function in training (scripts/teacher-net/features.ts) and in play, so both encode alike.
 * Card-level, no card codes as inputs: each card enters by its printed properties (getCardDefinition), pooled by zone.
 * Hidden information: the snapshot holds only what the Corp sees; a Runner installed card that is facedown (flag 0)
 * enters as an unknown card (count only), never by its code (RULE-HIDDEN-INFO).
 */
import { getCardDefinition, getCardScript } from '../../core';
import type { Snapshot } from './snapshot';

type Card = Snapshot['corp']['hq'][number];

const kw = (code: string) => (getCardDefinition(code).keywords ?? '').toLowerCase();
/** The ice's printed subroutines, as its card script lists them. */
const subs = (code: string) => getCardScript(code)?.ice?.subroutines?.length ?? 0;
const isType = (code: string | null, t: string) => code != null && getCardDefinition(code).type_code === t;

/** Ice on one server: count, rezzed, printed strength sum (rezzed), subroutines (rezzed), ETR-free count, unrezzed rez cost. */
function iceOf(ice: Card[]) {
  let rez = 0, str = 0, sub = 0, unrezCost = 0, bar = 0, cg = 0, sen = 0;
  for (const [code, up] of ice) {
    if (!code) continue;
    const d = getCardDefinition(code);
    if (up) {
      rez++;
      str += d.strength ?? 0;
      sub += subs(code);
    } else unrezCost += d.cost ?? 0;
    const k = kw(code);
    if (k.includes('barrier')) bar++;
    if (k.includes('code gate')) cg++;
    if (k.includes('sentry')) sen++;
  }
  return { n: ice.length, rez, str, sub, unrezCost, bar, cg, sen };
}

/** Ice the Runner's known breakers can't break by kind (an AI breaker covers every kind): a count. */
function uncovered(ice: Card[], brk: Record<string, number>) {
  if (brk.ai) return 0;
  let n = 0;
  for (const [code] of ice) {
    if (!code) continue;
    const k = kw(code);
    if ((k.includes('barrier') && !brk.fracter) || (k.includes('code gate') && !brk.decoder) || (k.includes('sentry') && !brk.killer)) n++;
  }
  return n;
}

/** A pool of Corp cards by type, agenda points and advancement. */
function corpPool(cards: Card[]) {
  const by = { agenda: 0, asset: 0, upgrade: 0, ice: 0, operation: 0, unknown: 0 };
  let pts = 0;
  for (const [code] of cards) {
    if (!code) {
      by.unknown++;
      continue;
    }
    const d = getCardDefinition(code);
    if (d.type_code in by) by[d.type_code as keyof typeof by]++;
    if (d.type_code === 'agenda') pts += d.agenda_points ?? 0;
  }
  return { n: cards.length, ...by, pts };
}

const pts = (codes: string[]) => codes.reduce((s, c) => s + (getCardDefinition(c).agenda_points ?? 0), 0);

/** The input vector's names, in order (fixed; filled by the first encode). */
export const TEACHER_NET_INPUTS: string[] = [];

export function encodeSnapshot(b: Snapshot): number[] {
  const v: number[] = [];
  const push = (name: string, x: number | boolean) => {
    if (TEACHER_NET_INPUTS.length < v.length + 1) TEACHER_NET_INPUTS.push(name);
    v.push(typeof x === 'boolean' ? (x ? 1 : 0) : Number.isFinite(x) ? x : 0);
  };
  const c = b.corp, r = b.runner;
  const rig = [...r.programs, ...r.hardware, ...r.resources];
  const known = rig.filter(x => x[1] && x[0]).map(x => x[0] as string);
  const brk: Record<string, number> = { fracter: 0, decoder: 0, killer: 0, ai: 0 };
  for (const code of known) {
    if (!isType(code, 'program')) continue;
    const k = kw(code);
    if (!k.includes('icebreaker')) continue;
    if (k.includes('fracter')) brk.fracter++;
    else if (k.includes('decoder')) brk.decoder++;
    else if (k.includes('killer')) brk.killer++;
    else if (/\bai\b/.test(k)) brk.ai++;
  }
  push('turn', b.turn);
  push('corpWon', b.winner === 'corp');
  push('runnerWon', b.winner === 'runner');
  push('c_credits', c.credits);
  push('c_clicks', c.clicks);
  push('c_score', c.score);
  push('c_badPub', c.badPub);
  push('c_rd', c.rd);
  push('c_scoredN', c.scored.length);
  for (const [name, cards] of [['hq', c.hq], ['archUp', c.archivesUp], ['archDown', c.archivesDown]] as const) {
    const p = corpPool(cards as Card[]);
    for (const [k, x] of Object.entries(p)) push(`${name}_${k}`, x);
  }
  // Centrals: ice and root upgrades
  for (const id of ['hq', 'rd', 'archives']) {
    const sv = c.servers[id] ?? { ice: [], root: [] };
    for (const [k, x] of Object.entries(iceOf(sv.ice))) push(`${id}_ice_${k}`, x);
    push(`${id}_uncovered`, uncovered(sv.ice, brk));
    push(`${id}_upg`, sv.root.length);
    push(`${id}_upgRez`, sv.root.filter(x => x[1]).length);
  }
  // Remotes, pooled
  let remotes = 0, iced = 0, iceN = 0, iceRez = 0, iceStr = 0, iceSub = 0, iceUnrezCost = 0;
  let agUncovered = 0, agMaxPts = 0, agReadyPts = 0;
  let agN = 0, agAdv = 0, agPts = 0, agReady = 0, agLeft = 0, agIcedN = 0, agBareN = 0, agIceMax = 0;
  let assetUp = 0, assetDown = 0, upgUp = 0, upgDown = 0, advNonAgenda = 0, tokens = 0;
  for (const [id, sv] of Object.entries(c.servers)) {
    if (id === 'hq' || id === 'rd' || id === 'archives') continue;
    remotes++;
    const ic = iceOf(sv.ice);
    if (ic.n) iced++;
    iceN += ic.n;
    iceRez += ic.rez;
    iceStr += ic.str;
    iceSub += ic.sub;
    iceUnrezCost += ic.unrezCost;
    for (const [code, up, adv, tok] of sv.root) {
      tokens += Object.values(tok ?? {}).reduce((s, x) => s + x, 0);
      if (!code) continue;
      const d = getCardDefinition(code);
      if (d.type_code === 'agenda') {
        agN++;
        agAdv += adv;
        agPts += d.agenda_points ?? 0;
        const need = (d.advancement_cost ?? 0) - adv;
        if (need <= 0) agReady++;
        agLeft += Math.max(0, need);
        agUncovered += uncovered(sv.ice, brk);
        agMaxPts = Math.max(agMaxPts, d.agenda_points ?? 0);
        if (need <= 0) agReadyPts += d.agenda_points ?? 0;
        if (ic.n) agIcedN++;
        else agBareN++;
        agIceMax = Math.max(agIceMax, ic.n);
      } else {
        if (adv) advNonAgenda++;
        if (d.type_code === 'asset') up ? assetUp++ : assetDown++;
        if (d.type_code === 'upgrade') up ? upgUp++ : upgDown++;
      }
    }
  }
  const remote = { remotes, iced, iceN, iceRez, iceStr, iceSub, iceUnrezCost, agN, agAdv, agPts, agReady, agLeft, agIcedN, agBareN, agIceMax, agUncovered, agMaxPts, agReadyPts, assetUp, assetDown, upgUp, upgDown, advNonAgenda, tokens };
  for (const [k, x] of Object.entries(remote)) push(`rem_${k}`, x);
  // Runner (public): money, score, rig by kind; facedown installed cards count as unknown
  push('r_credits', r.credits);
  push('r_clicks', r.clicks);
  push('r_score', r.score);
  push('r_tags', r.tags);
  push('r_core', r.coreDamage);
  push('r_grip', r.grip);
  push('r_stack', r.stack);
  push('r_heap', r.heap.length);
  push('r_mu', r.mu);
  push('r_scoredPts', pts(r.scored));
  push('c_scoredPts', pts(c.scored));
  push('r_rigFacedown', rig.length - known.length);
  push('r_programs', r.programs.filter(x => x[1]).length);
  push('r_hardware', r.hardware.filter(x => x[1]).length);
  push('r_resources', r.resources.filter(x => x[1]).length);
  for (const [k, x] of Object.entries(brk)) push(`r_brk_${k}`, x);
  push('r_rigTokens', rig.reduce((s, x) => s + Object.values(x[3] ?? {}).reduce((a, y) => a + y, 0), 0));
  return v;
}

const LINE_TYPES = ['INSTALL_CARD', 'REZ_CARD', 'DRAW_CARD', 'GAIN_CREDIT', 'PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'ADVANCE_CARD', 'TRASH_RESOURCE', 'SCORE_AGENDA', 'PURGE_VIRUS'];
/** The line's own inputs (its actions are known in play as in the log): actions by type, installs into a new remote. */
export const TEACHER_NET_LINE_INPUTS = [...LINE_TYPES.map(t => `line_${t}`), 'line_newRemote', 'line_len'];
export function encodeLine(actions: readonly { type: string; asNewRemote?: boolean }[]): number[] {
  return [...LINE_TYPES.map(t => actions.filter(a => a.type === t).length), actions.filter(a => a.asNewRemote).length, actions.length];
}
