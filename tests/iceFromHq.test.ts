import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgent } from '../src/ai';
import { createCardInstance, executeAction, GameState, isLegalAction } from '../src/core';
import { certainInHand, revealInHand } from '../src/core/engine/helpers';
import { updateKnowledge } from '../src/core/engine/rdKnowledge';
import { newViewIds, viewFor } from '../src/core/view';
import { TableCore } from '../src/core/table';
import { DECKS } from '../src/data/decks';
import { buildReport } from '../src/ui/bugReport';
import { type GameConfig, loadSavedGame, saveGame } from '../src/ui/savedGame';
import { giveCard, newGame } from './helpers';

// R-550: what the Runner surely knew of HQ as an ice went down. Which place a card came from and the size of HQ are open
// (rules 10.2.3a, 4.3.4), a card seen in HQ stays known (10.2.2b), and which card left is not (1.12.3).
const WALL = '30074'; // an ice
const TOWER = '30073'; // another ice
const AGENDA = '30070'; // Superconducting Hub

function board(codes: string[], seen: number[]): [GameState, string[]] {
  const s = newGame();
  s.corp.hq = [];
  s.corp.knownToRunner = [];
  s.corp.credits = 20;
  s.corp.clicks = 3;
  const ids = codes.map(c => giveCard(s, 'corp', c));
  if (seen.length) revealInHand(s, 'corp', s.corp.hq.filter((_, i) => seen.includes(i)));
  // One action, so the sightings are placed before the install (one diff an action)
  return [executeAction(s, { type: 'GAIN_CREDIT', player: 'corp' }), ids];
}
const install = (s: GameState, id: string, server = 'hq') => executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, targetServerId: server });

describe('R-550: corp.iceFromHq', () => {
  it('an ice installed from HQ keeps the ice the Runner surely knew there and the count it did not', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA, AGENDA], [0, 2]);
    expect(install(s, wall).corp.iceFromHq).toEqual({ [wall]: { unknown: 2, sure: [[WALL, 1]] } });
  });

  it('the entry is the same whichever ice went down (1.12.3)', () => {
    const [s, [wall, tower]] = board([WALL, TOWER, AGENDA], [0]);
    expect(Object.values(install(s, wall).corp.iceFromHq!)).toEqual(Object.values(install(s, tower).corp.iceFromHq!));
  });

  it('no entry where the Runner knew no ice in HQ', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [2]);
    expect(install(s, wall).corp.iceFromHq).toBeUndefined();
  });

  it('a card seen in HQ again after the install comes off the entry (10.2.2b)', () => {
    const [s, [, tower]] = board([WALL, TOWER, AGENDA], [0]);
    const down = install(s, tower);
    expect(certainInHand(down, 'corp')).toEqual([]);
    const t = structuredClone(down);
    revealInHand(t, 'corp', t.corp.hq.filter(c => c.cardCode === WALL));
    updateKnowledge(down, t);
    expect(t.corp.iceFromHq).toBeUndefined();
  });

  it('two copies seen, both seen again after the install: neither left (1.12.3)', () => {
    const [s, [, , tower]] = board([WALL, WALL, TOWER, AGENDA], [0, 1]);
    const down = install(s, tower);
    expect(down.corp.iceFromHq![tower].sure).toEqual([[WALL, 2]]);
    const t = structuredClone(down);
    revealInHand(t, 'corp', t.corp.hq.filter(c => c.cardCode === WALL));
    updateKnowledge(down, t);
    expect(t.corp.iceFromHq).toBeUndefined();
  });

  it('a copy that comes back to HQ in the open says nothing of the one that left (1.12.3)', () => {
    const [s, [, tower]] = board([WALL, TOWER, AGENDA], [0, 1]);
    const down = install(s, tower);
    const entry = down.corp.iceFromHq![tower];
    expect(entry.sure).toEqual([[TOWER, 1], [WALL, 1]]);
    for (const from of ['archives', 'play'] as const) {
      const was = structuredClone(down);
      const card = createCardInstance(was, TOWER);
      if (from === 'archives') was.corp.archives.faceUp.push({ ...card, faceUp: true });
      else was.corp.servers.rd.ice.push({ ...card, isRezzed: true });
      const now = structuredClone(was);
      if (from === 'archives') now.corp.archives.faceUp.pop();
      else now.corp.servers.rd.ice.pop();
      now.corp.hq.push(card);
      updateKnowledge(was, now);
      expect(certainInHand(now, 'corp').map(([c]) => c)).toContain(TOWER);
      expect(now.corp.iceFromHq![tower], from).toEqual(entry);
    }
  });

  it('a card that came to HQ in the same action counts as one it could not name, and so does an ice drawn and installed', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [0]);
    const drawn = (installed: 'held' | 'drawn') => {
      const t = structuredClone(s);
      const card = t.corp.rd.shift()!;
      card.cardCode = TOWER;
      (t.corp.rdNotes ??= {}).drawn = [{ owner: 'corp', id: card.instanceId, code: TOWER }];
      const hand = [...t.corp.hq, card];
      const ice = hand.find(c => c.instanceId === (installed === 'held' ? wall : card.instanceId))!;
      t.corp.hq = hand.filter(c => c !== ice);
      t.corp.servers.hq.ice.push(ice);
      updateKnowledge(s, t);
      return t.corp.iceFromHq?.[ice.instanceId];
    };
    expect(drawn('held')).toEqual({ unknown: 3, sure: [[WALL, 1]] });
    expect(drawn('drawn')).toEqual(drawn('held'));
  });

  it('a second ice reads HQ as it is then, and the first entry stays', () => {
    const [s, [wall, tower]] = board([WALL, TOWER, TOWER, AGENDA], [0, 1, 2]);
    const t = install(install(s, wall), tower, 'rd');
    expect(t.corp.iceFromHq![wall]).toEqual({ unknown: 1, sure: [[TOWER, 2], [WALL, 1]] });
    // One of the three seen ice left unseen: no code is sure by itself but one of the two TOWERs
    expect(t.corp.iceFromHq![tower]).toEqual({ unknown: 2, sure: [[TOWER, 1]] });
  });

  it('the entry goes when the ice is rezzed, or leaves play (1.12.1)', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [0]);
    const down = install(s, wall);
    const rezzed = structuredClone(down);
    for (const c of rezzed.corp.servers.hq.ice) c.isRezzed = true;
    expect(executeAction(rezzed, { type: 'GAIN_CREDIT', player: 'corp' }).corp.iceFromHq).toBeUndefined();
    const back = structuredClone(down);
    back.corp.hq.push(...back.corp.servers.hq.ice.splice(0));
    expect(executeAction(back, { type: 'GAIN_CREDIT', player: 'corp' }).corp.iceFromHq).toBeUndefined();
  });

  it('survives a save, and neither side is sent it', () => {
    const [s, [wall]] = board([WALL, TOWER, AGENDA], [0]);
    const down = install(s, wall);
    expect(JSON.parse(JSON.stringify(down)).corp.iceFromHq).toEqual(down.corp.iceFromHq);
    for (const side of ['corp', 'runner'] as const) expect(JSON.stringify(viewFor(down, side, newViewIds(), 'g').view)).not.toContain('iceFromHq');
  });
});

describe('R-550: games from before corp.iceFromHq', () => {
  const config: GameConfig = { seed: 1, corpDeck: DECKS.find(d => d.side === 'corp')!, runnerDeck: DECKS.find(d => d.side === 'runner')!, ai: 'runner', difficulty: 'normal' };
  const table = { runSerial: 0, passedRezWindows: [], hotseatSide: 'corp' as const, accessed: { corp: [], runner: [], both: [] }, ids: { corp: newViewIds(), runner: newViewIds() } };
  afterEach(() => vi.unstubAllGlobals());

  it('an old save without corp.iceFromHq loads and plays on, and keeps the record from there', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
    const [s, [wall, tower]] = board([WALL, WALL, TOWER, AGENDA], [0, 1]);
    const old = structuredClone(install(s, wall));
    delete old.corp.iceFromHq;
    expect(saveGame({ config, state: old, table })).toBe(true);
    const core = new TableCore(loadSavedGame()!.state, 'g');
    expect(core.state).toEqual(JSON.parse(JSON.stringify(old)));
    const step = core.step({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: tower, targetServerId: 'rd' }, false);
    if (step?.kind !== 'move') throw new Error('not a move');
    expect(Object.keys(step.next.corp.iceFromHq!)).toEqual([tower]); // the ice from before the save stays unknown
  });

  it('an old bug report without corp.iceFromHq loads, and the Runner plays on from it', async () => {
    const report = JSON.parse(readFileSync(new URL('./fixtures/bug-report-17-fermenters.json', import.meta.url), 'utf8')) as GameState;
    expect('iceFromHq' in report.corp).toBe(false);
    const { game } = await buildReport({ description: 'An old report, sent again', screen: 'game', game: { config, state: report } });
    const snapshot = JSON.parse(gunzipSync(Buffer.from(game!.snapshot!, 'base64')).toString('utf8')) as { state: GameState };
    const { state } = new TableCore(snapshot.state, 'g');
    const pick = createAgent('runner').chooseAction(state)!;
    expect(isLegalAction(state, pick)).toBe(true);
    expect(executeAction(state, pick).corp.iceFromHq).toBeUndefined();
  });
});
