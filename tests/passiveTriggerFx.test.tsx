import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GameState,
  SignalEntry,
  createCardInstance,
  executeAction,
  getCardScript,
  newViewIds,
  viewFor,
} from '../src/core';
import { emitSignal, newSignals } from '../src/core/engine/signals';
import { CardView } from '../src/ui/components/CardView';
import { GameStateContext, cardTurnLimitStatus } from '../src/ui/liveValues';
import { TabletopHoverContext } from '../src/ui/tabletopHover';
import { clearTableFx, detectTableFx, emitTableFx } from '../src/ui/tableFx';
import {
  answer,
  cont,
  giveCard,
  installCorpForTest,
  installIceForTest,
  newGame,
  passTurn,
  rezForTest,
  run,
  runIntoFirstIce,
  runnerInstall,
  startRunnerTurn,
} from './helpers';

const ZENIT_CHIP = '33079'; // Hardware: firstEachTurn successful central run -> draw 1
const TRANQUILITY = '26105'; // Upgrade: server-bucketed firstEachTurn root install
const NICO = '30037'; // Asset: uncapped start-of-turn drip (no 1/turn cap)
const OFFWORLD = '30067'; // Agenda
const DZMZ_OPTIMIZER = '30022'; // Hardware: first program installed each turn costs 1 less
const LILYPAD = '34023'; // Hardware: firstEachTurn program install -> may draw 1
const UMBRELLA = '34027'; // Program: Decoder Weapon (str 5), onBreakUsed -> each player may draw 1
const BOTULUS = '30004'; // Program: Trojan hosted on ice
const WHITESPACE = '30074'; // Ice: Code Gate (str 0)
const CLEAVER = '30006'; // Program: Fracter (install cost 3)

/** Completes an uniced run through approach -> successful -> breach end. */
function completeSuccessfulRun(state: GameState, serverId: string): GameState {
  let s = run(state, serverId);
  for (let i = 0; i < 8 && s.activeRun; i++) {
    if (s.pendingPrompts.length > 0) break;
    s = cont(s);
  }
  return s;
}

afterEach(() => {
  clearTableFx();
});

describe('passive card firing signals & Top Rail turn-limit status', () => {
  it('emits card_fired when a passive board permanent triggers, and skips on repeat same turn (Zenit Chip)', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    const [afterInstall, zenitId] = runnerInstall(s, ZENIT_CHIP);
    s = afterInstall;
    const zenit = s.runner.rig.hardware.find(c => c.instanceId === zenitId)!;
    expect(cardTurnLimitStatus(s, zenit)).toBe('armed');

    // First successful central run triggers Zenit Chip -> emits card_fired & marks spent
    const before = s;
    s = completeSuccessfulRun(s, 'archives');
    const fired = newSignals(before, s).filter(x => x.type === 'card_fired' && x.cardId === zenitId);
    expect(fired).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'runner', cardId: zenitId, cardCode: ZENIT_CHIP }),
    ]);

    const fx = detectTableFx(before, s, null);
    expect(fx.passiveTriggers).toEqual([{ cardId: zenitId, side: 'runner', cardCode: ZENIT_CHIP }]);
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === zenitId)!)).toBe('spent');

    // Second central run same turn: Zenit does not fire again
    const before2 = s;
    s = completeSuccessfulRun(s, 'archives');
    expect(newSignals(before2, s).filter(x => x.type === 'card_fired' && x.cardId === zenitId)).toEqual([]);

    // Passing the turn re-arms the Top Rail
    s = passTurn(s);
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === zenitId)!)).toBe('armed');
  });

  it('DZMZ Optimizer shows Top Rail armed -> spent -> re-armed and fires card_fired when discounting first program install', () => {
    let s = newGame();
    startRunnerTurn(s);
    const [afterDzmz, dzmzId] = runnerInstall(s, DZMZ_OPTIMIZER);
    s = afterDzmz;
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === dzmzId)!)).toBe('armed');

    // First program install of the turn applies DZMZ's -1c discount -> fires card_fired and dims Top Rail to spent
    const beforeInstall = s;
    const [afterProg] = runnerInstall(s, CLEAVER);
    s = afterProg;
    expect(newSignals(beforeInstall, s).filter(x => x.type === 'card_fired' && x.cardId === dzmzId)).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'runner', cardId: dzmzId, cardCode: DZMZ_OPTIMIZER }),
    ]);
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === dzmzId)!)).toBe('spent');

    // Second program install same turn: DZMZ does not fire again
    const beforeSecond = s;
    const [afterProg2] = runnerInstall(s, CLEAVER);
    s = afterProg2;
    expect(newSignals(beforeSecond, s).filter(x => x.type === 'card_fired' && x.cardId === dzmzId)).toEqual([]);

    // Passing the turn re-arms DZMZ Optimizer
    s = passTurn(s);
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === dzmzId)!)).toBe('armed');
  });

  it('LilyPAD triggers Split Rim Trace when its draw prompt opens and fires card_fired when drawing', () => {
    let s = newGame();
    startRunnerTurn(s);
    const [afterLily, lilyId] = runnerInstall(s, LILYPAD);
    s = afterLily;
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === lilyId)!)).toBe('armed');

    // Installing first program triggers LilyPAD's prompt -> viewer-local passiveTriggers fires & Top Rail dims to spent
    const beforeProg = s;
    const [afterProg] = runnerInstall(s, CLEAVER);
    s = afterProg;
    expect(detectTableFx(beforeProg, s, null).passiveTriggers).toContainEqual({
      cardId: lilyId,
      side: 'runner',
      cardCode: LILYPAD,
    });
    expect(cardTurnLimitStatus(s, s.runner.rig.hardware.find(c => c.instanceId === lilyId)!)).toBe('spent');

    // Accepting "Draw 1 card" resolves the draw and emits card_fired on LilyPAD
    const beforeDraw = s;
    s = answer(s, { kind: 'effect_choice', optionId: 'yes' });
    expect(newSignals(beforeDraw, s).filter(x => x.type === 'card_fired' && x.cardId === lilyId)).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'runner', cardId: lilyId, cardCode: LILYPAD }),
    ]);
  });

  it('Umbrella triggers Split Rim Trace on break prompt and fires card_fired when either player draws', () => {
    let s = newGame();
    const iceId = installIceForTest(s, WHITESPACE, 'hq', true);
    startRunnerTurn(s);
    const [s1, umbrellaId] = runnerInstall(s, UMBRELLA);
    const [s2] = runnerInstall(s1, BOTULUS, iceId);
    s = s2;
    s.runner.credits = 20;
    s = runIntoFirstIce(s, 'hq');

    // Breaking a subroutine with Umbrella opens its draw prompt -> viewer-local passiveTriggers fires on Umbrella
    const beforeBreak = s;
    s = executeAction(s, {
      type: 'BREAK_SUBROUTINE',
      player: 'runner',
      breakerInstanceId: umbrellaId,
      subroutineIndices: [0],
    });
    expect(detectTableFx(beforeBreak, s, null).passiveTriggers).toContainEqual({
      cardId: umbrellaId,
      side: 'runner',
      cardCode: UMBRELLA,
    });

    // Runner accepts Umbrella draw -> fires card_fired on Umbrella
    const beforeRunnerDraw = s;
    s = answer(s, { kind: 'effect_choice', optionId: 'yes' });
    expect(newSignals(beforeRunnerDraw, s).filter(x => x.type === 'card_fired' && x.cardId === umbrellaId)).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'runner', cardId: umbrellaId, cardCode: UMBRELLA }),
    ]);

    // Corp accepts Umbrella draw -> fires card_fired on Umbrella
    const beforeCorpDraw = s;
    s = answer(s, { kind: 'effect_choice', optionId: 'yes' });
    expect(newSignals(beforeCorpDraw, s).filter(x => x.type === 'card_fired' && x.cardId === umbrellaId)).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'runner', cardId: umbrellaId, cardCode: UMBRELLA }),
    ]);
  });

  it('tracks server-bucketed firstEachTurn upgrades, fires on prompt resolution, and ignores unrezzed/uncapped cards', () => {
    let s = newGame();
    const trqId = installCorpForTest(s, TRANQUILITY, 'remote-10');
    const nicoId = installCorpForTest(s, NICO, 'remote-11');
    s = rezForTest(s, nicoId);

    // Unrezzed upgrade gets no rail; uncapped rezzed asset gets no rail
    const unrezzedTrq = s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!;
    const rezzedNico = s.corp.servers['remote-11'].root.find(c => c.instanceId === nicoId)!;
    expect(cardTurnLimitStatus(s, unrezzedTrq)).toBeNull();
    expect(cardTurnLimitStatus(s, rezzedNico)).toBeNull();

    // Rezzing Tranquility Home Grid arms its Top Rail
    s = rezForTest(s, trqId);
    expect(cardTurnLimitStatus(s, s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!)).toBe('armed');

    // Installing in a DIFFERENT server keeps remote-10's Tranquility armed
    const off1 = giveCard(s, 'corp', OFFWORLD);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: off1, asNewRemote: true });
    expect(cardTurnLimitStatus(s, s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!)).toBe('armed');

    // Installing in remote-10 spends Tranquility Home Grid's Top Rail and queues its choice prompt
    const off2 = giveCard(s, 'corp', OFFWORLD);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: off2, targetServerId: 'remote-10' });
    expect(cardTurnLimitStatus(s, s.corp.servers['remote-10'].root.find(c => c.instanceId === trqId)!)).toBe('spent');

    // Answering the prompt resolves Tranquility Home Grid and emits card_fired
    const beforeAnswer = s;
    s = answer(s, { kind: 'effect_choice', optionId: 'credits' });
    expect(newSignals(beforeAnswer, s).filter(x => x.type === 'card_fired' && x.cardId === trqId)).toEqual([
      expect.objectContaining({ type: 'card_fired', side: 'corp', cardId: trqId, cardCode: TRANQUILITY }),
    ]);
  });

  it('covers every once-per-turn / first-each-turn scripted permanent and identity across all card sets', () => {
    const files = fs.readdirSync('src/data').filter(f => f.endsWith('-cards.json'));
    const permTypes = new Set(['identity', 'asset', 'upgrade', 'agenda', 'hardware', 'resource', 'program', 'ice']);
    const missing: string[] = [];

    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(`src/data/${file}`, 'utf8'));
      const cards = Array.isArray(raw) ? raw : (raw.data ?? []);
      for (const c of cards) {
        if (!permTypes.has(c.type_code) || !getCardScript(c.code)) continue;
        const text = String(c.text ?? '').toLowerCase();
        if (!/once per turn|first\s+[^.]{1,90}(?:each turn|during each of (?:their|your) turns)/.test(text)) continue;

        const s = newGame();
        const inst = createCardInstance(s, c.code);
        inst.isRezzed = true;
        inst.faceUp = true;
        if (c.type_code === 'identity') {
          if (c.side_code === 'corp') s.corp.identity = inst;
          else s.runner.identity = inst;
        } else if (c.side_code === 'corp') {
          if (c.type_code === 'agenda') s.corp.scoreArea.push(inst);
          else if (c.type_code === 'ice') s.corp.servers.hq.ice.push(inst);
          else s.corp.servers.hq.root.push(inst);
        } else {
          if (c.type_code === 'program') s.runner.rig.programs.push(inst);
          else if (c.type_code === 'hardware') s.runner.rig.hardware.push(inst);
          else s.runner.rig.resources.push(inst);
        }
        let status = cardTurnLimitStatus(s, inst);
        // Double-sided identities (e.g. Nebula) may only carry the once-per-turn cap on their flipped face
        if (status === null && c.type_code === 'identity') {
          inst.flipped = true;
          status = cardTurnLimitStatus(s, inst);
        }
        if (status !== 'armed') {
          missing.push(`${c.code} [${c.side_code}/${c.type_code}] ${c.title}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('renders Mercury identity once-per-turn Top Rail in CardView even when rendered with notInstalled', () => {
    const s = newGame();
    startRunnerTurn(s);
    const mercury = createCardInstance(s, '34010');
    s.runner.identity = mercury;

    const renderId = () =>
      renderToStaticMarkup(
        <GameStateContext.Provider value={s}>
          <TabletopHoverContext.Provider value={true}>
            <CardView card={mercury} size="fit" notInstalled />
          </TabletopHoverContext.Provider>
        </GameStateContext.Provider>,
      );

    expect(cardTurnLimitStatus(s, mercury)).toBe('armed');
    const armedHtml = renderId();
    expect(armedHtml).toContain(`data-testid="turn-rail-${mercury.instanceId}"`);
    expect(armedHtml).toContain('data-turn-rail="armed"');

    // Once used, Top Rail dims to spent
    s.turnFlags[`once:${mercury.instanceId}:0`] = 1;
    expect(cardTurnLimitStatus(s, mercury)).toBe('spent');
    expect(renderId()).toContain('data-turn-rail="spent"');
  });

  it('redacts card_fired in multiplayer views: keeps id/code when faceup, strips both when hidden', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    const [afterInstall, zenitId] = runnerInstall(s, ZENIT_CHIP);
    s = completeSuccessfulRun(afterInstall, 'archives');

    // Faceup Runner card is visible to both views with remapped viewer ids
    for (const side of ['corp', 'runner'] as const) {
      const v = viewFor(s, side, newViewIds(), 'g');
      const sg = v.view.signals!.filter(x => x.type === 'card_fired').at(-1) as Extract<SignalEntry, { type: 'card_fired' }>;
      expect(v.ids.real[sg.cardId!]).toBe(zenitId);
      expect(sg.cardCode).toBe(ZENIT_CHIP);
    }

    // A signal referencing a hidden card in HQ has both cardId and cardCode stripped from the Runner's view
    const hiddenCard = s.corp.hq[0];
    emitSignal(s, { type: 'card_fired', side: 'corp', cardId: hiddenCard.instanceId, cardCode: hiddenCard.cardCode });
    const runnerView = viewFor(s, 'runner', newViewIds(), 'g');
    const redacted = runnerView.view.signals!.at(-1) as Extract<SignalEntry, { type: 'card_fired' }>;
    expect(redacted.type).toBe('card_fired');
    expect(redacted.cardId).toBeUndefined();
    expect(redacted.cardCode).toBeUndefined();
    expect(JSON.stringify(runnerView.view.signals)).not.toMatch(/inst-/);
  });

  it('renders Top Rail armed/spent states and Split Rim Trace markup on CardView when triggered', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 20;
    const [afterInstall, zenitId] = runnerInstall(s, ZENIT_CHIP);
    s = afterInstall;
    const zenit = s.runner.rig.hardware.find(c => c.instanceId === zenitId)!;

    const armedHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <TabletopHoverContext.Provider value={true}>
          <CardView card={zenit} />
        </TabletopHoverContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(armedHtml).toContain(`data-testid="turn-rail-${zenitId}"`);
    expect(armedHtml).toContain('data-turn-rail="armed"');
    expect(armedHtml).toContain('fx-turn-rail-armed-runner');
    expect(armedHtml).not.toContain(`data-testid="card-trigger-fx-${zenitId}"`);

    // Trigger Zenit Chip via a successful run and emit table FX
    const before = s;
    s = completeSuccessfulRun(s, 'archives');
    const updatedZenit = s.runner.rig.hardware.find(c => c.instanceId === zenitId)!;
    emitTableFx(before, s, null);

    const triggeredHtml = renderToStaticMarkup(
      <GameStateContext.Provider value={s}>
        <TabletopHoverContext.Provider value={true}>
          <CardView card={updatedZenit} />
        </TabletopHoverContext.Provider>
      </GameStateContext.Provider>,
    );
    expect(triggeredHtml).toContain(`data-testid="turn-rail-${zenitId}"`);
    expect(triggeredHtml).toContain('data-turn-rail="spent"');
    expect(triggeredHtml).toContain('fx-turn-rail-spent');
    expect(triggeredHtml).toContain(`data-testid="card-trigger-fx-${zenitId}"`);
    expect(triggeredHtml).toContain('data-trigger-side="runner"');
  });
});
