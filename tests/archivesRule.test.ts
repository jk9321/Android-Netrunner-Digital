import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, activePrompt, cardDef, executeAction, findCardAnywhere } from '../src/core';

/**
 * Jeff's Archives rule ("never discard an agenda while a non-agenda is available"; archivesRuleAnswers in
 * src/ai/prompts.ts, a stopgap until tracker F239 prices an archived agenda as the Runner reads it). A card trashed from
 * HQ goes to Archives (rules 5.5.2a), where any later breach of Archives accesses it (7.4.1d) and the Runner must steal
 * an agenda it accesses (1.17.3d). Boards from the misplay scan's reference batch 48287212100 (beta ab0045ae, misplay-scan/
 * ref-batch-48287212100/read.md), at the start of the Corp turn of the alarm.
 */
const board = (name: string): GameState => JSON.parse(readFileSync(`tests/fixtures/archives-rule/${name}.json`, 'utf8'));
const titles = (s: GameState, ids: string[]) => ids.map(id => cardDef(findCardAnywhere(s, id)!));
const pick = (s: GameState) => {
  const a = new SimpleCorpAI().chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
  return a.choice.kind === 'effect_cards' ? titles(s, a.choice.cardInstanceIds) : [];
};

describe("Jeff's Archives rule on the Corp's picks of cards from HQ", () => {

  it("Plutus's rez cost (3 of KPI, Kessleroid, Off the Books, Greenmail) trashes one agenda, the one it must", () => {
    const s = board('plutus-s3133-t4');
    const plutus = Object.values(s.corp.servers).flatMap(v => v.root).find(c => cardDef(c).title === 'Plutus')!;
    let t = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: plutus.instanceId });
    const cost = activePrompt(t)!;
    t = executeAction(t, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: cost.id, choice: { kind: 'effect_choice', optionId: 'hq' } });
    const trashed = pick(t);
    expect(trashed).toHaveLength(3);
    expect(trashed.filter(c => c.type_code === 'agenda')).toHaveLength(1);
  });

  it('the discard to hand size (5.6.3a) keeps the agendas while Seamless Launch or Event Horizon can go (Thule, round 2 corp-1 step 1 pair 24)', () => {
    // 7 cards, 4 of them agendas: discarding 2 leaves 2 non-agendas to send first. Discarded cards go to Archives (5.5.2a)
    const s = board('discard-thule-corp1-p24');
    const p = activePrompt(s);
    expect(p?.kind).toBe('discard');
    const a = new SimpleCorpAI().chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
    const ids = a.choice.kind === 'discard' ? a.choice.cardInstanceIds : [];
    expect(ids).toHaveLength(2);
    expect(titles(s, ids).filter(c => c.type_code === 'agenda')).toHaveLength(0);
  });
});
