import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createCardInstance } from '../src/core';
import { TurnFlag } from '../src/core/engine/cardEffects';
import { BIOROID_PAID_LOCKED } from '../src/core/engine/flags';
import { turnKey } from '../src/core/engine/helpers';
import { CardView } from '../src/ui/components/CardView';
import { ServerColumn } from '../src/ui/components/ServerColumn';
import { TurnStatusWire } from '../src/ui/components/TurnStatusWire';
import {
  GameStateContext,
  cardConditionNote,
  dividerTurnItems,
  serverRunStatus,
} from '../src/ui/liveValues';
import { TabletopHoverContext } from '../src/ui/tabletopHover';
import { newGame, startRunnerTurn } from './helpers';

describe('Turn-condition indicators (Layers 1C, 2F, 3B)', () => {
  describe('Layer 1C — Server run corner tick', () => {
    it('returns null when unrun, attempted when unsuccessful, and success once any run succeeds', () => {
      const s = newGame();
      startRunnerTurn(s);
      expect(serverRunStatus(s, 'hq')).toBeNull();

      s.runsThisTurn.push({ server: 'hq', successful: false });
      expect(serverRunStatus(s, 'hq')).toBe('attempted');
      expect(serverRunStatus(s, 'rd')).toBeNull();

      s.runsThisTurn.push({ server: 'hq', successful: true });
      expect(serverRunStatus(s, 'hq')).toBe('success');
    });

    it('renders flush SVG corner tick on ServerColumn only when run this turn', () => {
      const s = newGame();
      startRunnerTurn(s);
      const renderHq = () =>
        renderToStaticMarkup(
          <GameStateContext.Provider value={s}>
            <TabletopHoverContext.Provider value={false}>
              <ServerColumn server={s.corp.servers.hq} activePlayer="runner" perspective="runner" />
            </TabletopHoverContext.Provider>
          </GameStateContext.Provider>,
        );

      expect(renderHq()).not.toContain('server-run-tick-hq');

      s.runsThisTurn.push({ server: 'hq', successful: false });
      const attemptedHtml = renderHq();
      expect(attemptedHtml).toContain('data-testid="server-run-tick-hq"');
      expect(attemptedHtml).toContain('data-server-run-status="attempted"');

      s.runsThisTurn.push({ server: 'hq', successful: true });
      const successHtml = renderHq();
      expect(successHtml).toContain('data-testid="server-run-tick-hq"');
      expect(successHtml).toContain('data-server-run-status="success"');
    });
  });

  describe('Layer 2F — On-card ambient condition glow', () => {
    it('activates Runner rig & identity condition notes accurately', () => {
      const s = newGame();
      startRunnerTurn(s);
      const hoshiko = createCardInstance(s, '26066');
      s.runner.identity = hoshiko;
      const simulchip = createCardInstance(s, '26085');
      const boiTata = createCardInstance(s, '34071');
      const underdome = createCardInstance(s, '36016');
      const jeitinho = createCardInstance(s, '34079');
      const euler = createCardInstance(s, '26087');
      euler.installedTurn = turnKey(s);
      s.runner.rig.hardware.push(simulchip, jeitinho);
      s.runner.rig.programs.push(boiTata, euler);
      s.runner.rig.resources.push(underdome);

      expect(cardConditionNote(s, hoshiko)).toBeNull();
      expect(cardConditionNote(s, simulchip)).toBeNull();
      expect(cardConditionNote(s, boiTata)).toBeNull();
      expect(cardConditionNote(s, underdome)).toBeNull();
      expect(cardConditionNote(s, jeitinho)).toBeNull();
      expect(cardConditionNote(s, euler)).toContain('Installed this turn');

      s.turnFlags[TurnFlag.cardsAccessed] = 1;
      s.turnFlags[TurnFlag.programsTrashed] = 1;
      s.turnFlags[TurnFlag.runnerTrashedOwnInstalled] = 1;
      s.turnFlags[TurnFlag.iceRezzed] = 1;
      s.runsThisTurn.push(
        { server: 'hq', successful: true },
        { server: 'rd', successful: true },
        { server: 'archives', successful: true },
      );

      expect(cardConditionNote(s, hoshiko)).toContain('Accessed a card');
      expect(cardConditionNote(s, simulchip)).toContain('Program trashed');
      expect(cardConditionNote(s, boiTata)).toContain('Trashed your installed card');
      expect(cardConditionNote(s, underdome)).toContain('Ice rezzed');
      expect(cardConditionNote(s, jeitinho)).toContain('Ran HQ, R&D & Archives');
    });

    it('activates Corp board condition notes and never leaks private Corp glow to hidden/seen CardView', () => {
      const s = newGame();
      const nebula = createCardInstance(s, '35057');
      s.corp.identity = nebula;
      const holoMan = createCardInstance(s, '34120');
      holoMan.isRezzed = true;
      const regenesis = createCardInstance(s, '33040');
      regenesis.isRezzed = false;
      const hype = createCardInstance(s, '36055');
      hype.isRezzed = false;
      const witchHunt = createCardInstance(s, '36047');
      witchHunt.scoredTurn = turnKey(s);

      s.corp.servers.hq.root.push(holoMan, regenesis, hype);
      s.corp.archives.faceDown.push(createCardInstance(s, '30067'));
      s.corp.scoreArea.push(witchHunt);

      // Nebula needs an operation played; Holo Man & Regenesis live while 0 HQ installs / 0 archived
      expect(cardConditionNote(s, nebula)).toBeNull();
      expect(cardConditionNote(s, holoMan)).toContain('No cards installed from HQ');
      expect(cardConditionNote(s, regenesis)).toContain('No Corp cards added to Archives');
      expect(cardConditionNote(s, hype)).toBeNull();
      expect(cardConditionNote(s, witchHunt)).toContain('Scored this turn');

      s.turnFlags[TurnFlag.operationsPlayed] = 1;
      s.turnFlags[TurnFlag.installedFromHQ] = 1;
      s.turnFlags[TurnFlag.corpCardsArchived] = 1;
      s.turnFlags[TurnFlag.agendasScoredOrStolen] = 1;

      expect(cardConditionNote(s, nebula)).toContain('Operation played');
      expect(cardConditionNote(s, holoMan)).toBeNull();
      expect(cardConditionNote(s, regenesis)).toBeNull();
      expect(cardConditionNote(s, hype)).toContain('rez cost lowered by 6');

      // Verify CardView privacy: Corp sees 2F glow on unrezzed Hype Machine, Runner (hidden OR seen) never does
      const renderHype = (isFaceDown: boolean, canPeek: boolean, seen = false) =>
        renderToStaticMarkup(
          <GameStateContext.Provider value={s}>
            <TabletopHoverContext.Provider value={false}>
              <CardView card={hype} isFaceDown={isFaceDown} canPeek={canPeek} seen={seen} />
            </TabletopHoverContext.Provider>
          </GameStateContext.Provider>,
        );

      const corpHtml = renderHype(true, true, false);
      expect(corpHtml).toContain(`data-testid="condition-glow-${hype.instanceId}"`);
      expect(corpHtml).toContain('fx-cond-frame-corp');
      expect(corpHtml).toContain('fx-cond-rim-corp');
      expect(corpHtml).not.toContain('fx-cond-wash-corp');

      expect(renderHype(true, false, false)).not.toContain('condition-glow-');
      expect(renderHype(true, true, true)).not.toContain('condition-glow-');
    });
  });

  describe('Layer 3B — Ghosted wire divider (Last Turn + Global Locks)', () => {
    it('renders nothing on quiet turns and never falsely reports Trashed when Stole is true', () => {
      const s = newGame();
      expect(dividerTurnItems(s, true)).toEqual({ lastTurn: [], locks: [] });
      expect(
        renderToStaticMarkup(<TurnStatusWire state={s} viewer="corp" themeSide="corp" />),
      ).toBe('');

      // Runner ran successfully and trashed (without stealing)
      s.runnerLastTurnRuns = [{ server: 'rd', successful: true }];
      s.runnerLastTurnStoleOrTrashed = true;
      s.runnerLastTurnStole = undefined;
      expect(dividerTurnItems(s, false).lastTurn.map(x => x.id)).toEqual(['ran', 'trashed']);

      // Runner stole an agenda (runnerLastTurnStoleOrTrashed is also true, but should display Stole only)
      s.runnerLastTurnStole = true;
      expect(dividerTurnItems(s, false).lastTurn.map(x => x.id)).toEqual(['ran', 'stole']);
    });

    it('keeps DRM No HQ Run private to Corp and surfaces global locks on any turn', () => {
      const s = newGame();
      s.corp.hq.push(createCardInstance(s, '26117')); // Digital Rights Management
      s.runnerLastTurnRuns = [{ server: 'rd', successful: true }];
      s.turnFlags[TurnFlag.cannotScore] = 1;
      s.turnFlags[BIOROID_PAID_LOCKED] = 1;

      const corpHtml = renderToStaticMarkup(<TurnStatusWire state={s} viewer="corp" themeSide="corp" />);
      expect(corpHtml).toContain('data-turn-status="ran"');
      expect(corpHtml).toContain('data-turn-status="no-hq-run"');
      expect(corpHtml).toContain('data-turn-status="no-score"');
      expect(corpHtml).toContain('data-turn-status="bioroids-locked"');

      const runnerHtml = renderToStaticMarkup(<TurnStatusWire state={s} viewer="runner" themeSide="runner" />);
      expect(runnerHtml).toContain('data-turn-status="ran"');
      expect(runnerHtml).not.toContain('data-turn-status="no-hq-run"');
      expect(runnerHtml).toContain('data-turn-status="no-score"');
      expect(runnerHtml).toContain('data-turn-status="bioroids-locked"');
    });
  });
});
