/** Trace R-384's Corp INSTALL_CARD agendas into facedown Archives: replays FILE at k (seed + 7919k), beta Normal v Normal. */
import { readFileSync } from 'node:fs';
import { type GameState, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${process.env.FILE}`, 'utf8'));
const k = Number(process.env.K);
const gr = new GameRunner(createInitialGameState(deckGameSetup(report.config.seed + 7919 * k, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const name = (s: GameState, id: string) => { const c = [...s.corp.hq, ...s.corp.archives.faceDown, ...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(c => c.instanceId === id); return c ? cardDef(c).title : id; };
for (let n = 0; n < 20000 && !gr.state.winner && gr.state.turnNumber <= Number(process.env.UPTO ?? 12); n++) {
  const b = gr.state;
  const before = new Set(b.corp.archives.faceDown.map(c => c.instanceId));
  if (!gr.step()) break;
  const s = gr.state;
  const added = s.corp.archives.faceDown.filter(c => !before.has(c.instanceId));
  if (added.length && gr.last?.type === 'INSTALL_CARD') {
    const a = gr.last as { cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean; trashFirst?: string[] };
    console.log(`T${b.turnNumber} install ${name(b, a.cardInstanceId)} -> ${a.asNewRemote ? 'new' : a.targetServerId} trashFirst ${JSON.stringify(a.trashFirst ?? [])} added ${added.map(c => cardDef(c).title + '(' + cardDef(c).type_code + ')').join(', ')}`);
    if (a.targetServerId) console.log('   root before: ' + (b.corp.servers[a.targetServerId]?.root ?? []).map(c => cardDef(c).title + ':' + cardDef(c).type_code).join(', '));
  }
}
