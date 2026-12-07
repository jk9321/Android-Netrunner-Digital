import { describe, expect, it } from 'vitest';
import '../src/ai';
import { agendaWorth, archivedAgendaLoss, evaluate, keepValue } from '../src/ai/evaluate';
import { cardDef } from '../src/core';
import { asSide, plan, P } from '../src/ai/pricing';
import { playedWorth } from '../src/ai/handValues';
import { iceWorth, placedIceWorth } from '../src/ai/iceValues';
import { offeredIceServers } from '../src/ai/corp/candidates';
import { pointValue } from '../src/ai/valueModel';
import { createCardInstance } from '../src/core';
import { installIceForTest, newGame } from './helpers';
import { runSuccess, stealOdds } from '../src/ai/effectValues';
import { K } from '../src/ai/params';

const PALISADE = '30072';

/** A remote with two rezzed Palisades the rig can't break, and a bare one. */
function remotes() {
  const s = newGame();
  s.runner.rig.programs = [];
  s.runner.credits = 5;
  installIceForTest(s, PALISADE, 'remote-1');
  installIceForTest(s, PALISADE, 'remote-1');
  s.corp.servers['remote-2'] = { id: 'remote-2', name: 'remote-2', isRemote: true, ice: [], root: [] };
  return s;
}

describe('agendas on the board (Jeff, 2026-10-28; plan.agendaBoard)', () => {
  it('scoreable on the Corp’s turn: worth its points on the clock', () => {
    const s = remotes();
    s.activePlayer = 'corp';
    expect(agendaWorth(s, 3, 3, 2, 'remote-2')).toBeCloseTo(pointValue(2) - pointValue(0));
  });

  it('waiting for the Runner’s turn: worth more behind ice the rig can’t get through', () => {
    const s = remotes();
    s.activePlayer = 'runner';
    const iced = agendaWorth(s, 3, 3, 2, 'remote-1');
    const bare = agendaWorth(s, 3, 3, 2, 'remote-2');
    expect(iced).toBeGreaterThan(bare);
    // an open remote: as good as stolen (plan.openSteal)
    expect(bare).toBeCloseTo(0);
  });

  it('each advancement brings it closer: the click (at what it could build) and credit it took come back', () => {
    const s = remotes();
    s.activePlayer = 'corp';
    expect(agendaWorth(s, 1, 3, 2, 'remote-1') - agendaWorth(s, 0, 3, 2, 'remote-1')).toBeCloseTo(P(K.agendaClick) + 1);
  });

  it('in HQ, an agenda is worth installing in the safest remote, as the board will value it', () => {
    const s = remotes();
    const agenda = createCardInstance(s, '30069'); // Send a Message
    expect(playedWorth(s, agenda)).toBeCloseTo(agendaWorth(s, 0, 5, 3, 'remote-1') - P(K.click));
  });

  it('ice in HQ is worth what it will be installed, less the click', () => {
    const s = remotes();
    const ice = createCardInstance(s, PALISADE);
    // Where the Corp's order offers its install, as the ice's owner prices it there (its share of the money for the rez
    // beside the installed ice once the install is paid, what it would protect), less the install's credits (rule
    // 8.5.11a: 1 a piece of ice already there) and the click
    // (the Corp's own price, in its decision; the Runner and a price outside a decision read no share of the money)
    asSide('corp', () => {
      const servers = offeredIceServers(s, ice);
      expect(servers.length).toBeGreaterThan(0);
      const priced = servers.map(id => {
        const server = id === 'new' ? null : s.corp.servers[id];
        return placedIceWorth(s, ice, server, server?.ice.length ?? 0);
      });
      expect(playedWorth(s, ice)).toBeCloseTo(Math.max(...priced) - P(K.click));
      // More than the ice with no share of the money (what it was priced at while not installed)
      expect(playedWorth(s, ice)).toBeGreaterThan(iceWorth(s, { ...ice, isRezzed: false }, 'corp') - P(K.click));
    });
    asSide('runner', () => expect(playedWorth(s, ice)).toBeCloseTo(iceWorth(s, { ...ice, isRezzed: false }, 'corp') - P(K.click)));
  });

  it('an agenda let go goes to Archives, where the Runner steals it: never the first card to discard (rule 7.3.2)', () => {
    let s = newGame();
    const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!;
    const ice = s.corp.rd.find(c => cardDef(c).type_code === 'ice')!;
    s.corp.hq = [agenda, ice];
    expect(keepValue(s, agenda)).toBeGreaterThan(keepValue(s, ice));
    expect(archivedAgendaLoss(s, 2)).toBeGreaterThan(0);
    expect(archivedAgendaLoss(s, 2)).toBeLessThanOrEqual(pointValue(2));
    // On the board too: the Corp sees its facedown agenda in Archives as a likely steal
    const before = evaluate(s, 'corp');
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.corp.archives.faceDown.push(s.corp.hq.shift()!);
    expect(evaluate(s, 'corp')).toBeLessThan(before);
  });

  it('sooner is better: an agenda the Corp can finish this turn beats one that waits a Runner turn (plan.agendaTempo)', () => {
    let s = remotes();
    s.activePlayer = 'corp';
    s.corp.clicks = 3;
    const now = agendaWorth(s, 0, 3, 2, 'remote-2');
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    s.corp.clicks = 2;
    const later = agendaWorth(s, 0, 3, 2, 'remote-2');
    expect(now).toBeGreaterThan(later);
    // From hand it takes a click more to install
    expect(agendaWorth(s, 0, 2, 2, 'remote-2', undefined, true)).toBeLessThan(agendaWorth(s, 0, 2, 2, 'remote-2'));
  });
});

describe('steal odds as measured (Jeff, 2026-10-28; plan.stealOdds)', () => {
  it('an open remote is as good as stolen (Jeff, plan.openSteal)', () => {
    const s = remotes();
    s.activePlayer = 'corp';
    expect(stealOdds(s, 'remote-2')).toBe(1);
  });

  // ai-threat-delete commit 3 (brief rev 2, red team finding 3): the rule has two readers, stealOdds for a remote that
  // exists and agendaWorth for the new bare remote an agenda in hand is priced into (handValues): one price for one board
  it('an agenda installed in an existing bare remote has steal odds 1 (plan.openSteal)', () => {
    const s = remotes();
    s.activePlayer = 'corp';
    const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!;
    s.corp.rd = s.corp.rd.filter(c => c !== agenda);
    s.corp.servers['remote-2'].root.push(agenda);
    expect(stealOdds(s, 'remote-2')).toBe(1);
  });

  it('an agenda in hand whose remote would be a new bare one is priced as in an existing bare remote (plan.openSteal)', () => {
    const s = remotes();
    s.activePlayer = 'corp';
    // handValues' hand price: a new bare remote (no server, success 1) against the existing bare remote-2
    const fresh = agendaWorth(s, 0, 4, 2, undefined, 1, true);
    const existing = agendaWorth(s, 0, 4, 2, 'remote-2', undefined, true);
    expect(fresh).toBe(existing);
    expect(fresh).toBeLessThan(0);
  });

  it('ice is judged against the credits the Runner can raise on its turn, not what it holds now', () => {
    // P(K.stealRun)'s arithmetic (the Corp's threat model, which asked the Runner's scorer instead, was deleted 2026-11-16)
    const s = newGame();
    installIceForTest(s, PALISADE, 'remote-1');
    s.corp.servers['remote-1'].ice[0].isRezzed = true;
    s.activePlayer = 'corp';
    const broke = { ...s, runner: { ...s.runner, credits: 0 } };
    expect(stealOdds(broke, 'remote-1', P(K.stealRun), 0)).toBeLessThanOrEqual(stealOdds(broke, 'remote-1', P(K.stealRun), 4));
    expect(stealOdds(s, 'remote-1')).toBeGreaterThanOrEqual(P(K.stealRun) * runSuccess(s, 'remote-1') - 1e-9);
  });
});


describe('plan switches for one side (Jeff, 2026-10-29; synergy.ts sideOff)', () => {
  it('a side decides with its own plan, nested inside the other side, and the base plan comes back', async () => {
    // (agendaTiming until Step 4 Stage C7 deleted it with the ranking; any Corp switch that is on serves)
    const { asSide, sideOff, tuning } = await import('../src/ai/synergy');
    const saved = sideOff.corp;
    sideOff.corp = ['hiddenDraws'];
    try {
      const base = tuning.plan;
      asSide('corp', () => {
        expect(plan().hiddenDraws).toBe(false);
        asSide('runner', () => expect(plan().hiddenDraws).toBe(base.hiddenDraws));
        expect(plan().hiddenDraws).toBe(false);
      });
      expect(tuning.plan).toBe(base);
    } finally {
      sideOff.corp = saved;
    }
  });
});

describe('ice that cannot end the run (Jeff, 2026-10-30; plan.tankIce)', () => {
  const remote = (s: ReturnType<typeof newGame>) => {
    s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Remote Server 1', isRemote: true, ice: [], root: [] };
    installIceForTest(s, '35063', 'remote-1'); // Doomscroll: a tag and net damage, no end the run
  };

  it('Doomscroll stops little against a broke Runner with a full grip', () => {
    // passOdds' tank arithmetic under P(K.stealRun)
    const s = newGame();
    remote(s);
    s.runner.credits = 0;
    expect(s.runner.grip.length).toBeGreaterThanOrEqual(4);
    expect(stealOdds(s, 'remote-1')).toBeGreaterThan(P(K.stealRun) * 0.5);
  });

  it('but holds off a Runner it would flatline', () => {
    const s = newGame();
    remote(s);
    s.runner.credits = 0;
    s.runner.grip = s.runner.grip.slice(0, 1);
    s.runner.tags = 1; // the third subroutine's 2 net damage too
    expect(stealOdds(s, 'remote-1')).toBeLessThan(P(K.stealRun) * 0.2);
  });
});
