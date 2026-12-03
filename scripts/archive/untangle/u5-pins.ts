/**
 * Untangle U5 step 0: the pins (tests/u5Pools.test.ts) asked of an arm's tree (u5-arms.ts), so the report can say which
 * arm turns each it.fails into a pass. The pins' bodies, repeated here on the tree's own modules; measurement only.
 *
 *   npx vite-node scripts/archive/untangle/u5-pins.ts -- ARMS=Bp,A,Ac
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join, resolve } from 'node:path';
import { sampleGameSetup } from '../../../tests/sampleDecks';
import { readArgs } from '../../untangle/trees';
import { makeU5Tree } from '../../untangle/u5-arms';

readArgs();
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u5pins');
const NAMES = (process.env.ARMS ?? 'Bp,A,Ac').split(',');

async function main() {
  for (const n of NAMES) {
    const dir = makeU5Tree(root, n);
    const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
    const core = await m('core/index.ts');
    const helpers = await m('core/engine/helpers.ts');
    await m('ai/index.ts');
    const runs = await m('ai/runs.ts');
    const ev = await m('ai/effectValues.ts');
    const pools = await m('ai/corp/pools.ts');
    const pricing = await m('ai/pricing.ts');
    const type = (c: any) => core.cardDef(c).type_code;
    const newGame = (seed: number) => {
      let s = core.createInitialGameState(sampleGameSetup(seed));
      while (s.pendingPrompts.length > 0) {
        const p = s.pendingPrompts[0];
        s = core.executeAction(s, { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'mulligan', mulligan: false } });
      }
      return s;
    };
    const withHqAgendas = (seed: number, k: number) => {
      const s = newGame(seed);
      const moved = s.corp.rd.filter((c: any) => type(c) === 'agenda').slice(0, k);
      const back = s.corp.hq.slice(0, k);
      s.corp.rd = [...s.corp.rd.filter((c: any) => !moved.includes(c)), ...back];
      s.corp.hq = [...s.corp.hq.filter((c: any) => !back.includes(c)), ...moved];
      return { s, moved };
    };
    // Pin 1: the audit's probe
    const { s: known, moved } = withHqAgendas(3, 2);
    helpers.revealInHand(known, 'corp', moved);
    const without = structuredClone(known);
    without.corp.hq = without.corp.hq.filter((c: any) => !moved.some((x: any) => x.instanceId === c.instanceId));
    without.corp.knownToRunner = (without.corp.knownToRunner ?? []).filter((e: any) => !moved.some((x: any) => x.instanceId === e.id));
    const priced = runs.serverValue(known, 'rd');
    const pool = runs.serverValue(without, 'rd');
    // Pin 2: R-178
    const seen = newGame(5);
    const card = seen.corp.hq.find((c: any) => type(c) !== 'agenda');
    const before = ev.agendaOdds(structuredClone(seen)).unseen;
    helpers.revealInHand(seen, 'corp', [card]);
    const after = ev.agendaOdds(seen).unseen;
    // Pin 3: the Corp's twin
    const { s } = withHqAgendas(7, 2);
    const corp = pricing.asSide('corp', () => ev.agendaOdds(structuredClone(s)).odds);
    const rd = pools.rdAgendaOdds(s).odds;
    console.log(JSON.stringify({ arm: n, pin1: { priced, pool, pass: priced <= pool + 1e-9 }, pin2: { before, after, pass: after === before - 1 }, pin3: { corp, rd, pass: Math.abs(corp - rd) < 1e-9 } }));
  }
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
