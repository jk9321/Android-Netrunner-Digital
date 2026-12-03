/**
 * I83 bar 4 (brief rev 1, the trim): R-105's upkeep skip rate, beta 9be4230 against this checkout, over every action of
 * every human-game file, with the checked walk on (handUpkeepCheck: each skip taken is walked too and must agree).
 * Needs node_modules/.cache/i83diag/base (git archive 9be4230 src).
 *   npx vite-node scripts/archive/runner-rework/i83/skip-rate.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadTree } from '../../../runner-rework/facts-trees';
import * as core from '../../../../src/core';
import * as decks from '../../../../src/data/decks';
import * as helpers from '../../../../src/core/engine/helpers';

const R = 'node_modules/.cache/i83diag';
const base = await loadTree('base', join(R, 'base'));
const hb = await import(/* @vite-ignore */ join(process.cwd(), R, 'base/src/core/engine/helpers.ts'));
const trees: [string, any, any, any][] = [['base', base.core, base.decks, hb], ['branch', core, decks, helpers]];
for (const [name, c, d, h] of trees) {
  h.handUpkeepCheck.on = true;
  let actions = 0;
  for (const f of readdirSync('tests/fixtures/human-games').filter(f => f.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${f}`, 'utf8'));
    let s = c.createInitialGameState(d.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    for (const m of report.moves) {
      try {
        s = c.executeAction(s, m);
        actions++;
      } catch {
        break;
      }
    }
  }
  console.log(name, JSON.stringify({ actions, skips: h.handUpkeepCheck.checked, failures: h.handUpkeepCheck.failures.length }));
}
