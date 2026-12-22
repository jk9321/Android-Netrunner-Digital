/* eslint-disable @typescript-eslint/no-explicit-any */
// R-D Part 5 probe: report-47 T12 (j 231), Transfer of Wealth's walk on HQ: the line, the end, the ice
import { readFileSync, writeFileSync } from 'node:fs';
import * as core from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { deckGameSetup } from '../../../src/data/decks';
import { inDecision } from '../../../src/ai/handValues';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { paidBoard } from '../../../src/ai/runnerAI';
import { runEventOptions } from '../../../src/ai/prompts';
import { simulate } from '../../../src/ai/promptOutcome';
import { runLine } from '../../../src/ai/runner/runLine';
const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-47.json', 'utf8'));
let s: any = r.startsAt === 'state' ? structuredClone(r.state) : core.createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
const obs = createAgent('runner', 'normal') as any;
const J = Number(process.env.J ?? 231);
for (let j = 0; j < J; j++) {
  obs.observe?.(s);
  s = core.executeAction(s, r.moves[j]);
}
obs.observe?.(s);
const move = r.moves[J];
const o: any = {};
inDecision(s, 'runner', () => {
  const view = runnerDecisionView(s, obs.knownCards());
  const after = simulate(view, move)!;
  const paid = paidBoard(view, after);
  const opts = { ...runEventOptions('35017', s), memory: obs.knownCards(), wary: true };
  const a: any = runLine(paid, 'hq', opts);
  o.opts = { successBonus: opts.successBonus, successCredits: opts.successCredits, noBreach: (opts as any).noBreach };
  o.ice = paid.corp.servers.hq.ice.map((c: any) => [c.cardCode, core.cardDef(c).title, c.isRezzed, c.runnerKnows]);
  o.root = paid.corp.servers.hq.root ?? null;
  o.corpCredits = paid.corp.credits;
  o.runner = { credits: paid.runner.credits, clicks: paid.runner.clicks, tags: paid.runner.tags, grip: paid.runner.grip.length };
  o.rig = [...paid.runner.rig.programs, ...paid.runner.rig.hardware, ...paid.runner.rig.resources].map((c: any) => core.cardDef(c).title);
  o.worth = a.worth; o.line = a.line; o.end = a.end; o.parts = a.parts;
});
writeFileSync(process.env.OUT ?? '/tmp/p47.json', JSON.stringify(o, null, 1));
// What the game did next: the log lines of the moves after J
{
  let t: any = s;
  const lines: string[] = [];
  const from = t.log.length;
  for (let j = J; j < Math.min(r.moves.length, J + 25); j++) {
    try { t = core.executeAction(t, r.moves[j]); } catch { break; }
  }
  for (let k = from; k < t.log.length; k++) lines.push(t.log[k].message);
  writeFileSync((process.env.OUT ?? '/tmp/p47.json') + '.log', lines.join('\n'));
}
