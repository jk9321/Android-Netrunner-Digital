/**
 * R-C1 S step 0 (brief rc1-s-subroutine-text.md rev 1, "The grid" and "The comparator"; red team S1, M9): the three
 * subroutine price readers, `subroutineCost`, `knownSubroutineCost` (undefined kept apart from 2) and `subroutineBlocks`,
 * for every label of the step 0 set (labels.ts) on a grid of boards, in the pricing context of the cell's side.
 *
 * The cells (each a board; every label is read on each):
 *  - the main grid: tags 0-3 x Runner credits 0/2/3/5/9 x grip 0/1/2/5 x threat 0-4 (both scores) x Corp credits below,
 *    equal to and above the Runner's;
 *  - each of these crossed with tags x credits x grip only (the rest at the defaults): resources 0/1, hardware 0/1,
 *    programs none / breaker only / non-breaker, pricing side x active player x activeRun absent/present, clicks 0/1/3,
 *    HQ 0/1/3, and the borrow lenders (Mycoweb's labels read the board's rezzed ice; the host is passed as a third
 *    argument, which the base ignores).
 * Defaults: Runner side pricing, Runner active, no run, 3 clicks, HQ 1, an empty rig, threat 1, Corp credits equal,
 * lenders L0 (Karuna, a sentry, and Whitespace, a code gate, rezzed on remote1; the board of
 * tests/subroutineFacts.test.ts).
 *
 * Reads only APIs present on the base, so the same file runs on the base and the branch:
 *   npx vite-node scripts/runner-rework/s/grid.ts -- <out.tsv>
 * Each line: label index, cell key, subroutineCost, knownSubroutineCost, subroutineBlocks (numbers as String(x), so
 * BLOCK is "Infinity" and undefined is "undefined"). Compare two outputs with grid-diff.mjs.
 */
import { writeFileSync } from 'node:fs';
import { ALL_CARDS, CardInstance, GameState } from '../../../src/core';
import { createCardInstance } from '../../../src/core/engine/gameState';
import * as R from '../../../src/ai/subroutineCosts';
import { asSide, plan, withPricing } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';
import { newGame } from '../../../tests/helpers';
// The whole AI loads (corpPorts): the gain rows price the Corp's credits at creditsLessCost, whose Corp view reads the keep
import '../../../src/ai';
import { labelSet } from './labels';

const KARUNA = '30047'; // sentry
const WHITESPACE = '30074'; // code gate
const MYCOWEB = '35053'; // code gate: "Resolve 1 subroutine on a rezzed sentry." / "... on another rezzed code gate."
const CLEAVER = '30006';
const pick = (f: (c: (typeof ALL_CARDS)[number]) => boolean) => ALL_CARDS.filter(f).map(c => c.code).sort()[0];
const RESOURCE = pick(c => c.type_code === 'resource');
const HARDWARE = pick(c => c.type_code === 'hardware');
const NON_BREAKER = pick(c => c.type_code === 'program' && !/icebreaker/i.test(c.keywords ?? ''));

export interface Cell {
  tags: number;
  cr: number;
  grip: number;
  threat: number;
  corp: 'below' | 'equal' | 'above';
  res: number;
  hw: number;
  prog: 'none' | 'breaker' | 'nonBreaker';
  side: 'corp' | 'runner';
  active: 'corp' | 'runner';
  run: boolean;
  clicks: number;
  hq: number;
  /** L0 Karuna + Whitespace; L1 Karuna + one Mycoweb (the host); L2 Karuna + two Mycowebs (A the host). */
  lenders: 'L0' | 'L1' | 'L2';
}

const DEFAULT: Omit<Cell, 'tags' | 'cr' | 'grip'> = { threat: 1, corp: 'equal', res: 0, hw: 0, prog: 'none', side: 'runner', active: 'runner', run: false, clicks: 3, hq: 1, lenders: 'L0' };

export function cells(): Cell[] {
  const out: Cell[] = [];
  const tcg: Pick<Cell, 'tags' | 'cr' | 'grip'>[] = [];
  for (const tags of [0, 1, 2, 3]) for (const cr of [0, 2, 3, 5, 9]) for (const grip of [0, 1, 2, 5]) tcg.push({ tags, cr, grip });
  for (const b of tcg) for (const threat of [0, 1, 2, 3, 4]) for (const corp of ['below', 'equal', 'above'] as const) out.push({ ...DEFAULT, ...b, threat, corp });
  const crossed: Partial<Cell>[] = [
    { res: 1 },
    { hw: 1 },
    { prog: 'breaker' },
    { prog: 'nonBreaker' },
    ...(['corp', 'runner'] as const).flatMap(side => (['corp', 'runner'] as const).flatMap(active => [false, true].map(run => ({ side, active, run })))),
    { clicks: 0 },
    { clicks: 1 },
    { hq: 0 },
    { hq: 3 },
    { lenders: 'L1' },
    { lenders: 'L2' },
  ];
  for (const b of tcg) for (const x of crossed) out.push({ ...DEFAULT, ...b, ...x });
  const seen = new Set<string>();
  return out.filter(c => (seen.has(key(c)) ? false : (seen.add(key(c)), true)));
}

export const key = (c: Cell) => `t${c.tags} c${c.cr} g${c.grip} th${c.threat} corp:${c.corp} r${c.res} h${c.hw} p:${c.prog} ${c.side}/${c.active}${c.run ? '/run' : ''} k${c.clicks} hq${c.hq} ${c.lenders}`;

let template: GameState | undefined;

/** The cell's board and the borrowing host (a rezzed Mycoweb in L1/L2, else undefined). */
export function cellBoard(c: Cell): { s: GameState; host?: CardInstance } {
  template ??= newGame(3);
  const s = structuredClone(template);
  s.turnNumber = 7;
  s.corp.hq = s.corp.hq.slice(0, c.hq);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = c.cr;
  s.runner.tags = c.tags;
  s.runner.grip = s.runner.grip.slice(0, c.grip);
  s.corp.credits = Math.max(0, c.cr + (c.corp === 'below' ? -1 : c.corp === 'above' ? 1 : 0));
  s.corp.score = s.runner.score = c.threat;
  s.runner.clicks = c.clicks;
  s.activePlayer = c.active;
  const rezzed = (code: string) => {
    const ice = createCardInstance(s, code);
    ice.isRezzed = true;
    return ice;
  };
  const ice = [rezzed(KARUNA)];
  let host: CardInstance | undefined;
  if (c.lenders === 'L0') ice.push(rezzed(WHITESPACE));
  else {
    host = rezzed(MYCOWEB);
    ice.push(host);
    if (c.lenders === 'L2') ice.push(rezzed(MYCOWEB));
  }
  s.corp.servers.remote1 = { id: 'remote1', name: 'Server 1', isRemote: true, ice, root: [] };
  const install = (code: string, zone: 'programs' | 'hardware' | 'resources') => {
    const card = createCardInstance(s, code);
    card.isRezzed = true;
    s.runner.rig[zone].push(card);
  };
  if (c.prog === 'breaker') install(CLEAVER, 'programs');
  if (c.prog === 'nonBreaker') install(NON_BREAKER, 'programs');
  for (let i = 0; i < c.res; i++) install(RESOURCE, 'resources');
  for (let i = 0; i < c.hw; i++) install(HARDWARE, 'hardware');
  if (c.run) (s as { activeRun: unknown }).activeRun = { server: 'remote1', icePosition: 0, phase: 'encounter', runEffects: [], runFlags: {} };
  return { s, host };
}

// The base's readers take (state, label); the branch's take the borrowing ice too (R-10c). Called through these so
// the file type-checks on both trees
type Reader<T> = (s: GameState, label: string, host?: CardInstance) => T;
const cost = R.subroutineCost as Reader<number>;
const known = R.knownSubroutineCost as Reader<number | undefined>;
const blocks = R.subroutineBlocks as Reader<boolean>;

export function gridRows(): string[] {
  const labels = labelSet();
  const rows: string[] = [];
  for (const c of cells()) {
    const { s, host } = cellBoard(c);
    const k = key(c);
    withPricing({ plan: { ...plan() } }, () =>
      asSide(c.side, () =>
        inDecision(s, c.side, () => {
          labels.forEach((l, i) => rows.push(`${i}\t${k}\t${String(cost(s, l.label, host))}\t${String(known(s, l.label, host))}\t${String(blocks(s, l.label, host))}`));
        }),
      ),
    );
  }
  return rows;
}

const outFile = process.argv.slice(2).find(a => !a.startsWith('-'));
if (outFile && outFile.endsWith('.tsv')) {
  const t = Date.now();
  const rows = gridRows();
  writeFileSync(outFile, rows.join('\n') + '\n');
  writeFileSync(outFile.replace(/\.tsv$/, '.labels.json'), JSON.stringify(labelSet(), null, 1));
  console.log(`${labelSet().length} labels, ${cells().length} cells, ${rows.length} rows, ${((Date.now() - t) / 1000).toFixed(1)} s -> ${outFile}`);
}
