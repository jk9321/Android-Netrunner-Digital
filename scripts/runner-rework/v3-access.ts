/**
 * R-C1 V3 section 1, the count (brief netrunner-ai/runner-rework/briefs/rc1-v3-access-on-end-board.md rev 1: section 1,
 * its Rev 1 section, which wins, and bar 1; the red team adversarial/2026-11-30-rc1-v3/findings.md): for every access in
 * a run the deciding Runner started on the walk's price, the price the run counted for that card against what the Runner
 * did at the access. Measurement only: src is read, never patched (a copy of it is).
 *
 * Two module graphs (RULE-SCRIPT-RULES: the tree that plays the source game is never asked):
 *   source  this checkout's src, unchanged: it plays the deals (the pools' Normal agents) and is never asked.
 *   eval    a copy of src with hooks that call a global the script sets (unset, each line does what it did) and exports
 *           only: runs.ts trashNet and stealWorth exported, trashNet's parts recorded (the worth, the slide, the cost,
 *           the credits that can pay, the tags and their price); the engine's accessCard (core/engine/actions/run.ts)
 *           hands the board at each access and the card, after the access's log line. Every price is asked of it, and
 *           each step of a game that is in a run (or begins or ends one) is played again on it with the access hook set
 *           (the engine is deterministic, the RNG is in the state; `replay:mismatch` counts a step whose replay is not the
 *           game's), so the AI's own simulations never reach the hook. The forced runs below play on it.
 *
 * The run's price (asked at the run's choice, on the board the ranking asked: the board before INITIATE_RUN, or for a run
 * event or a card's run (Red Team, Conduit: a card with a `run` entry) the board before the card was played or used,
 * in the deciding Runner's pricing (its side, pricing.ts asSide, and its frame, handValues.ts inDecision) and its view,
 * turnPlanner.ts runnerDecisionView): the walk (runner/runLine.ts runLine with the ranking's options: memory, wary, Chain
 * Reaction's success bonus; a run event's runEventOptions) and its best line's end board, rebuilt as walkWorth.ts endParts
 * builds it (the pool, tags, clicks, the rig less the cards the line used up, the Corp's credits; the purse: pool, run-only
 * credits, clicks) and checked against the line's breach (`planCheck:mismatch`). On that board, per card priced by name:
 *   trash  trashNet (a rezzed root card; an unrezzed one the Runner remembers, not a known trap)
 *   steal  stealTax (a faceup agenda, a remembered agenda, Archives' faceup agendas; an unseen agenda in any zone: the
 *          server's unseen tax, stealTax with no card). The steal unit (Rev 1 M6): the price is not 0 (> 0, or null:
 *          cannot be paid), or the agenda accessed has an additional cost (an unseen one's own cost the tax could not know)
 * `byDesign` (Rev 1 M2 (i)): a card the run could not price by name (an unrezzed root card it had not seen, a card from
 * HQ or R&D, a root card installed during the run): priced by the odds (serverWorth's flat 1, or nothing for HQ and R&D),
 * counted and never read one by one, outside the unit's denominator.
 *
 * The access: what the engine offered (the access_trash prompt's trash cost, the steal-cost prompt) and what the Runner
 * took. Trash taken: the basic trash paid, or an access ability used on it (`alt`, Carnivore). Stolen: the steal-cost
 * prompt's answer, else in the score area when the run ends (no cost, or one that cannot be paid).
 *   (i)  priced, then declined: trash priced > 0 and not taken; steal priced payable and not stolen
 *   (ii) not priced, then taken: trash priced 0 and taken; steal priced unpayable (null) and stolen
 * Each hit gets one class, the first that moves its sign back (B: the access board, the prompt's, else the hook's):
 *   f        the card's rez state changed between the run's choice and the access (F109; Corp side, parked)
 *   noSteal  the run under way can no longer steal or trash (Ansel 1.0's flag: the walk's line had no such mark)
 *   aHidden  (trash) the view's guess for a facedown card in the root moved the card's worth (rule 10.2.2a; by design)
 *   g        one purse, several accesses (Rev 1 S4): a breach whose priced cards' costs together are more than the purse
 *            (a hit (i) there). On V3's code (its S4 hooks applied) the plan's price of each root card is the one purse's,
 *            as serverWorth spent it (the trashes it took, the steal taxes in order), and no hit is classed g: one that is
 *            left falls to the classes below
 *   a1:<short|long>:<rez|corp|root>  the purse moved with a board change the plan could not know (Rev 1 M3): trashNet or
 *            stealTax on the plan's board with B's purse agrees with the access. The shortfall and the kept-back share
 *            (outsidePrice's credits) are recorded (V8's evidence)
 *   a1:board:<rez|corp|breach|root|rig>  the purse is not the cause, the board moved: an ice rezzed, the Corp's credits,
 *            a root card this breach trashed first, a new root card, a card of the rig lost (the price at B agrees)
 *   a2       the purse moved with no board change: the Runner's own spend departs from its line (never excused; read)
 *   aHidden  a steal whose agenda's own additional cost the unseen tax could not know (Méliès City Luxury Line)
 *   b        the slide (Rev 1 S1: predicted 0 on the walk path, the board's credits are the end board's pool; a hit here is
 *            a script fault): trashNet on the plan's board with B's credits and the plan's purse agrees
 *   c:click  the tag after the trash with the run's click taken twice (Rev 1 S2): trashNet on the plan's board with the
 *            click put back agrees
 *   c        the tag term otherwise (runFacts.trashedByRunner)
 *   payer    the cost charged on the pool's slide where run-only credits pay first (Rev 1 S3): the worth less the slide of
 *            only the pool's part, in spendCredits' order, agrees
 *   d        a trash that sets off a card (R-14i): René "Loup" Arcemont (the Runner's identity), Aggressive Trendsetting,
 *            Epiphany Analytica (the Corp's); five records read before any verdict
 *   e        the access decision's own terms: trashNet at B agrees with the run's price, the answer differs (prompts.ts
 *            scoreOutcome per answer recorded: the score, the evaluate)
 *   offer    trashNet at B says the trash can be paid and the engine offered none (or the reverse)
 *   other    the board moved and none of the above moves the sign (read)
 * Unexplained (each read, bar 1: 0 after reading): a2, b, offer, other.
 * Denominators, set before the count (Rev 1 S5 (i)), per pool and unit: `priced`, and per class `exposed:<class>`: a the
 * purse differs; g a breach with two or more cards priced by name and > 0 (per breach: `breach:g`); c a priced trash with
 * a trashedByRunner fact; payer the plan's purse has a fund (credits that vanish as the run ends); hosted (R-146's, noted)
 * the purse has hosted or stealth credits; d a trigger card on the board; f every priced trash.
 * `misprice:<class>`: the summed misprice in credits (Rev 1 S5 (iv)): a trash's |price - realized| (realized: trashNet at
 * B when taken, else 0), a steal's worth (stealWorth on the plan's board). `costly`: a hit that costs a steal of an
 * agenda or at least the run's whole worth, each read board by board (S5 (iii)).
 *
 * Forced runs (Rev 1 M2 (ii), no selection): at a seeded sample of the deciding Runner's main decisions (FORCE_EVERY), its
 * ranking is asked on the eval tree (a copy of the playing Runner); each run within CONTEND_GAP of the pick's score
 * (the pick's own server left out) is played on a copy, from the run's click to its end, by copies of the playing agents,
 * and its accesses are judged the same way (unit `<pool>:forced:*`).
 * Pools: batch g1, NRDB g1 (b4/deals-*.json) and human (tests/fixtures/human-games: the recorded moves replayed; the AI
 * Runner asked on a copy at each of its decisions, so it remembers what it saw, and its answer at an access prompt is the
 * answer counted; the run's price is asked at the recorded run's click).
 *
 * Also counted: R-75's record (trashes per accessed trashable asset: an asset with a trash cost accessed outside Archives),
 * the runs without a price (`runs:other`: a run a card began; `runs:noBreach`: the line did not breach).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/v3-access.ts -- POOL=batch,nrdb,human
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/runner-rework/v3-access.ts
 *   sum: node scripts/runner-rework/v3-access-sum.mjs <dir of shard .txt files>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
/** Every FORCE_EVERY-th main decision of the deciding Runner (seeded by the deal) has its contending runs forced; 0: none. */
const FORCE_EVERY = Number(process.env.FORCE_EVERY ?? 4);
const FORCE_STEPS = Number(process.env.FORCE_STEPS ?? 600);
/** Samples kept per class and shard; every unexplained and costly hit up to UNEXPLAINED. */
const SAMPLES = Number(process.env.SAMPLES ?? 6);
const UNEXPLAINED = Number(process.env.UNEXPLAINED ?? 40);
const root = process.env.TROOT ?? join(tmpdir(), `v3-access-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

/**
 * A patch: the file, then one or more [at, to] forms, the first that matches once applied (W2's runs.ts, then V3's: the
 * count runs on both). `optional`: none matching is no error (V3's hooks, absent on W2's code); APPLIED names those that took.
 */
type Patch = { file: string; forms: [at: string, to: string][]; optional?: string };
const APPLIED = new Set<string>();
const tnRecord = (fields: string) => `(globalThis as any).__v3tn?.({ ${fields} });`;
const EVAL_PATCHES: Patch[] = [
  // The access hook, after the access's log line (the card is known to the Runner); set only while a step is replayed
  {
    file: 'core/engine/actions/run.ts',
    forms: [["  addLog(state, 'runner', `Runner accessed ${def.title}.`, card.cardCode, 'access', secret);", "  addLog(state, 'runner', `Runner accessed ${def.title}.`, card.cardCode, 'access', secret);\n  (globalThis as any).__v3acc?.(state, card, where);"]],
  },
  // Exports, and a record of trashNet's parts handed to a global (unset: nothing)
  { file: 'ai/runs.ts', forms: [['function stealWorth(state: GameState, points: number, deny: number): number {', 'export function stealWorth(state: GameState, points: number, deny: number): number {']] },
  { file: 'ai/runs.ts', forms: [['function trashNet(state: GameState, card: CardInstance, serverId: string, at?: BreachPurse): number {', 'export function trashNet(state: GameState, card: CardInstance, serverId: string, at?: BreachPurse): number {']] },
  {
    file: 'ai/runs.ts',
    forms: [
      ['  const { left: purse, pool } = at ? purseCredits(state, at, card) : accessCredits(state, serverId, card);', `  const { left: purse, pool } = at ? purseCredits(state, at, card) : accessCredits(state, serverId, card);\n  ${tnRecord('cost, purse, pool')}`],
      // V3: the purse branch is purseTrash
      ['  const { slide, after } = purseSpend(at, cost, only);', `  const { slide, after } = purseSpend(at, cost, only);\n  ${tnRecord('cost, purse, pool: at.pool')}`],
    ],
  },
  {
    file: 'ai/runs.ts',
    forms: [
      ["  const net = corpCardValue(card, state, 'runner', true) - creditCost(state, cost);\n  const hit = runFactsOf(card.cardCode)?.trashedByRunner;\n  if (!hit || (hit.rezzed && !card.isRezzed) || !meets(state, hit.when)) return Math.max(0, net);\n  // The pool pays what the other credits that can pay a trash do not (spendCredits pays those first); the ice took its part first\n  const left = pool - Math.max(0, cost - Math.max(0, purse - pool));\n  const tag = memo(state, `tagAfterTrash:${left}`, () => tagCost({ ...state, runner: { ...state.runner, credits: left } }));\n  return Math.max(0, net - hit.tags * tag);\n}\n\nfunction serverWorth", "  const net = corpCardValue(card, state, 'runner', true) - creditCost(state, cost);\n  " + tnRecord("cost, purse, pool, net, worth: corpCardValue(card, state, 'runner', true), slide: creditCost(state, cost)") + "\n  const hit = runFactsOf(card.cardCode)?.trashedByRunner;\n  if (!hit || (hit.rezzed && !card.isRezzed) || !meets(state, hit.when)) return Math.max(0, net);\n  // The pool pays what the other credits that can pay a trash do not (spendCredits pays those first); the ice took its part first\n  const left = pool - Math.max(0, cost - Math.max(0, purse - pool));\n  const tag = memo(state, `tagAfterTrash:${left}`, () => tagCost({ ...state, runner: { ...state.runner, credits: left } }));\n  " + tnRecord('cost, purse, pool, net, worth: net + creditCost(state, cost), slide: creditCost(state, cost), tags: hit.tags, tag') + "\n  return Math.max(0, net - hit.tags * tag);\n}\n\nfunction serverWorth"],
      // V3: purseTrash's net, and its tag (accessTag)
      ["  const net = corpCardValue(card, state, 'runner', true) - creditCost(state, slide);", "  const net = corpCardValue(card, state, 'runner', true) - creditCost(state, slide);\n  " + tnRecord("cost, purse, pool: at.pool, net, worth: corpCardValue(card, state, 'runner', true), slide: creditCost(state, slide)")],
    ],
  },
  {
    file: 'ai/runs.ts',
    optional: 'v3tag',
    forms: [["  return { net: Math.max(0, net - hit.tags * accessTag(state, at, after.pool)), after };", "  " + tnRecord("cost, purse, pool: at.pool, net, worth: net + creditCost(state, slide), slide: creditCost(state, slide), tags: hit.tags, tag: accessTag(state, at, after.pool)") + "\n  return { net: Math.max(0, net - hit.tags * accessTag(state, at, after.pool)), after };"]],
  },
  // V3 (Rev 1 S4): the root's one purse, spent in order: each trash serverWorth takes and each steal tax, by card
  {
    file: 'ai/runs.ts',
    optional: 's4',
    forms: [['    value += best.net;\n    at = best.after;', '    value += best.net;\n    (globalThis as any).__v3s4?.(best.card, best.net);\n    at = best.after;']],
  },
  {
    file: 'ai/runs.ts',
    optional: 's4tax',
    forms: [['    const tax = stealTax(board, serverId, card, at);\n', '    const tax = stealTax(board, serverId, card, at);\n    (globalThis as any).__v3s4tax?.(card, tax);\n']],
  },
  // V3's run-event purse (ruling 2026-11-30 07:28Z), marks only (no change): a run event's run asked on the board with its
  // cost paid (runnerAI.ts paidBoard), and the success credits in the access's pool (walkWorth.ts). Absent on W2's code
  { file: 'ai/runnerAI.ts', optional: 'paid', forms: [['const paidBoard = ', 'const paidBoard = ']] },
  { file: 'ai/runner/walkWorth.ts', optional: 'gained', forms: [['const pool = e.pool + Math.max(0, gained);', 'const pool = e.pool + Math.max(0, gained);']] },
];

function makeTree(name: string, patches: Patch[]): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  for (const { file, forms, optional } of patches) {
    const path = join(dir, 'src', file);
    const text = readFileSync(path, 'utf8');
    const form = forms.find(([at]) => text.split(at).length === 2);
    if (!form) {
      if (optional) continue;
      throw new Error(`${name} tree: no form of a patch matches once in ${file}: ${forms[0][0].slice(0, 80)}`);
    }
    if (optional) APPLIED.add(optional);
    writeFileSync(path, text.replace(form[0], () => form[1]));
  }
  return dir;
}

async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of files) mods.push(await import(/* @vite-ignore */ join(dir, 'src', p)));
  return mods;
}

let S: any; // source tree
let E: any; // eval tree

const rows: Record<string, number> = {};
const bump = (k: string, n = 1) => void (rows[k] = (rows[k] ?? 0) + n);
const samples: unknown[] = [];
const kept: Record<string, number> = {};
function sample(cls: string, x: Record<string, unknown>, all: boolean) {
  const n = (kept[cls] = (kept[cls] ?? 0) + 1);
  if (n <= (all ? UNEXPLAINED : SAMPLES)) samples.push({ cls, ...x });
}
let hitsThisDeal = new Set<string>();

interface Priced {
  kind: 'trash' | 'steal';
  /** trash: trashNet's worth; steal: stealTax (null: cannot steal). */
  price: number | null;
  rezzed: boolean;
}
interface Purse {
  pool: number;
  runOnly: number;
  /** Of runOnly, the credits that vanish as the run ends (the bad publicity fund, a run event's bonus: rules 10.6.3a). */
  fund: number;
  clicks: number;
}
interface Plan {
  reaches: boolean;
  worth: number;
  check: boolean;
  endBoard?: any;
  purse?: Purse;
  priced: Map<string, Priced>;
  unseenTax: number | null;
  /** The credits the walk kept back for the unknown ice ahead (outsidePrice). */
  keptBack: number;
  /** Rev 1 S4: the cards priced by name and > 0, and their credit costs together. */
  many: { n: number; credits: number };
}
interface Access {
  id: string;
  code: string;
  type: string;
  where: string;
  snap: any;
  prompt?: { board: any; kind: 'trash' | 'steal'; offered: boolean };
  /** The access's log line (Follow's hook): the access is the replayed step's own when the step's log holds it. */
  entry?: unknown;
  answer?: { trash?: boolean; alt?: boolean; steal?: boolean };
}
interface Run {
  key: string;
  server: string;
  kind: 'plain' | 'event' | 'forced';
  plan: Plan | null;
  start: { ice: string; corp: number; root: Set<string>; log: number };
  accesses: Access[];
}

const rezSig = (s: any, server: string) => JSON.stringify((s.corp.servers[server]?.ice ?? []).map((c: any) => `${c.instanceId}${c.isRezzed ? '+' : '-'}`));
const findCorpCard = (s: any, id: string): any => {
  for (const sv of Object.values(s.corp.servers) as any[]) for (const c of [...sv.root, ...sv.ice]) if (c.instanceId === id) return c;
  for (const c of [...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceUp, ...s.corp.archives.faceDown, ...s.corp.scoreArea, ...s.runner.scoreArea]) if (c.instanceId === id) return c;
  return undefined;
};
const titleOf = (code: string): string => E.core.getCardDefinition(code)?.title ?? '';
const typeOf = (code: string): string => E.core.getCardDefinition(code)?.type_code ?? '';

/** The access board's purse: the pool, the credits that pay any cost besides it (hosted, run-only), the clicks. */
const purseOf = (s: any): Purse => {
  const run = s.activeRun && !s.activeRun.accessOnly ? s.activeRun : null;
  return { pool: s.runner.credits, runOnly: Math.max(0, E.core.availableCredits(s, 'runner') - s.runner.credits), fund: run ? run.bonusCredits + (run.badPublicityCredits ?? 0) : 0, clicks: s.runner.clicks };
};

/** trashNet in the deciding Runner's frame, with its parts (the call's last record). */
function trashParts(board: any, card: any, server: string, purse: Purse): { worth: number; parts: any } {
  let parts: any = null;
  (globalThis as any).__v3tn = (p: any) => (parts = p);
  try {
    return { worth: asRunner(board, () => E.runs.trashNet(board, card, server, purse)), parts };
  } finally {
    (globalThis as any).__v3tn = undefined;
  }
}
/** The deciding Runner's pricing: its side (runnerAI.ts chooseAction, asSide) and the decision's frame (inDecision). */
const asRunner = <T>(board: any, fn: () => T): T => E.pricing.asSide('runner', () => E.hv.inDecision(board, 'runner', fn));
const stealAt = (board: any, server: string, card: any, purse: Purse): number | null => asRunner(board, () => E.runs.stealTax(board, server, card, purse));

/** A trigger card on the board (R-14i): the Runner's René Arcemont, the Corp's Aggressive Trendsetting or Epiphany Analytica. */
function trigger(s: any): string | null {
  if (/^René "Loup" Arcemont/.test(titleOf(s.runner.identity.cardCode))) return 'Rene';
  if (/^Epiphany Analytica/.test(titleOf(s.corp.identity.cardCode))) return 'Epiphany';
  const corpCards = [...s.corp.scoreArea, ...(Object.values(s.corp.servers) as any[]).flatMap((v: any) => v.root.filter((c: any) => c.isRezzed))];
  if (corpCards.some((c: any) => titleOf(c.cardCode) === 'Aggressive Trendsetting')) return 'AggressiveTrendsetting';
  return null;
}

/** The run's price: the walk asked as the ranking asked it, its end board rebuilt, each card priced by name. */
function priceRun(board: any, server: string, options: any, memory: any): Plan {
  return asRunner(board, () => {
    const view = E.tp.runnerDecisionView(board, memory);
    const opts = { ...options };
    if (opts.chain) opts.successBonus = E.runs.chainReactionBonus(view, server);
    delete opts.chain;
    const none: Plan = { reaches: false, worth: -Infinity, check: true, priced: new Map(), unseenTax: null, keptBack: 0, many: { n: 0, credits: 0 } };
    const a = E.runLine.runLine(view, server, opts);
    if (a.refused || !a.end) return none;
    const e = a.end;
    if (e.kind !== 'breach' || e.noSteal || opts.noBreach) return { ...none, worth: a.worth };
    const id = opts.breachAs ?? server;
    const gone = new Set(e.gone.map((i: number) => a.rig[i]));
    const keep = (list: any[]) => (gone.size ? list.filter(c => !gone.has(c.instanceId)) : list);
    const r = view.runner;
    const gained = opts.successCredits ?? 0;
    const pool = APPLIED.has('gained') ? e.pool + Math.max(0, gained) : e.pool;
    const endBoard = {
      ...view,
      runner: { ...r, credits: pool, tags: e.tags, clicks: e.clicks, rig: { ...r.rig, programs: keep(r.rig.programs), hardware: keep(r.rig.hardware), resources: keep(r.rig.resources) } },
      corp: { ...view.corp, credits: e.corp },
    };
    const purse: Purse = { pool, runOnly: e.fund + e.hosted + e.stealth, fund: e.fund, clicks: e.clicks };
    // The check: serverValue on the rebuilt board is the line's breach (walkWorth.ts endParts)
    const extra = E.runs.breachAccesses(view, id);
    // V3 (Rev 1 S4): the trashes and steal taxes serverWorth spent the one purse on, by card (absent on W2's code)
    const picks = new Map<string, number>();
    const taxes = new Map<string, number | null>();
    (globalThis as any).__v3s4 = (c: any, net: number) => picks.set(c.instanceId, net);
    (globalThis as any).__v3s4tax = (c: any, tax: number | null) => taxes.set(c.instanceId, tax);
    let breach: number;
    try {
      breach = E.runs.serverValue(endBoard, id, (opts.extraAccesses ?? 0) + extra.accesses, opts.memory, opts.wary, { purse }, e.grip) - extra.cost;
    } finally {
      (globalThis as any).__v3s4 = (globalThis as any).__v3s4tax = undefined;
    }
    // R-D Part 5: the success credits are EndParts.payoff (the owner's slide from the end's pool), not in the breach part
    breach += opts.successBonus ?? 0;
    const check = !a.parts || Math.abs(breach - a.parts.breach) < 1e-6;
    const q = E.walkView.gatherRun(view, server, opts);
    const keptBack = typeof q === 'string' ? 0 : E.walkWorth.outsidePrice(view, q, opts).credits;
    const priced = new Map<string, Priced>();
    const sv = view.corp.servers[id];
    const unseenTax = E.runs.stealTax(endBoard, id, undefined, purse);
    const many = { n: 0, credits: 0 };
    // `many` reads each card alone (the exposure is the same on W2's code and V3's); the price is the one purse's on V3
    const add = (c: any, p: Priced) => {
      const spent = p.kind === 'trash' ? APPLIED.has('s4') && (picks.get(c.instanceId) ?? 0) : APPLIED.has('s4tax') && taxes.has(c.instanceId) ? taxes.get(c.instanceId)! : false;
      priced.set(c.instanceId, spent === false ? p : { ...p, price: spent });
      if (!(p.price !== null && p.price > 0)) return;
      many.n++;
      many.credits += p.kind === 'trash' ? (E.cardEffects.trashCost(endBoard, c) ?? 0) : E.run.stealCost(endBoard, c).credits;
    };
    if (sv) {
      for (const c of sv.root) {
        const t = typeOf(c.cardCode);
        if (c.faceUp && t === 'agenda') add(c, { kind: 'steal', price: E.runs.stealTax(endBoard, id, c, purse), rezzed: c.isRezzed });
        else if (!c.isRezzed && memory?.has(c.instanceId)) {
          if (E.runs.accessTrap(c.cardCode)) continue;
          if (t === 'agenda') add(c, { kind: 'steal', price: E.runs.stealTax(endBoard, id, c, purse), rezzed: false });
          else add(c, { kind: 'trash', price: E.runs.trashNet(endBoard, c, id, purse), rezzed: false });
        } else if (c.isRezzed) add(c, { kind: 'trash', price: E.runs.trashNet(endBoard, c, id, purse), rezzed: true });
      }
    }
    if (id === 'archives') for (const c of view.corp.archives.faceUp) if (typeOf(c.cardCode) === 'agenda') add(c, { kind: 'steal', price: E.runs.stealTax(endBoard, id, c, purse), rezzed: false });
    return { reaches: true, worth: a.worth, check, endBoard, purse, priced, unseenTax, keptBack, many };
  });
}

/** The scores of an access prompt's answers (prompts.ts scoreOutcome on each answer's board), for class e's terms. */
function answerScores(board: any, memory: any, synergy: boolean): Record<string, number> | null {
  if (!E.core.activePrompt(board)) return null;
  return asRunner(board, () => {
    const outs: Record<string, number> = { before: E.evaluate.evaluate(board, 'runner') };
    for (const a of E.core.getLegalActions(board, 'runner')) {
      if (a.type !== 'RESOLVE_PROMPT') continue;
      const after = E.prompts.simulate(board, a);
      if (!after) continue;
      const k = a.choice.kind === 'access_trash' ? (a.choice.alternativeId ? 'alt' : a.choice.trash ? 'trash' : 'keep') : (a.choice.optionId ?? JSON.stringify(a.choice));
      outs[k] = E.prompts.scoreOutcome(board, after, 'runner', memory, synergy);
      outs[`${k}:evaluate`] = E.evaluate.evaluate(after, 'runner');
    }
    return outs;
  });
}

/** The root of `server` on the plan's board holds another card than B's under one of B's instance ids (the view's guess). */
const rootGuessed = (plan: any, B: any, server: string) => {
  const real = new Map<string, string>((B.corp.servers[server]?.root ?? []).map((c: any) => [c.instanceId, c.cardCode]));
  return (plan.corp.servers[server]?.root ?? []).some((c: any) => real.has(c.instanceId) && real.get(c.instanceId) !== c.cardCode);
};
/** The plan's end board with the purse `p`: the board's credits are the purse's pool (Rev 1 S1), for the a-classes' test. */
const onPurse = (board: any, p: Purse) => ({ ...board, runner: { ...board.runner, credits: p.pool, clicks: p.clicks } });
/** What moved the purse between the run's choice and the access (M3): a1 with the board change seen, else a2. */
function purseCause(run: Run, B: any, act: Purse, plan: Purse): string {
  const dir = act.pool + act.runOnly < plan.pool + plan.runOnly || act.clicks < plan.clicks ? 'short' : 'long';
  const cause = rezSig(B, run.server) !== run.start.ice ? 'rez' : B.corp.credits !== run.start.corp ? 'corp' : (B.corp.servers[run.server]?.root ?? []).some((c: any) => !run.start.root.has(c.instanceId)) ? 'root' : null;
  return cause ? `a1:${dir}:${cause}` : 'a2';
}
/**
 * The board moved between the plan's end board and B with the purse not the cause (B's price agrees with the access): an
 * ice rezzed, the Corp's credits off the walk's (a rez or a paid ability), a root card the breach trashed before this
 * access (the root loop prices each card on the breach's first board), a new root card, the rig changed (a card lost).
 */
function boardCause(run: Run, plan: any, B: any): string | null {
  const root = (z: any) => (z.corp.servers[run.server]?.root ?? []).map((c: any) => c.instanceId as string);
  const rig = (z: any) => [...z.runner.rig.programs, ...z.runner.rig.hardware, ...z.runner.rig.resources].map((c: any) => c.instanceId).sort().join();
  const cause = rezSig(B, run.server) !== run.start.ice ? 'rez' : B.corp.credits !== plan.corp.credits ? 'corp' : root(plan).some((id: string) => !root(B).includes(id)) ? 'breach' : root(B).some((id: string) => !root(plan).includes(id)) ? 'root' : rig(plan) !== rig(B) ? 'rig' : null;
  return cause ? `a1:board:${cause}` : null;
}
const UNEXPLAINED_CLASSES = (cls: string) => cls === 'a2' || cls === 'b' || cls === 'offer' || cls === 'other';

/**
 * Rev 1 S3's reading (classification only): the trash's worth less the slide of the part the fund does not pay (the
 * credits that vanish as the run ends pay first and cost nothing, spendCredits' order); its sign against the access.
 * Hosted credits kept after the run stay on the pool's slide (R-146).
 */
function payerAgrees(plan: Plan, parts: any, taken: boolean): boolean {
  // On V3's code (its S4 hooks applied) the plan's price already pays in that order: no hit is the payer's
  if (APPLIED.has('s4') || !parts || parts.net === undefined || plan.purse!.fund <= 0) return false;
  const poolPart = Math.max(0, parts.cost - plan.purse!.fund);
  const slide = asRunner(plan.endBoard, () => E.runs.creditCost(plan.endBoard, poolPart));
  const net = parts.worth - slide - (parts.tags ? parts.tags * parts.tag : 0);
  return net > 0 === taken;
}

/** One judged access of a run with a price. `who`: the unit's prefix (pool, and `forced` for a forced run). */
function judge(who: string, ctx: { seed: number | string; T: number }, run: Run, x: Access, after: any, memory: any, synergy: boolean) {
  const plan = run.plan!;
  const B = x.prompt?.board ?? x.snap;
  const isAgenda = x.type === 'agenda';
  const inArchives = x.where === 'archives';
  const rec = (unit: string, dir: string, cls: string, misprice: number, costly: boolean, detail: Record<string, unknown>) => {
    // What the run did up to the access, for reading a departure (a1, a2, other) board by board
    if (/^(a1|a2|other)/.test(cls)) detail = { ...detail, runLog: B.log.slice(run.start.log).map((l: any) => l.message).slice(-24) };
    const u = `${who}:${unit}`;
    bump(`${u}:hit:${dir}:${cls}`);
    bump(`${u}:hit:${dir}`);
    bump(`${u}:misprice:${cls}`, Math.round(misprice * 1000) / 1000);
    if (costly) bump(`${u}:costly:${cls}`);
    hitsThisDeal.add(`${u}:${cls}`);
    sample(`${who.endsWith(':forced') ? 'forced:' : ''}${unit}:${cls}`, { who, ...ctx, server: run.server, runKind: run.kind, card: x.code, title: titleOf(x.code), where: x.where, dir, misprice, costly, runWorth: plan.worth, ...detail }, UNEXPLAINED_CLASSES(cls) || costly);
  };
  // R-75's record: an accessed asset with a trash cost, outside Archives
  if (x.type === 'asset' && !inArchives) {
    const card = findCorpCard(B, x.id);
    if (card && E.cardEffects.trashCost(B, card) != null) {
      bump(`${who}:r75:accessed`);
      if (x.answer?.trash || x.answer?.alt) bump(`${who}:r75:trashed`);
    }
  }
  if (inArchives && !isAgenda) return;
  const priced = plan.priced.get(x.id);
  if (isAgenda) {
    const card = findCorpCard(B, x.id) ?? { instanceId: x.id, cardCode: x.code };
    const cost = E.run.stealCost(B, card);
    const hasCost = !!(cost.clicks || cost.credits || cost.gripToBottom);
    const planPrice = priced ? priced.price : plan.unseenTax;
    const unseen = !priced;
    if (!hasCost && planPrice === 0) return;
    const stolen = x.answer?.steal ?? after.runner.scoreArea.some((c: any) => c.instanceId === x.id);
    const u = `${who}:steal`;
    bump(`${u}:priced`);
    if (unseen) bump(`${u}:pricedUnseen`);
    const actPurse = purseOf(B);
    if (actPurse.pool + actPurse.runOnly !== plan.purse!.pool + plan.purse!.runOnly || actPurse.clicks !== plan.purse!.clicks) bump(`${u}:exposed:a`);
    if (plan.many.n >= 2) bump(`${u}:exposed:g`);
    if (plan.purse!.fund > 0) bump(`${u}:exposed:payer`);
    if (plan.purse!.runOnly > plan.purse!.fund) bump(`${u}:exposed:hosted`);
    const planSteal = planPrice !== null;
    if (planSteal === stolen) return bump(`${u}:agree`);
    const dir = planSteal ? 'i' : 'ii';
    const blocked = E.run.cannotStealOrTrash(B, card);
    const actPrice = blocked ? null : stealAt(B, run.server, card, actPurse);
    let cls: string;
    if (blocked) cls = 'noSteal';
    else if ((actPrice !== null) === stolen) {
      const known = stealAt(plan.endBoard, run.server, card, plan.purse!);
      if (unseen && (known !== null) === stolen) cls = 'aHidden';
      else if (!APPLIED.has('s4') && dir === 'i' && plan.many.n >= 2 && plan.many.credits > plan.purse!.pool + plan.purse!.runOnly) cls = 'g';
      else cls = (stealAt(onPurse(plan.endBoard, actPurse), run.server, card, actPurse) !== null) === stolen ? purseCause(run, B, actPurse, plan.purse!) : 'other';
    } else cls = x.prompt ? 'e' : 'offer';
    const points = E.core.getCardDefinition(x.code)?.agenda_points ?? 1;
    const worth = asRunner(plan.endBoard, () => E.runs.stealWorth(plan.endBoard, points, 0));
    rec('steal', dir, cls, worth, true, { planPrice, actPrice, unseen, cost, actPurse, planPurse: plan.purse, keptBack: plan.keptBack, stolen, answer: x.answer, scores: cls === 'e' ? answerScores(x.prompt!.board, memory, synergy) : undefined });
    return;
  }
  const card = findCorpCard(B, x.id);
  if (!card) return bump(`${who}:trash:lost`);
  const cost = E.cardEffects.trashCost(B, card);
  if (cost == null && !x.prompt) return;
  const taken = !!(x.answer?.trash || x.answer?.alt);
  if (!priced || priced.kind !== 'trash') {
    bump(`${who}:byDesign:accessed`);
    if (taken) bump(`${who}:byDesign:trashed`);
    if (taken) bump(`${who}:byDesign:${x.where === 'installed' ? (run.start.root.has(x.id) ? 'unseenRoot' : 'newRoot') : x.where}`);
    return;
  }
  const u = `${who}:trash`;
  bump(`${u}:priced`);
  if (x.answer?.alt) bump(`${u}:alt`);
  const offered = !!x.prompt?.offered;
  const actPurse = purseOf(B);
  const fact = !!E.cards.CARDS[x.code]?.runFacts?.trashedByRunner;
  const exposure: Record<string, boolean> = {
    a: actPurse.pool + actPurse.runOnly !== plan.purse!.pool + plan.purse!.runOnly || actPurse.clicks !== plan.purse!.clicks,
    b: B.runner.credits !== plan.purse!.pool,
    c: fact,
    d: !!trigger(B),
    g: plan.many.n >= 2,
    payer: plan.purse!.fund > 0,
    hosted: plan.purse!.runOnly > plan.purse!.fund,
    f: true,
  };
  for (const [k, v] of Object.entries(exposure)) if (v) bump(`${u}:exposed:${k}`);
  const planTake = (priced.price ?? 0) > 0;
  if (planTake === taken) return bump(`${u}:agree`);
  const dir = planTake ? 'i' : 'ii';
  const act = trashParts(B, card, run.server, actPurse);
  const actTake = act.worth > 0;
  const planParts = trashParts(plan.endBoard, card, run.server, plan.purse!).parts;
  let cls: string;
  const blocked = E.run.cannotStealOrTrash(B, card);
  if (card.isRezzed !== priced.rezzed) cls = 'f';
  else if (blocked) cls = 'noSteal';
  else if (!APPLIED.has('s4') && dir === 'i' && plan.many.n >= 2 && plan.many.credits > plan.purse!.pool + plan.purse!.runOnly) cls = 'g';
  else if (actTake === taken) {
    // The board moved between the run's choice and the access: which part moves the sign back
    if (trashParts(onPurse(plan.endBoard, actPurse), card, run.server, actPurse).worth > 0 === taken) cls = purseCause(run, B, actPurse, plan.purse!);
    // The Runner's view guessed another card for a facedown one in this root (rule 10.2.2a): its worth reads the guess
    // (Mahkota Langit Grid's +2 to an asset's trash), and on the real root the price moves back
    else if (rootGuessed(plan.endBoard, B, run.server) && trashParts({ ...plan.endBoard, corp: { ...plan.endBoard.corp, servers: { ...plan.endBoard.corp.servers, [run.server]: B.corp.servers[run.server] } } }, card, run.server, plan.purse!).worth > 0 === taken) cls = 'aHidden';
    else {
      const slid = { ...plan.endBoard, runner: { ...plan.endBoard.runner, credits: B.runner.credits } };
      const back = { ...plan.endBoard, runner: { ...plan.endBoard.runner, clicks: plan.endBoard.runner.clicks + 1 } };
      if (trashParts(slid, card, run.server, plan.purse!).worth > 0 === taken) cls = 'b';
      else if (fact && trashParts(back, card, run.server, plan.purse!).worth > 0 === taken) cls = 'c:click';
      else if (fact && B.runner.tags !== plan.endBoard.runner.tags) cls = 'c';
      else cls = payerAgrees(plan, planParts, taken) ? 'payer' : boardCause(run, plan.endBoard, B) ?? 'other';
    }
  } else if (exposure.d) cls = 'd';
  else if (fact && act.parts?.tags && act.parts.net > 0 === taken) cls = 'c';
  else if (payerAgrees(plan, planParts, taken)) cls = 'payer';
  else if ((actTake && !offered && !x.answer?.alt) || (!actTake && !x.prompt)) cls = 'offer';
  else cls = 'e';
  const realized = taken ? Math.max(0, act.worth) : 0;
  const misprice = Math.abs((priced.price ?? 0) - realized);
  rec('trash', dir, cls, misprice, misprice >= plan.worth && plan.worth > 0, {
    planPrice: priced.price,
    actPrice: act.worth,
    planParts,
    actParts: act.parts,
    cost,
    actPurse,
    planPurse: plan.purse,
    keptBack: plan.keptBack,
    credits: [plan.endBoard.runner.credits, B.runner.credits],
    tags: [plan.endBoard.runner.tags, B.runner.tags],
    clicks: [plan.endBoard.runner.clicks, B.runner.clicks],
    offered,
    answer: x.answer,
    trigger: trigger(B),
    scores: cls === 'e' && x.prompt ? answerScores(x.prompt.board, memory, synergy) : undefined,
  });
}

/** The card that began a run this step: the run event, the prompt's card (Red Team's server), the ability's card. */
function runCard(s: any, took: any, now: any): string | null {
  if (now.activeRun.eventCode) return now.activeRun.eventCode;
  const p: any = E.core.activePrompt(s);
  const code = p && 'source' in p ? p.source.cardCode : took?.cardInstanceId ? E.core.findCardAnywhere(s, took.cardInstanceId)?.cardCode : null;
  return code && E.cards.CARDS[code]?.run ? code : null;
}

/** Follows one game (or a forced copy) step by step: its runs, their prices and their accesses. */
class Follow {
  run: Run | null = null;
  mainBoard: any = null;
  fresh: Access[] = [];
  constructor(
    readonly who: string,
    readonly ctx: { seed: number | string; T: number },
    readonly runner: any,
  ) {}
  private get wary() {
    return !!this.runner.synergy && E.synergy.tuning.wary;
  }
  // `entry`: the access's log line. The engine also accesses on copies it plays ahead (a stop's look at the window, the
  // human pool's stops): only an access whose log line is in the replayed step's own log is kept (after)
  private hook = (st: any, card: any, where: string) => this.fresh.push({ id: card.instanceId, code: card.cardCode, type: typeOf(card.cardCode), where, snap: structuredClone(st), entry: st.log[st.log.length - 1] });

  before(s: any) {
    if (E.core.actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !E.core.activePrompt(s)) this.mainBoard = s;
  }

  /** After one step `took` from `s` to `now`; `answer`, at a Runner prompt, the answer counted (the AI's, human pool). */
  after(s: any, took: any, now: any, answer: any = took, forcedKind?: Run['kind']) {
    this.fresh.length = 0;
    if (s.activeRun || now.activeRun || now.runsThisTurn.length !== s.runsThisTurn.length) {
      (globalThis as any).__v3acc = this.hook;
      let again: any;
      try {
        again = E.core.executeAction(s, took);
      } finally {
        (globalThis as any).__v3acc = undefined;
      }
      if (again.log.length !== now.log.length || again.runner.credits !== now.runner.credits || again.corp.credits !== now.corp.credits || !!again.activeRun !== !!now.activeRun) bump(`${this.who}:replay:mismatch`);
      const real = new Set(again.log.slice(s.log.length));
      const kept = this.fresh.filter(x => real.has(x.entry));
      if (kept.length !== this.fresh.length) bump(`${this.who}:accessAhead`, this.fresh.length - kept.length);
      this.fresh = kept;
    }
    const prompt = E.core.activePrompt(s);
    if (this.run && prompt && prompt.side === 'runner' && answer?.type === 'RESOLVE_PROMPT') {
      const acc = this.run.accesses.find(a => a.prompt?.board === s);
      if (acc && answer.choice.kind === 'access_trash') acc.answer = answer.choice.alternativeId ? { alt: true } : { trash: answer.choice.trash };
      if (acc && answer.choice.kind === 'effect_choice') acc.answer = { steal: answer.choice.optionId === 'steal' };
    }
    const key = now.activeRun ? `${now.turnNumber}|${now.runsThisTurn.length}` : null;
    // This step's accesses belong to the run under way before it; a run begun this step takes them below
    if (this.run && this.fresh.length) this.run.accesses.push(...this.fresh.splice(0));
    if (this.run && key !== this.run.key) this.finish(now);
    if (key && !this.run) {
      const server = now.activeRun.server;
      const memory = this.runner.memory;
      let plan: Plan | null = null;
      let kind: Run['kind'] = forcedKind ?? 'plain';
      let asked: any = null;
      if (took?.type === 'INITIATE_RUN' && took.player === 'runner') {
        asked = s;
        plan = priceRun(s, server, { memory, wary: this.wary, chain: true }, memory);
      } else if (runCard(s, took, now) && this.mainBoard && this.mainBoard.runsThisTurn.length === now.runsThisTurn.length - 1) {
        // (only the turn's next run: a run a card chains on in the same step, Aircheck's second, is not the board's ask)
        // A run a card begins (a run event; Red Team, Conduit: their server prompt), priced with the card's riders
        kind = 'event';
        asked = this.mainBoard;
        // On V3 the ranking asks on the board with the card's cost paid (runnerAI.ts paidBoard): the pool the play left
        const paid = APPLIED.has('paid') && now.runner.credits < this.mainBoard.runner.credits;
        const on = paid ? { ...this.mainBoard, runner: { ...this.mainBoard.runner, credits: now.runner.credits } } : this.mainBoard;
        plan = priceRun(on, server, { ...E.prompts.runEventOptions(runCard(s, took, now)!, this.mainBoard), memory, wary: this.wary }, memory);
      } else {
        bump(`${this.who}:runs:other`);
        const src: any = prompt && 'source' in prompt ? prompt.source : null;
        bump(`${this.who}:runs:other:${took?.type}:${src?.cardCode ?? ''}:${now.activeRun.eventCode ?? ''}`);
      }
      if (asked) {
        bump(`${this.who}:runs:${kind}`);
        if (!plan?.reaches) bump(`${this.who}:runs:noBreach`);
        if (plan && !plan.check) bump(`${this.who}:planCheck:mismatch`);
        if (plan?.reaches && plan.many.n >= 2) bump(`${this.who}:breach:g`);
      }
      const b = asked ?? s;
      this.run = { key, server, kind, plan, start: { ice: rezSig(b, server), corp: b.corp.credits, root: new Set((b.corp.servers[server]?.root ?? []).map((c: any) => c.instanceId)), log: b.log.length }, accesses: [] };
    }
    if (this.fresh.length) {
      if (this.run) this.run.accesses.push(...this.fresh.splice(0));
      else bump(`${this.who}:accessesNoRun`, this.fresh.length);
    }
    const p = E.core.activePrompt(now);
    if (this.run && p && p.side === 'runner') {
      if (p.kind === 'access_trash') {
        const acc = [...this.run.accesses].reverse().find(a => a.id === p.cardInstanceId);
        if (acc && !acc.prompt) acc.prompt = { board: now, kind: 'trash', offered: p.trashCost !== null };
      } else if (p.kind === 'effect_choice' && p.source?.step === E.run.STEAL_COST_STEP) {
        const acc = [...this.run.accesses].reverse().find(a => a.id === p.source.instanceId);
        if (acc && acc.prompt?.kind !== 'steal') acc.prompt = { board: now, kind: 'steal', offered: true };
      }
    }
    if (this.run && !now.activeRun) this.finish(now);
  }

  finish(after: any) {
    const run = this.run;
    this.run = null;
    if (!run) return;
    if (run.plan?.reaches) for (const x of run.accesses) judge(this.who, { ...this.ctx, T: after.turnNumber }, run, x, after, this.runner.memory, !!this.runner.synergy);
    else bump(`${this.who}:accessesUnpriced`, run.accesses.length);
  }
}

/** The playing agent's own fields onto `to` (an agent of the eval tree): plain data, Maps and Sets copied, class instances by their fields. */
function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || v instanceof Map || v instanceof Set || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}
const isMain = (s: any) => !s.winner && S.core.actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !S.core.activePrompt(s) && (!s.priority || s.priority.holder === s.activePlayer);
const hash = (a: number, b: number) => (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35)) >>> 0;

/**
 * The forced runs' gap: REPLY.contendGap's value (4) at V3 (582afc2), so V3's measure reruns the same. REPLY.contendGap was
 * deleted with the reply's contenders round (untangle U1d commit 2; Runner coordinator 2026-11-30 15:51Z).
 */
const CONTEND_GAP = 4;

/** Rev 1 M2 (ii): the runs within the contend gap of the pick, each forced on a copy and followed to its end. */
function forceContenders(pool: string, seed: number, s: any, took: any, agents: { runner: any; corp: any }) {
  const ranker = copyFields(agents.runner, E.createAgent('runner', 'normal'));
  const ranked: { action: any; score: number }[] = E.pricing.asSide('runner', () => ranker.rankMainActions(s));
  const key = (a: any) => JSON.stringify(a);
  const pick = ranked.find(r => key(r.action) === key(took))?.score ?? ranked[0]?.score ?? -Infinity;
  const gap = CONTEND_GAP;
  const own = took?.type === 'INITIATE_RUN' ? took.targetServerId : null;
  const runs = ranked.filter(r => r.action.type === 'INITIATE_RUN' && Number.isFinite(r.score) && r.score >= pick - gap && r.action.targetServerId !== own);
  bump(`${pool}:forced:decisions`);
  for (const r of runs) {
    bump(`${pool}:forced:runs`);
    const copy = { runner: copyFields(agents.runner, E.createAgent('runner', 'normal')), corp: copyFields(agents.corp, E.createAgent('corp', 'normal')) };
    const f = new Follow(`${pool}:forced`, { seed, T: s.turnNumber }, copy.runner);
    const g = new E.GameRunner(s, copy);
    g.apply(r.action);
    f.after(s, r.action, g.state, r.action, 'forced');
    for (let i = 0; i < FORCE_STEPS && f.run && !g.state.winner; i++) {
      const b = g.state;
      if (!g.step()) break;
      f.after(b, g.last, g.state);
    }
    if (f.run) {
      bump(`${pool}:forced:unfinished`);
      f.finish(g.state);
    }
  }
}

function playDeal(pool: string, d: Deal) {
  S.clear();
  E.clear();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, c, r)), agents);
  const before = { ...rows };
  hitsThisDeal = new Set();
  const f = new Follow(pool, { seed: d.seed, T: 0 }, agents.runner);
  let mains = 0;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    f.before(s);
    const main = isMain(s);
    if (!g.step()) break;
    f.after(s, g.last, g.state);
    if (main && FORCE_EVERY > 0 && hash(d.seed, mains++) % FORCE_EVERY === 0) {
      try {
        E.clear();
        forceContenders(pool, d.seed, s, g.last, agents);
      } catch (e) {
        bump(`${pool}:forced:error`);
        if ((kept.forcedError = (kept.forcedError ?? 0) + 1) <= 3) out({ kind: 'forcedError', pool, seed: d.seed, T: s.turnNumber, error: (e as Error).stack?.slice(0, 400) });
      }
    }
  }
  f.finish(g.state);
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => v));
  out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, rows: delta, hits: [...hitsThisDeal] });
}

/** The human pool: the recorded moves replayed, the AI Runner asked on a copy at each of its decisions (w1-count's form). */
function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const src = file.split('/').pop()!.replace(/\.json$/, '');
  S.clear();
  E.clear();
  let s: any;
  if (r.startsAt === 'state') s = structuredClone(r.state);
  else {
    s = S.core.createInitialGameState(S.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
  }
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const before = { ...rows };
  hitsThisDeal = new Set();
  const f = new Follow('human', { seed: src, T: 0 }, agents.runner);
  let stopped: string | null = null;
  for (const [j, move] of (r.moves as any[]).entries()) {
    f.before(s);
    // The AI Runner's answer on a copy (it remembers what it saw; at an access prompt its answer is the one counted)
    let ai: any = move;
    const as = { ...s, stops: { corp: 'ai', runner: 'ai' } };
    if (S.core.actingSide(as) === 'runner' && !as.winner) {
      const w = as.priority;
      const asks = !(as.pendingPrompts.length === 0 && w && w.holder !== as.activePlayer) || S.core.wantsStop?.(as, 'runner', w);
      if (asks) {
        try {
          const cg = new S.GameRunner(structuredClone(as), agents);
          cg.step();
          ai = cg.last;
        } catch {
          bump('human:askError');
        }
      }
    }
    let now: any;
    try {
      now = S.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
    f.after(s, move, now, ai?.type === 'RESOLVE_PROMPT' ? ai : move);
    s = now;
  }
  f.finish(s);
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => v));
  out({ kind: 'deal', pool: 'human', seed: src, T: s.turnNumber, winner: s.winner ?? null, stopped, rows: delta, hits: [...hitsThisDeal] });
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  const edir = makeTree('eval', EVAL_PATCHES);
  const clearOf = (hv: any, ev: any, vm: any, iv: any) => () => {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
  };
  {
    const [ai, po, core, decks, hv, ev, vm, iv] = await load(process.cwd(), ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, clear: clearOf(hv, ev, vm, iv) };
  }
  {
    const files = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'ai/runs.ts', 'ai/runner/runLine.ts', 'ai/runner/walkView.ts', 'ai/runner/walkWorth.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/prompts.ts', 'ai/valueModel.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/iceValues.ts', 'ai/cards/index.ts', 'core/engine/actions/run.ts', 'core/engine/cardEffects.ts', 'ai/evaluate.ts', 'ai/synergy.ts', 'ai/runnerReply.ts'];
    const [ai, po, core, runs, runLine, walkView, walkWorth, tp, hv, prompts, vm, pricing, ev, iv, cards, run, cardEffects, evaluate, synergy, reply] = await load(edir, files);
    E = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, runs, runLine, walkView, walkWorth, tp, hv, prompts, vm, pricing, cards, run, cardEffects, evaluate, synergy, reply, clear: clearOf(hv, ev, vm, iv) };
  }
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch' || pool === 'nrdb') {
      const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(x => x.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f.replace(/\.json$/, ''))) sources.push({ pool, id: join(hd, f) });
    } else throw new Error(`unknown pool ${pool}`);
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, forceEvery: FORCE_EVERY });
  for (const src of mine) {
    try {
      if (src.pool === 'human') playHuman(src.id as string);
      else playDeal(src.pool, src.id as Deal);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, src: typeof src.id === 'string' ? src.id : src.id.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, rows, samples, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `v3-access-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
