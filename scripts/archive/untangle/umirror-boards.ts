/**
 * Untangle U-M step 0 (brief u-mirror-count.md, section "Added 2026-12-01 05:59Z"): the U-CP1 exploit hunt's boards
 * (adversarial/2026-12-01-u-cp1-hunt/states), each asked of a fresh Normal Corp in three trees, as the hunt's creply.ts
 * asked them: `Bp` (beta with umirror-arms.ts's hooks: the money step's pick, the look-ahead's and the fires), `noMoney`
 * (beta with plan.corpDebts.moneyStep off: the debt-off answer, E1's expected one) and `B9` (the arm: an agenda may go over
 * a root card, F157). Local only (one decision a board).
 *   E1 (F156): a501-T4-k1 (expected debt-off: Spin Doctor@remote-3), n518-T15-k1 (expected: Sleipnir@remote-8), a512-T6-k1 (support)
 *   B9 (F157): a510-T15-k1 (batch 510, R&D at 3, 3 Offworld Office in HQ, Urtica Cipher in the scoring remote)
 *   npx vite-node scripts/archive/untangle/umirror-boards.ts -- [STATES=<dir>] [BOARDS=a501-T4-k1,...]
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadTree } from '../../runner-rework/facts-trees';
import { key, makeTree, readArgs } from '../../untangle/trees';
import { BP_PATCHES, ITEMS } from '../../untangle/umirror-arms';

readArgs();
const STATES = process.env.STATES ?? '/mnt/project-files/adversarial/2026-12-01-u-cp1-hunt/states';
const BOARDS = (process.env.BOARDS ?? 'a501-T4-k1,n518-T15-k1,a512-T6-k1,a510-T15-k1').split(',');
const G = globalThis as any;

async function main() {
  const root = resolve(process.env.TROOT ?? 'node_modules/.cache/umirror-boards');
  const bp = await loadTree('Bp', makeTree(root, 'Bp', BP_PATCHES));
  const noMoney = await loadTree('noMoney', makeTree(root, 'noMoney', []));
  noMoney.synergy.applyPlanOff('corpDebts.moneyStep');
  const b9 = await loadTree('B9', makeTree(root, 'B9', ITEMS.B9.arm));
  const title = (s: any, a: any) => {
    if (!a) return 'null';
    const all = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap((v: any) => [...v.root, ...v.ice])];
    const c = all.find((x: any) => x.instanceId === a.cardInstanceId);
    return `${a.type}${c ? ' ' + (bp.core.getCardDefinition(c.cardCode)?.title ?? c.cardCode) : ''}${a.targetServerId ? '@' + a.targetServerId : a.asNewRemote ? '@new' : ''}`;
  };
  for (const b of BOARDS) {
    const raw = JSON.parse(readFileSync(join(STATES, `${b}.json`), 'utf8'));
    const s = raw.state ?? raw;
    const fired = new Set<string>();
    let money: any = null;
    let plan: string | null = null;
    G.__um = (n: string) => void fired.add(n);
    G.__umPlan = (p: string) => void (plan ??= p);
    G.__umMoney = (m: any, p: any, l: any) => void (money = { m, p, l });
    bp.clear();
    const a = bp.createAgent('corp', 'normal').chooseAction(structuredClone(s));
    G.__um = G.__umPlan = G.__umMoney = undefined;
    noMoney.clear();
    const off = noMoney.createAgent('corp', 'normal').chooseAction(structuredClone(s));
    b9.clear();
    const arm = b9.createAgent('corp', 'normal').chooseAction(structuredClone(s));
    console.log(
      JSON.stringify({
        board: b,
        T: s.turnNumber,
        score: `${s.corp.score}-${s.runner.score}`,
        credits: s.corp.credits,
        clicks: s.corp.clicks,
        rd: s.corp.rd.length,
        path: plan,
        played: title(s, a),
        moneyStep: money ? { money: title(s, money.m), planned: title(s, money.p), lineFirst: title(s, money.l) } : null,
        debtOff: title(s, off),
        B9arm: title(s, arm),
        B9changes: key(arm) !== key(a),
        fired: [...fired].sort(),
      }),
    );
  }
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
