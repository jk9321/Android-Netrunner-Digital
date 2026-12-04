/**
 * R-C2 Part 3 step 0 (d) (brief runner-rework/briefs/rc2-part3-terms.md rev 1, S2, S7): I77 (a) read turn by turn on the
 * base tree (REMOVE_TAG at its flat 1.2 / 0.3) and on the tag arm (F5 off: REMOVE_TAG is the board's difference), the
 * board of tests/rc2Pins.test.ts's #77 (a) pin (issue-77.json move 148, T8: 4 clicks, 1 credit, 1 tag, 5 cards, Orbital
 * Superiority in remote-1). At each Runner main board: the tag clock's per-turn loss and regime, REMOVE_TAG's row and
 * rank, the top row and the pick. Local, single board (RULE-MEASUREMENT-SCRIPTS: the container keeps single-board traces).
 *   npx vite-node scripts/archive/runner-rework/rc2/part3-tag-i77.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARMS, HOOKS, type Tree, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

const AT = Number(process.env.AT ?? 148);
const FILE = process.env.FILE ?? 'tests/fixtures/runner-issues/issue-77.json';
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function boardBefore(t: Tree, runner: any): any {
  const r = JSON.parse(readFileSync(FILE, 'utf8'));
  let s = t.core.createInitialGameState(t.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  for (let i = 0; i < AT; i++) {
    runner.observe?.(s);
    s = t.core.executeAction(s, r.moves[i]);
  }
  runner.observe?.(s);
  return structuredClone(s);
}
const label = (t: Tree, s: any, a: any) => {
  const id = a?.cardInstanceId;
  const c = id ? t.core.findCardAnywhere(s, id) : null;
  return `${a?.type}${c ? ` ${t.core.cardDef(c).title}` : ''}${a?.targetServerId ? ` ${a.targetServerId}` : ''}`;
};

function play(t: Tree) {
  t.clear();
  const runner = t.createAgent('runner', 'normal');
  const s0 = boardBefore(t, runner);
  const g = new t.GameRunner(s0, { runner, corp: t.createAgent('corp', 'normal') });
  const turn = s0.turnNumber;
  console.log(`\n## ${t.name}`);
  for (let k = 0; k < 3000 && !g.state.winner && g.state.turnNumber === turn; k++) {
    const s = g.state;
    const main = s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && s.runner.clicks > 0 && t.core.actingSide(s) === 'runner';
    if (main) {
      const ev = t.m['ai/evaluate.ts'];
      const rank = runner.rankMainActions(s);
      const i = rank.findIndex((x: any) => x.action.type === 'REMOVE_TAG');
      const p = s.runner.tags > 0 ? ev.tagLossPerTurn(s, 'runner', 0) : 0;
      const regime = s.runner.tags === 0 ? '-' : 1.5 * p <= 3.25 ? 'A' : p <= 6.5 ? 'B' : 'C';
      console.log(
        `T${s.turnNumber} clicks ${s.runner.clicks} credits ${s.runner.credits} tags ${s.runner.tags} grip ${s.runner.grip.length}; perTurn ${r3(p)} (${regime}), tagsWorth ${r3(ev.tagsWorth(s, 'runner'))}; ` +
          `REMOVE_TAG ${i < 0 ? 'not legal' : `${r3(rank[i].score)} (rank ${i + 1})`}; top ${rank.slice(0, 4).map((x: any) => `${label(t, s, x.action)} ${r3(x.score)}`).join(' | ')}`,
      );
    }
    runner.observe?.(s);
    if (!g.step()) break;
    if (main || g.last?.player === 'runner') console.log(`  -> ${label(t, s, g.last)}`);
  }
  const e = g.state;
  const orbital = e.corp.servers['remote-1']?.root.some((c: any) => t.core.cardDef(c).title === 'Orbital Superiority') ?? false;
  console.log(`end: tags ${e.runner.tags}, grip ${e.runner.grip.length}, Orbital still in remote-1 ${orbital}; pin ${e.winner === 'runner' || !orbital || e.runner.tags === 0 || e.runner.grip.length >= 4 ? 'passes' : 'FAILS'}`);
}

async function main() {
  const root = join(tmpdir(), 'rc2-p3-i77');
  const base = await loadTree('base', makeTree(root, 'base', HOOKS));
  const tag = await loadTree('tag arm', makeTree(root, 'tag', [...HOOKS, ...ARMS.tag]));
  play(base);
  play(tag);
}
main();
