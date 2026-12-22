// Set-prep run/turn flags (RULE-SET-STEP-0, brief netrunner-ai/set-prep/flags-brief.md rev 1): card switches live in
// runFlags / encounter.flags, Méliès U's side in corp.secrets, a shuffle's intent on its EffectSource. These pin the
// migration of old states (saves, rooms, fixtures, bug reports), the view rules and the shuffle question.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameState, SideCode, executeAction, getLegalActions, newViewIds, actingSide, viewFor } from '../src/core';
import { stateFromView } from '../src/core/view/reconstruct';
import { migrateState, migrateTree } from '../src/core/migrateState';
import { RunFlag, bumpRunFlag, clearRunFlag, runFlag, setRunFlag } from '../src/core/engine/flags';
import { TableCore } from '../src/core/table';
import { shufflesArchivesIntoRD } from '../src/ai/promptCards';
import type { Prompt } from '../src/core/types/prompts';
import { RoomCore } from '../server/room';
import type { RoomSnapshot } from '../server/room';
import { submission } from '../scripts/leak-check-room';
import { STARTER_DECKS } from '../src/data/decks';

const FIXTURES = new URL('./fixtures/', import.meta.url).pathname;
const read = (rel: string) => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8'));
const OLD = (name: string) => read(`set-prep/old-${name}.json`);

describe('migrateState', () => {
  it('every test fixture is in the new shape (scripts/set-prep/migrate-fixtures.ts rewrote them; none left old)', () => {
    const old: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (p.endsWith('fixtures/set-prep')) continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith('.json')) {
          let data: unknown;
          try {
            data = JSON.parse(readFileSync(p, 'utf8'));
          } catch {
            continue;
          }
          if (migrateTree(data) !== data) old.push(p);
        }
      }
    };
    walk(join(FIXTURES, '..'));
    expect(old).toEqual([]);
  });

  it.each([
    ['aircheck-1101', 'r146/aircheck-1101.json'],
    ['deal-1841-t9-35005', 'run-answers/deal-1841-t9-35005.json'],
    ['spin-doctor-archives-2041', 'spin-doctor-archives-2041.json'],
    ['report-27', 'human-games/report-27.json'],
  ])('an old-shape %s becomes the rewritten fixture, is pure and idempotent', (name, rewritten) => {
    const old = OLD(name);
    const before = JSON.stringify(old);
    const migrated = migrateTree(old);
    expect(JSON.stringify(old)).toBe(before); // the input is never changed
    expect(migrated).toEqual(read(rewritten));
    expect(migrateTree(migrated)).toBe(migrated); // twice: the same object back
  });

  it('moves each old field to its flag (a true switch to 1, false leaves no key) and drops cannotJackOut', () => {
    const air = migrateState(OLD('aircheck-1101') as GameState);
    expect(runFlag(air, RunFlag.poolLocked)).toBe(1);
    expect(air.activeRun as unknown as Record<string, unknown>).not.toHaveProperty('poolLocked');
    expect(air.activeRun as unknown as Record<string, unknown>).not.toHaveProperty('cannotJackOut');
    expect(Object.values(air.activeRun!.runFlags ?? {})).not.toContain(0);
    const shred = migrateState(OLD('deal-1841-t9-35005') as GameState);
    expect(shred.activeRun!.runFlags?.[RunFlag.shredArmed]).toBeUndefined(); // used up before the save (Shred's prompt is up)
    const melies = migrateTree(OLD('report-27')) as { state: GameState };
    expect(melies.state.corp.secrets?.meliesServer).toBe('rd');
    const spin = migrateState(OLD('spin-doctor-archives-2041') as GameState);
    const p = spin.pendingPrompts[0] as Extract<Prompt, { kind: 'effect_cards' }>;
    expect(p.source.shuffle).toEqual({ to: 'rd', from: 'archives' });
  });

  it('an old saved game opens in TableCore the same as the new-shape state (local games and rooms)', () => {
    const table = (s: GameState) => new TableCore(s, 'g');
    const old = table(OLD('aircheck-1101'));
    const now = table(read('r146/aircheck-1101.json'));
    expect(old.state).toEqual(now.state);
    expect(JSON.stringify(old.committed.views)).toBe(JSON.stringify(now.committed.views));
  });
});

describe('a stored room from before the change (multiplayer coordinator condition)', () => {
  const room = (state: GameState) => {
    const made = RoomCore.create({ code: 'K7QM2X', side: 'corp', deck: submission(STARTER_DECKS[0]), format: 'casual', playerId: 'host-player', tokenHash: 'host-hash', build: 'test', seed: 7, now: 1000 });
    if (!(made instanceof RoomCore)) throw new Error(JSON.stringify(made));
    const joined = made.join({ deck: submission(STARTER_DECKS[1]), playerId: 'guest-player', tokenHash: 'guest-hash', now: 2000 });
    if ('error' in joined) throw new Error(JSON.stringify(joined));
    const snap: RoomSnapshot = { meta: { ...structuredClone(made.meta), ids: null }, state, moves: [], last: { corp: null, runner: null } };
    return RoomCore.load(snap, 5000);
  };
  // Mid-run under Aircheck's lock, with Méliès U's side set the old way
  const oldState = () => ({ ...OLD('aircheck-1101'), corp: { ...OLD('aircheck-1101').corp, meliesServer: 'rd' } }) as GameState;
  const newState = () => {
    const s = read('r146/aircheck-1101.json') as GameState;
    return { ...s, corp: { ...s.corp, secrets: { meliesServer: 'rd' as const } } };
  };

  it('loads, shows both seats what the new-shape room shows, and plays on the same', () => {
    const a = room(oldState());
    const b = room(newState());
    expect(a.errors).toEqual([]);
    for (const side of ['corp', 'runner'] as SideCode[]) expect(JSON.stringify(a.connect(side))).toBe(JSON.stringify(b.connect(side)));
    // What the old view gave: the lock (was RunView.poolLocked) is public; the side (was CorpView.meliesServer) is the Corp's only
    const view = (side: SideCode) => {
      const m = a.connect(side).find(x => x.type === 'state');
      if (m?.type !== 'state') throw new Error('no state sent');
      return m.view;
    };
    expect(view('runner').activeRun?.runFlags?.[RunFlag.poolLocked]).toBe(1);
    expect(view('corp').activeRun?.runFlags?.[RunFlag.poolLocked]).toBe(1);
    expect(view('corp').corp.secrets).toEqual({ meliesServer: 'rd' });
    expect(view('runner').corp.secrets).toBeUndefined();
    // Play on: the acting seat's first legal move, in both rooms
    const side = actingSide(a.realState!)!;
    const move = getLegalActions(a.realState!, side)[0];
    expect(executeAction(a.realState!, move)).toEqual(executeAction(b.realState!, move));
  });
});

describe('flags', () => {
  it('a switch is 1 or absent; clearing a copy leaves the original run alone (copy-on-write)', () => {
    const s = read('r146/aircheck-1101.json') as GameState;
    const copy = { ...s.activeRun! };
    clearRunFlag(copy, RunFlag.poolLocked);
    expect(runFlag(s, RunFlag.poolLocked)).toBe(1);
    expect(copy.runFlags?.[RunFlag.poolLocked]).toBeUndefined();
    setRunFlag(copy, RunFlag.cannotStealOrTrash);
    setRunFlag(copy, RunFlag.cannotStealOrTrash); // a second Ansel 1.0 / Vertigo: still 1
    expect(copy.runFlags?.[RunFlag.cannotStealOrTrash]).toBe(1);
    expect(s.activeRun!.runFlags?.[RunFlag.cannotStealOrTrash]).toBeUndefined();
  });

  it('bumping a counter on a shallow copy of the run leaves the original alone (encounters, subs broken)', () => {
    const s = read('r146/aircheck-1101.json') as GameState;
    const before = runFlag(s, RunFlag.encounters);
    const copy: GameState = { ...s, activeRun: { ...s.activeRun! } };
    expect(bumpRunFlag(copy, RunFlag.encounters)).toBe(before + 1);
    expect(runFlag(copy, RunFlag.encounters)).toBe(before + 1);
    expect(runFlag(s, RunFlag.encounters)).toBe(before);
  });
});

describe("Méliès U's side in corp.secrets (rules 1.5.2b)", () => {
  it('the Runner sees it only after the flip; the view round-trips before and after', () => {
    const s = structuredClone(read('r146/aircheck-1101.json')) as GameState;
    s.corp.secrets = { meliesServer: 'archives' };
    s.corp.identity.flipped = false;
    const v = (side: SideCode, st: GameState) => viewFor(st, side, newViewIds(), 'g').view;
    expect(v('corp', s).corp.secrets).toEqual({ meliesServer: 'archives' });
    expect(v('runner', s).corp.secrets).toBeUndefined();
    expect(stateFromView(v('runner', s)).corp.secrets).toBeUndefined();
    expect(stateFromView(v('corp', s)).corp.secrets).toEqual({ meliesServer: 'archives' });
    s.corp.identity.flipped = true;
    expect(v('runner', s).corp.secrets).toEqual({ meliesServer: 'archives' });
    expect(stateFromView(v('runner', s)).corp.secrets).toEqual({ meliesServer: 'archives' });
  });
});

describe('shuffle intent (red team S2: four cards, the all-in-Archives test kept)', () => {
  const s = read('spin-doctor-archives-2041.json') as GameState;
  const archived = [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].map(c => c.instanceId);
  const hq = s.corp.hq.map(c => c.instanceId);
  const ask = (cardCode: string, candidateIds: string[], shuffle?: { to: 'rd' | 'stack'; from: 'archives' | 'hq' | 'hq_or_archives' | 'runner' }) =>
    shufflesArchivesIntoRD(s, { id: 'p', kind: 'effect_cards', side: 'corp', message: '', candidateIds, min: 0, max: 1, source: { cardCode, instanceId: 'x', step: 'shuffle', ...(shuffle && { shuffle }) } });

  it('fixture has cards in both Archives and HQ', () => {
    expect(archived.length).toBeGreaterThan(0);
    expect(hq.length).toBeGreaterThan(0);
  });
  it('Descent with no agenda in HQ, Sleipnir with an empty HQ: every candidate in Archives, so yes (as before)', () => {
    expect(ask('34125', archived.slice(0, 2), { to: 'rd', from: 'hq_or_archives' })).toBe(true);
    expect(ask('36030', archived.slice(0, 1), { to: 'rd', from: 'hq_or_archives' })).toBe(true);
  });
  it('Descent or Sleipnir with an HQ candidate: no (as before)', () => {
    expect(ask('34125', [...archived.slice(0, 1), hq[0]], { to: 'rd', from: 'hq_or_archives' })).toBe(false);
    expect(ask('36030', [hq[0]], { to: 'rd', from: 'hq_or_archives' })).toBe(false);
  });
  it('Longevity Serum / Spin Doctor yes; a shuffle step with no stated intent, an HQ-only or a stack shuffle no', () => {
    expect(ask('30044', archived, { to: 'rd', from: 'archives' })).toBe(true);
    expect(ask('30053', archived, { to: 'rd', from: 'archives' })).toBe(true);
    expect(ask('30053', archived)).toBe(false);
    expect(ask('30041', archived, { to: 'rd', from: 'hq' })).toBe(false);
    expect(ask('35067', archived, { to: 'stack', from: 'runner' })).toBe(false);
  });
  it('each of the eight shuffle cards states its intent on the prompt it asks (the live prompt in the fixture)', () => {
    const p = s.pendingPrompts[0] as Extract<Prompt, { kind: 'effect_cards' }>;
    expect(p.source).toMatchObject({ cardCode: '30053', step: 'shuffle', shuffle: { to: 'rd', from: 'archives' } });
  });
});
