/**
 * The paid test (placement.ts icePaidAt) asks for ice's rez by the Runner's next turn only where a run takes something:
 * a remote with nothing in its root holds nothing a breach accesses (rule 7.3.3: a remote's candidates are its root's
 * cards), so ice going there is paid by its install alone; its rez is due once a card goes into the root (an agenda's own
 * test, runnerTurnHold, asks it then). Before, every server's rez was asked, and on poor turns (2 credits, nothing kept for
 * other servers) every empty-remote ice option filed behind the turn's end in 22% of the decisions that had one
 * (fixes/corp-gameplan-1217/remote-first/count-e573b61e.txt).
 */
import { describe, expect, it } from 'vitest';
import { type GameState, cardDef, createCardInstance, getLegalActions } from '../src/core';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { icePaidAt } from '../src/ai/corp/placement';
import { corpCandidates } from '../src/ai/corp/candidates';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { newGame } from './helpers';

const PALISADE = '30072'; // rez 3
const CLEARINGHOUSE = '30061'; // an asset

/** The Corp's last click, 1 credit, a Palisade in HQ; remote-1 iced with an empty root (or `root` in it); no agenda anywhere. */
function board(root?: string): { s: GameState; ice: ReturnType<typeof createCardInstance> } {
  const s = newGame();
  s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'agenda' && cardDef(c).type_code !== 'ice');
  const ice = createCardInstance(s, PALISADE);
  s.corp.hq.push(ice);
  s.corp.clicks = 1;
  s.corp.credits = 1;
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [], root: root ? [createCardInstance(s, root)] : [] } as never;
  return { s, ice };
}

describe('icePaidAt: the rez is due where a run takes something', () => {
  it('a new remote and a remote with an empty root: the install alone (no ice there yet, so it costs 0)', () => {
    const { s, ice } = board();
    expect(icePaidAt(s, ice, 0, 0, null)).toBe(true);
    expect(icePaidAt(s, ice, 0, 0, 'remote-1')).toBe(true);
  });

  it('a remote with a card in its root, and HQ: the rez too (3 > 1 credit)', () => {
    const { s, ice } = board(CLEARINGHOUSE);
    expect(icePaidAt(s, ice, 0, 0, 'remote-1')).toBe(false);
    expect(icePaidAt(s, ice, 0, 0, 'hq')).toBe(false);
  });

  it('no server named (the central fallback and centralIce): the rez is asked, as before', () => {
    const { s, ice } = board();
    expect(icePaidAt(s, ice, 0, 0)).toBe(false);
  });

  it('the gameplan order files the new-remote ice in front; on a remote with an asset in its root, behind', () => {
    const at = (root?: string) => {
      const { s, ice } = board(root);
      return inDecision(s, 'corp', () => {
        expect(rezMoney(s).keep).toBe(0);
        const order = corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false });
        return (to: string) => order.find(c => c.action.type === 'INSTALL_CARD' && (c.action as { cardInstanceId: string }).cardInstanceId === ice.instanceId && ((c.action as { targetServerId?: string }).targetServerId ?? 'new') === to)?.behind;
      });
    };
    expect(at()('new')).toBe(false);
    expect(at()('remote-1')).toBe(false);
    expect(at(CLEARINGHOUSE)('remote-1')).toBe(true);
  });
});
