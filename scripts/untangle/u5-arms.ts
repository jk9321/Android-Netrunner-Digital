/**
 * Untangle U5 step 0 (brief netrunner-ai/untangle/briefs/u5-shared-pools-count.md rev 0): the trees u5-count.ts asks.
 * Text patches on scratch copies of this checkout's src (as trees.ts), never the repo's src; each must match once.
 *
 * Every tree but `ctl` carries the same SITES: each counted reader's value goes through `U5.u5(site, own, arms, diff)`
 * (u5-onepool.ts), which returns today's value unless the tree's ARM is one of the site's arms. So:
 *  - `Bp`: today's values everywhere, and every site reports each arm's reading beside them while the script listens;
 *  - `ctl`: an unpatched copy (the time reference and the control bar: ctl's pick = Bp's);
 *  - an arm: the one pool's reading at its own site(s), today's elsewhere; `X`: one tree for every arm, the arm set by
 *    the script in `globalThis.__u5arm` before each ask (u5-count.ts: a tree each cost about 250 MB a process).
 *
 * The arms (the reader table in untangle/u5/step0-report.md):
 *   A    effectValues agendaOdds: today's count with the engine's marks taken out (R-178, R-98), its shape kept
 *   Ac   A, with the Corp's own pool (its R&D) while the Corp decides at its own board (the Corp's twin, R-98)
 *   Ab   effectValues agendaOdds: odds and `unseen` from the whole one pool (the marks out, and the open board: installed
 *        ice and open root cards, plan.unseenOdds's shape)
 *   Apts effectValues agendaOdds: `points` from the pool's agendas (the registry's two points averages)
 *   H    evaluate hiddenCardOdds (unseenCorpPool) from the pool
 *   G    evaluate tagLoss's punisher share (unseenCorpPool) from the pool
 *   R    runs remoteAgendaOdds' own pool (plan.oneAgendaGuess off) from the pool, the joint shape and iceBump kept
 *   T    runs unseenTraps (trapOdds when wary, trapHit, centralTraps, trapDamageMax) from the pool
 *   F    runs serverWorth's flat 1/3 trap share (not wary) from the pool's trap odds
 *   I    runs unseenIcePool (unrezzedDamageRisk, a trojan's facedown host) from the pool, the marks taken out
 *   P    corp/pools rdAgendaOdds from the Corp's pool
 *   V2   evaluate corpBoardValue's flat odds for a facedown remote root card from one remote-root owner (u5-onepool remoteOwner)
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPatches, type Patch } from './trees';

export const ARM_NAMES = ['A', 'Ac', 'Ab', 'Apts', 'H', 'G', 'R', 'T', 'F', 'I', 'P', 'V2'];

/** The import each patched file needs (prepended). */
const IMPORTS: Record<string, string> = {
  'ai/effectValues.ts': "import * as U5 from './u5onepool';\n",
  'ai/evaluate.ts': "import * as U5 from './u5onepool';\nimport { isTrap as u5IsTrap } from './runs';\n",
  'ai/runs.ts': "import * as U5 from './u5onepool';\n",
  'ai/corp/pools.ts': "import * as U5 from '../u5onepool';\n",
};

export const SITES: Patch[] = [
  // A, Ac, Apts: effectValues agendaOdds
  [
    'ai/effectValues.ts',
    "  return memo(state, 'agendaOdds', () => countAgendaOdds(state));",
    [
      "  const u5own = () => memo(state, 'agendaOdds', () => countAgendaOdds(state));",
      '  return U5.u5(',
      "    'A',",
      '    u5own,',
      "    { A: () => U5.marksOut(U5.onePool(state, 'runner'), u5own()), Ac: () => U5.marksOut(U5.onePool(state, U5.sideViewer()), u5own()), Ab: () => U5.agendaOddsOf(U5.onePool(state, 'runner'), u5own(), false), Apts: () => U5.agendaOddsOf(U5.onePool(state, 'runner'), u5own(), true) },",
      '    U5.dOdds',
      '  );',
    ].join('\n'),
  ],
  // H: hiddenCardOdds
  [
    'ai/evaluate.ts',
    "  return memo(state, 'hiddenCardOdds', () => hiddenCardOddsOf(state));",
    "  return U5.u5('H', () => memo(state, 'hiddenCardOdds', () => hiddenCardOddsOf(state)), { H: () => U5.hiddenOdds(U5.onePool(state, 'runner'), code => corpKeepValue(code, state)) }, U5.dHidden);",
  ],
  // G: the tag punisher share
  [
    'ai/evaluate.ts',
    '    const share = unseen.length ? unseen.filter(punishes).length / unseen.length : 0;',
    "    const share = U5.u5('G', () => (unseen.length ? unseen.filter(punishes).length / unseen.length : 0), { G: () => U5.tagShare(U5.onePool(state, 'runner'), code => punishes({ instanceId: '', cardCode: code } as CardInstance)) }, U5.num);",
  ],
  // V2: corpBoardValue's flat odds
  [
    'ai/evaluate.ts',
    '        const agenda = runnerRootKinds(state, card)?.upgradeOnly ? 0 : plan().oneAgendaGuess && server.isRemote ? remoteAgendaOdds(state, server, card, 1 / 3) : odds.agenda;',
    [
      '        const u5odds = odds;',
      '        const agenda = U5.u5(',
      "          'V2',",
      '          () => (runnerRootKinds(state, card)?.upgradeOnly ? 0 : plan().oneAgendaGuess && server.isRemote ? remoteAgendaOdds(state, server, card, 1 / 3) : u5odds.agenda),',
      "          { V2: () => (runnerRootKinds(state, card)?.upgradeOnly ? 0 : server.isRemote ? U5.remoteOwner(state, U5.onePool(state, 'runner'), server, card, u5IsTrap) : u5odds.agenda) },",
      '          U5.num',
      '        );',
    ].join('\n'),
  ],
  // R: remoteAgendaOdds' own pool
  [
    'ai/runs.ts',
    '  return iceBump(share > 0 ? agendas / share : 0, server);',
    "  return iceBump(U5.u5('R', () => (share > 0 ? agendas / share : 0), { R: () => U5.rootOdds(state, U5.onePool(state, 'runner'), card) }, U5.num), server);",
  ],
  // T: unseenTraps
  ['ai/runs.ts', '  return { traps, agendas };', "  return U5.u5('T', () => ({ traps, agendas }), { T: () => U5.traps(U5.onePool(state, 'runner'), isTrap) }, U5.dTraps);"],
  // F: the flat 1/3
  [
    'ai/runs.ts',
    '  const trap = wary ? trapOdds(state, memory) : 1 / 3;',
    "  const trap = wary ? trapOdds(state, memory) : U5.u5('F', () => 1 / 3, { F: () => U5.trapOddsOf(U5.traps(U5.onePool(state, 'runner'), isTrap)) }, U5.num);",
  ],
  // I: unseenIcePool
  [
    'ai/runs.ts',
    "  return [...corp.hq, ...corp.rd, ...corp.archives.faceDown, ...hidden].filter(c => getCardDefinition(c.cardCode).type_code === 'ice');",
    "  return U5.u5('I', () => [...corp.hq, ...corp.rd, ...corp.archives.faceDown, ...hidden].filter(c => getCardDefinition(c.cardCode).type_code === 'ice'), { I: () => U5.icePool(U5.onePool(state, 'runner')) }, U5.dCodes);",
  ],
  // P: the Corp's R&D pool
  [
    'ai/corp/pools.ts',
    '  return { odds: n > 0 ? Math.min(1, left.length / n) : 0, points };',
    "  return U5.u5('P', () => ({ odds: n > 0 ? Math.min(1, left.length / n) : 0, points }), { P: () => U5.corpRd(U5.onePool(state, 'corp')) }, U5.dOdds);",
  ],
];

/**
 * The V2 re-run (U5 V1 rev 1 ruling M8; after V1 merged, beta 880f3d7): with `U5_SITESET=v2` the trees carry only V2's site,
 * patched on V1's text (the sites above match the pre-V1 src and are not applied). The arm reads V1's own remote-root
 * owner (runs.ts remoteAgendaOdds over the Runner's one pool, its joint shape and iceBump, the pool's trap odds for an
 * advanced card), as step 0's `remoteOwner` did over the count's pool. Run with ARMS=V2.
 */
const V2_SITES: Patch[] = [
  [
    'ai/evaluate.ts',
    '        const agenda = runnerRootKinds(state, card)?.upgradeOnly ? 0 : plan().oneAgendaGuess && server.isRemote ? remoteAgendaOdds(state, server, card, 1 / 3) : odds.agenda;',
    [
      '        const u5odds = odds;',
      '        const agenda = U5.u5(',
      "          'V2',",
      '          () => (runnerRootKinds(state, card)?.upgradeOnly ? 0 : plan().oneAgendaGuess && server.isRemote ? remoteAgendaOdds(state, server, card, 1 / 3) : u5odds.agenda),',
      '          { V2: () => (runnerRootKinds(state, card)?.upgradeOnly ? 0 : server.isRemote ? remoteAgendaOdds(state, server, card, trapOdds(state)) : u5odds.agenda) },',
      '          U5.num',
      '        );',
    ].join('\n'),
  ],
];
/** Read when a tree is made: u5-count.ts sets the env from its ARGS (readArgs) after this module loads. */
const v2Set = () => process.env.U5_SITESET === 'v2';

/** A tree: this checkout's src copied, the one pool written in with its ARM, the sites patched (none for `ctl` and `src`). */
export function makeU5Tree(root: string, name: string): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  if (name === 'ctl' || name === 'src') return dir;
  if (name !== 'Bp' && name !== 'X' && !ARM_NAMES.includes(name)) throw new Error(`no arm ${name}`);
  const pool = readFileSync('scripts/untangle/u5-onepool.ts', 'utf8')
    .replaceAll("'../../src/ai/", "'./")
    .replaceAll("'../../src/", "'../")
    .replace("export const ARM: string = 'U5_ARM';", `export const ARM: string = '${name}';`);
  if (!pool.includes(`export const ARM: string = '${name}';`)) throw new Error('u5onepool: ARM line not found');
  writeFileSync(join(dir, 'src/ai/u5onepool.ts'), pool);
  for (const [f, imp] of Object.entries(IMPORTS)) {
    if (v2Set() && f !== 'ai/evaluate.ts') continue;
    const path = join(dir, 'src', f);
    writeFileSync(path, imp + readFileSync(path, 'utf8'));
  }
  applyPatches(dir, v2Set() ? V2_SITES : SITES, `tree ${name}`);
  return dir;
}
