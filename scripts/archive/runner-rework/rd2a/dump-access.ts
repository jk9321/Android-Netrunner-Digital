/**
 * R-D 2a pins (brief runner-rework/briefs/rd-2a-trash-steal-tax.md rev 1, section 5): plays a dumped board's Runner turn
 * on this tree's AI (both sides Normal) to the first Runner access_trash prompt on the card `CODE` and writes that board
 * (the prompt open) to `OUT`, for tests/fixtures/rd2a/.
 *   BOARD=t13.json CODE=35051 OUT=tests/fixtures/rd2a/x.json npx vite-node scripts/archive/runner-rework/rd2a/dump-access.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { activePrompt, findCardAnywhere, type GameState } from '../../../../src/core';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';

const board: GameState = JSON.parse(readFileSync(process.env.BOARD!, 'utf8'));
const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
const g = new GameRunner(board, agents as any);
for (let k = 0; k < 400 && g.state.turnNumber === board.turnNumber && !g.state.winner; k++) {
  const p = activePrompt(g.state);
  if (p?.side === 'runner' && p.kind === 'access_trash' && findCardAnywhere(g.state, p.cardInstanceId)?.cardCode === process.env.CODE) {
    writeFileSync(process.env.OUT!, JSON.stringify(g.state));
    console.log(`wrote ${process.env.OUT} at T${g.state.turnNumber}: ${p.message} (credits ${g.state.runner.credits}, clicks ${g.state.runner.clicks})`);
    process.exit(0);
  }
  g.step();
}
console.log('no such prompt');
process.exit(1);
