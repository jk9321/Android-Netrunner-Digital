/**
 * Learned round 1 part 1 (netrunner-ai/learned-round-1/part1-brief.md): the settings tables. The registry agrees with
 * round-0.json and with the literals part 0 ruled (a frozen copy, fixtures/learn/ruled-literals.csv); no table read sits
 * outside a function body (red team S5); which table a frame reads (2.2: active, published, modelling); training mode
 * throws on a read outside a decision and on a misspelt id; a harness makes no root frame of its own in training (2.4);
 * the census has an action for every row (2.3, red team S3); the hold walk reads no table (its caches key on the
 * question, red team M2); and an entry moved in a table made after import moves a direct reader (liveness, S5).
 * Part 7 (part7-ship-tables-brief.md): play reads each side's shipped table (round-1.json) through the same composites.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { CardInstance, createInitialGameState, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { icePrice } from '../src/ai/iceCosts';
import { bestBreakPlan } from '../src/ai/breakPlans';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS } from '../scripts/nsg-sample-decks';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { compositeTable, ENTRIES, K, makeTable, PLAY_TABLES, ROUND_0_TABLE, tableValues, vectorOf, type ParamId, type Table } from '../src/ai/params';
import ROUND_0 from '../src/ai/params/round-0.json';
import ROUND_1 from '../src/ai/params/round-1.json';
import { agentDecision, asSide, modelling, P, pricing, rootFrames, roundZeroRead, setTables, tablesInForce, withParams, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { nextTurn } from '../src/ai/nextTurnMoney';
import { nextTurnBoard, questionKey, solveTurn, turnQuestion } from '../src/ai/corp/hold';
import { corpPointScale, creditSlide, pointValue, sideCreditValue } from '../src/ai/valueModel';
import { census } from '../scripts/learn/census/census';
import { CENSUS_ACTIONS } from '../scripts/learn/census/actions';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision as decision } from './helpers/pricing';

/** Four tables with distinct ids and values (part1-brief.md proof 3's scales), every entry moved. */
const scaled = (k: number) => makeTable(Object.fromEntries(ENTRIES.map((e, i) => [e.id, (ROUND_0 as Record<string, number>)[e.id] * (i % 2 ? k : 1 / k)])));

afterEach(() => setTables(null));

describe('the registry and round-0', () => {
  it('round-0.json holds every entry once, inside its bounds, integers where the scale is int', () => {
    expect(Object.keys(ROUND_0).sort()).toEqual(ENTRIES.map(e => e.id).sort());
    expect(new Set(ENTRIES.map(e => e.id)).size).toBe(ENTRIES.length);
    for (const e of ENTRIES) {
      const v = (ROUND_0 as Record<string, number>)[e.id];
      expect(v, e.id).toBeGreaterThanOrEqual(e.bounds[0]);
      expect(v, e.id).toBeLessThanOrEqual(e.bounds[1]);
      if (e.scale === 'int') expect(Number.isInteger(v), e.id).toBe(true);
      expect(e.reason.length, `${e.id}: a reason (RULE-NUMBERS-SWITCHES)`).toBeGreaterThan(0);
    }
  });

  it('each value is the literal it replaced (part 0 ruling rows, frozen copy)', () => {
    const rows = readFileSync(new URL('./fixtures/learn/ruled-literals.csv', import.meta.url), 'utf8').trim().split('\n').slice(1);
    expect(rows.length).toBe(113); // 131 ruled; row 194 deleted (the Corp can always end the run: subroutineCosts.ts orEndRun); rows 9 and 122 deleted with playedWorth's own breaker price (coverageWorth prices it); row 256 deleted with canTank (tankShare: the Corp's pass odds read the Runner's own run price, ruling-steal-odds 12-17); row 267 deleted with flatlinePresence (R-336: the clock's per-hand chance); rows 218-220 deleted with iceBump (R-325); row 1381 deleted by R-253 (a copy of row 188), rows 18/19 by proof 7 (no reads); rows 221, 222, 257, 258, 260 became measured rates (odds re-count); rows 224, 225 deleted with archivesUnseenCap (R-472: every unseen Archives card counts)
    const covered = new Set<string>();
    for (const line of rows) {
      const [row, entry, , , text] = line.split(',');
      expect((ROUND_0 as Record<string, number>)[entry], `row ${row}`).toBe(Number(text));
      expect(ENTRIES.find(e => e.id === entry)?.rows as readonly number[], `row ${row}`).toContain(Number(row));
      covered.add(entry);
    }
    // Entries with no row: literals part 0's script skipped, added by hand (part0/ruling-reconciled.md "rows the script missed")
    const byHand = ENTRIES.filter(e => e.rows.length === 0).map(e => e.id);
    expect(byHand).toEqual(['trashedCardReplace', 'archivesOpenShare', 'stopCardKept', 'runSpend', 'winningSteal']); // winningSteal: R-544; stopCardKept: learned round 1 part 2; runSpend: R-281; archivesOpenShare: R-472 (no ruled literal)
    expect(covered.size).toBe(ENTRIES.length - byHand.length);
  });

  it('the point steps are contiguous keys (pointValue reads K.pointStep1 + step - 1)', () => {
    for (let s = 1; s <= 7; s++) expect(ENTRIES[K.pointStep1 + s - 1].id).toBe(`pointStep${s}`);
    expect(pointValue(7)).toBe(8 + 8 + 9 + 10 + 12 + 15 + 15);
  });

  it('a table is frozen, unique per creation, and a misspelt id throws', () => {
    const a = makeTable();
    const b = makeTable();
    expect(a.id).not.toBe(b.id);
    expect(a.values).toEqual(b.values);
    expect(Object.isFrozen(a.values)).toBe(true);
    expect(() => ((a.values as number[])[0] = 5)).toThrow(TypeError);
    expect(() => makeTable({ handCor: 2 })).toThrow(/no entry "handCor"/);
    expect(vectorOf('runner')).toContain('synergyLive');
    expect(vectorOf('corp')).not.toContain('synergyLive');
  });
});

describe('no table read outside a function body (red team S5)', () => {
  it('every P( call in src/ai sits inside a function, never at module scope or in a class field initializer', () => {
    const root = new URL('../src/ai/', import.meta.url);
    const files = (readdirSync(root, { recursive: true }) as string[]).filter(f => f.endsWith('.ts'));
    const outside: string[] = [];
    for (const f of files) {
      const sf = ts.createSourceFile(f, readFileSync(new URL(f, root), 'utf8'), ts.ScriptTarget.ES2022, true);
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'P') {
          let p: ts.Node | undefined = n.parent;
          let inFunction = false;
          while (p && !ts.isSourceFile(p)) {
            if (ts.isFunctionLike(p) && !ts.isConstructorDeclaration(p)) {
              inFunction = true;
              break;
            }
            if (ts.isPropertyDeclaration(p) || ts.isConstructorDeclaration(p)) break;
            p = p.parent;
          }
          if (!inFunction) outside.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(outside).toEqual([]);
  });
});

describe('which table a frame reads (part1-brief.md 2.2)', () => {
  const [activeCorp, activeRunner, publishedCorp, publishedRunner] = [scaled(1.3), scaled(0.8), scaled(1.2), scaled(0.9)];
  const train = () => setTables({ active: { corp: activeCorp, runner: activeRunner }, published: { corp: publishedCorp, runner: publishedRunner } });
  const id = () => pricing().table.id;

  it('in play each side reads its shipped table, active = published, through the composites; side-null reads round-0 (part 7)', () => {
    const t = tablesInForce();
    expect(t.active).toEqual(PLAY_TABLES);
    expect(t.published).toEqual(PLAY_TABLES);
    expect(t.none).toBe(ROUND_0_TABLE);
    expect(pricing().table).toBe(ROUND_0_TABLE);
    const roles = { active: PLAY_TABLES, published: PLAY_TABLES };
    const corp = asSide('corp', () => pricing().table);
    const runner = asSide('runner', () => pricing().table);
    expect(corp.values).toEqual(compositeTable('corp', 'corp', roles).values);
    expect(runner.values).toEqual(compositeTable('runner', 'runner', roles).values);
    // one table per frame side and root side, whichever way the frame was made
    const runnerInCorp = asSide('corp', () => {
      expect(modelling('corp', () => pricing().table)).toBe(corp);
      return asSide('runner', () => pricing().table);
    });
    const corpInRunner = asSide('runner', () => asSide('corp', () => pricing().table));
    expect(asSide('corp', () => modelling('runner', () => pricing().table))).toBe(runnerInCorp);
    expect(asSide('runner', () => modelling('corp', () => pricing().table))).toBe(corpInRunner);
    // two-sided entries from the frame side's own table, one-sided from the owner's, neither from round-0, whatever the
    // root (active = published); only an ownDecisions entry differs by root: round-0's in the other side's decision
    for (const [frame, root, table] of [['corp', 'corp', corp], ['runner', 'runner', runner], ['runner', 'corp', runnerInCorp], ['corp', 'runner', corpInRunner]] as const) {
      ENTRIES.forEach((e, i) => {
        const sides = e.sides as readonly string[];
        const off = sides.length === 0 || ('ownDecisions' in e && sides[0] !== root);
        const owner = off ? ROUND_0_TABLE : PLAY_TABLES[(sides.length === 1 ? sides[0] : frame) as 'corp' | 'runner'];
        expect(table.values[i], `${frame} frame, ${root} decision, ${e.id}`).toBe(owner.values[i]);
      });
    }
  });

  it('the entries read in their own side\'s decisions only: named here, one-sided, off in round-0', () => {
    const own = ENTRIES.filter(e => 'ownDecisions' in e);
    expect(own.map(e => e.id)).toEqual(['winningSteal']); // R-544; a new one is added here on purpose
    for (const e of own) {
      expect(e.sides).toHaveLength(1);
      expect((ROUND_0 as Record<string, number>)[e.id]).toBe(0);
    }
  });

  it('round-1.json: each half moves only entries in that side\'s vector; a side with no changes plays round-0 itself (part 7)', () => {
    for (const side of ['corp', 'runner'] as const) {
      const half = ROUND_1[side] as Record<string, number>;
      const vector = new Set<string>(vectorOf(side));
      // an entry outside the side's vector is never read from its table (compositeTable): a change there would be dead
      expect(Object.keys(half).filter(id => !vector.has(id)), side).toEqual([]);
      if (Object.keys(half).length === 0) expect(PLAY_TABLES[side]).toBe(ROUND_0_TABLE);
      else expect(tableValues(PLAY_TABLES[side])).toEqual({ ...tableValues(ROUND_0_TABLE), ...half });
    }
    // round-0 in both roles: the composites are round-0 itself, so play makes no frame for a table
    const r0 = { active: { corp: ROUND_0_TABLE, runner: ROUND_0_TABLE }, published: { corp: ROUND_0_TABLE, runner: ROUND_0_TABLE } };
    for (const frame of ['corp', 'runner'] as const) expect(compositeTable(frame, 'corp', r0)).toBe(ROUND_0_TABLE);
  });

  // One entry of each kind: in both vectors (click), Runner-only (unknownIceCreditsRich), Corp-only (brokeSlope), in
  // neither (subToGrip). `reads(both, owner)`: the frame reads `both` for a two-sided entry and the owner's role for a
  // one-sided one (review R2: active[owner] when the owner is the root side, else published[owner]); round-0 for none
  const v = (t: Table, e: ParamId) => tableValues(t)[e];
  function reads(both: Table, runnerOwner: Table, corpOwner: Table): void {
    expect(P(K.click)).toBe(v(both, 'click'));
    expect(P(K.unknownIceCreditsRich)).toBe(v(runnerOwner, 'unknownIceCreditsRich'));
    expect(P(K.brokeSlope)).toBe(v(corpOwner, 'brokeSlope'));
    expect(P(K.subToGrip)).toBe(v(ROUND_0_TABLE, 'subToGrip'));
  }

  it('the root side prices its own outcomes with active, the other side modelled with published, both directions', () => {
    train();
    asSide('corp', () => {
      reads(activeCorp, publishedRunner, activeCorp);
      const corpRoot = id();
      asSide('runner', () => {
        reads(publishedRunner, publishedRunner, activeCorp);
        // The reply sample's own Corp moves: the Corp again, its own table
        asSide('corp', () => expect(id()).toBe(corpRoot));
        // A Corp answer inside the reply (a prompt it answers): the Corp's own table
        modelling('corp', () => expect(id()).toBe(corpRoot));
      });
      // incomeLine: a Runner prompt answered in the Corp's frame
      modelling('runner', () => {
        reads(publishedRunner, publishedRunner, activeCorp);
        expect(pricing().side).toBe('corp');
      });
    });
    asSide('runner', () => {
      reads(activeRunner, activeRunner, publishedCorp);
      // Wildcat Strike: the Corp's answer to a Runner card's choice, in the Runner's frame
      modelling('corp', () => {
        reads(publishedCorp, activeRunner, publishedCorp);
        expect(pricing().side).toBe('runner');
      });
    });
  });

  it('one composite table per frame side and root side, each its own id; setTables(null) puts play\'s back (review R2)', () => {
    train();
    const seen = new Set<string>();
    for (const root of ['corp', 'runner'] as const) asSide(root, () => {
      seen.add(id());
      modelling(root === 'corp' ? 'runner' : 'corp', () => seen.add(id()));
    });
    expect(seen.size).toBe(4);
    for (const t of [activeCorp, activeRunner, publishedCorp, publishedRunner, ROUND_0_TABLE]) expect(seen.has(t.id)).toBe(false);
    setTables(null);
    asSide('corp', () => modelling('runner', () => expect(pricing().table).toBe(tablesInForce().read.runner.corp)));
  });

  it('the Corp\'s points scale is the Corp\'s own view only: 1 in a Runner frame (review R2, corpPoints gated)', () => {
    train();
    expect(asSide('corp', () => corpPointScale())).toBe(v(activeCorp, 'corpPoints'));
    expect(asSide('runner', () => corpPointScale())).toBe(1);
    expect(asSide('corp', () => asSide('runner', () => corpPointScale()))).toBe(1);
  });

  it('training: a read outside a decision throws; inside one it reads the table; setTables refuses inside a scope', () => {
    train();
    expect(() => P(K.click)).toThrow(/outside a decision in training/);
    expect(() => withPricing({ averaging: true }, () => P(K.click))).toThrow(/outside a decision/);
    expect(asSide('corp', () => P(K.click))).toBe(tableValues(activeCorp).click);
    expect(() => asSide('corp', () => setTables(null))).toThrow(/inside a pricing scope/);
    setTables(null);
    expect(P(K.click)).toBe(1.25);
  });

  it('withParams plays one table for every role, the top frame included (red team M9)', () => {
    const t = scaled(2);
    withParams(t, () => {
      expect(id()).toBe(t.id);
      asSide('corp', () => asSide('runner', () => expect(id()).toBe(t.id)));
    });
    expect(pricing().table).toBe(ROUND_0_TABLE);
  });

  it('withParams with one table per side plays them as play ships them: each side its own, side-null round-0 (part 7)', () => {
    const [corp, runner] = [scaled(1.5), scaled(0.7)];
    withParams({ corp, runner }, () => {
      expect(pricing().table).toBe(ROUND_0_TABLE);
      expect(tablesInForce().published).toEqual({ corp, runner });
      expect(asSide('corp', () => P(K.click))).toBe(v(corp, 'click'));
      expect(asSide('runner', () => P(K.click))).toBe(v(runner, 'click'));
      // the Corp's model of the Runner reads the Runner's table, and back
      expect(asSide('corp', () => modelling('runner', () => P(K.click)))).toBe(v(runner, 'click'));
      expect(asSide('runner', () => asSide('corp', () => P(K.click)))).toBe(v(corp, 'click'));
      // one-sided entries from their owner's table in either side's frames
      expect(asSide('corp', () => P(K.unknownIceCreditsRich))).toBe(v(runner, 'unknownIceCreditsRich'));
      expect(asSide('runner', () => P(K.brokeSlope))).toBe(v(corp, 'brokeSlope'));
    });
    expect(tablesInForce().active).toEqual(PLAY_TABLES);
  });

  it('liveness: an entry moved in a table made after import moves a direct reader (S5 local check)', () => {
    const twice = makeTable({ pointStep1: 16, slideOver: 0.6 });
    const base = [pointValue(1), creditSlide(20, 5)];
    withParams(twice, () => {
      expect(pointValue(1)).toBe(2 * base[0]);
      expect(creditSlide(20, 5)).toBeGreaterThan(base[1]);
    });
  });
});

describe('a training game makes no root frame of its own and reads no table outside a decision (2.4)', () => {
  it('120 steps of a self-play game in training mode, four tables', () => {
    setTables({ active: { corp: scaled(1.3), runner: scaled(0.8) }, published: { corp: scaled(1.2), runner: scaled(0.9) } });
    const [c, r] = [ALL_DECKS.find(d => d.side === 'corp')!, ALL_DECKS.find(d => d.side === 'runner')!];
    const game = new GameRunner(createInitialGameState(deckGameSetup(1001, c, r)), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
    const before = { ...rootFrames };
    for (let i = 0; i < 120 && game.step(); i++);
    expect(rootFrames.other - before.other, 'harness root frames in training').toBe(0);
    expect(rootFrames.agent - before.agent).toBeGreaterThan(0);
  }, 300_000);
});

describe('roundZeroRead reads round-0 in every frame inside it (part 7 review R1)', () => {
  it('under the shipped per-side tables a side frame inside it reads round-0, not the composite', () => {
    expect(ROUND_1.runner.pointStep1).toBeDefined();
    expect(ROUND_1.runner.pointStep1).not.toBe(ROUND_0.pointStep1);
    // play's tables are in force here: a Runner frame outside reads the shipped composite
    expect(asSide('runner', () => P(K.pointStep1))).toBe(ROUND_1.runner.pointStep1);
    expect(roundZeroRead(() => asSide('runner', () => P(K.pointStep1)))).toBe(ROUND_0.pointStep1);
    expect(roundZeroRead(() => asSide('corp', () => P(K.pointStep1)))).toBe(ROUND_0.pointStep1);
    // and it is a harness read: no root frame counted
    const other = rootFrames.other;
    roundZeroRead(() => asSide('runner', () => P(K.pointStep1)));
    expect(rootFrames.other).toBe(other);
  });

  it('where every role already reads round-0 it opens no frame', () => {
    withParams(ROUND_0_TABLE, () => {
      const before = pricing();
      expect(roundZeroRead(() => pricing())).toBe(before);
    });
  });
});

describe('the census (red team S3)', () => {
  it('every mutable module binding and class field in src/ai has an action, and every action a binding', () => {
    const rows = census(process.cwd()).map(r => r.key);
    expect(rows.filter(k => !(k in CENSUS_ACTIONS)), 'give it an action in scripts/learn/census/actions.ts').toEqual([]);
    expect(Object.keys(CENSUS_ACTIONS).filter(k => !rows.includes(k)), 'gone: take its action out').toEqual([]);
  });
});

describe('the hold walk reads no table: its caches key on the question (red team M2)', () => {
  it('one question solved under round-0 and under a scaled table gives the same answer', () => {
    let s: GameState = newGame();
    installIceForTest(s, '30072', 'hq', true);
    installIceForTest(s, '30073', 'rd', false);
    s = structuredClone(s);
    const q = asSide('corp', () => inDecision(s, 'corp', () => {
      const board = nextTurnBoard(s);
      return turnQuestion(board, 'hq', board.corp.credits, nextTurn(board));
    }));
    const key = questionKey(q);
    const plain = asSide('corp', () => solveTurn(q));
    const moved = withParams(scaled(1.7), () => asSide('corp', () => solveTurn(q)));
    expect(questionKey(q)).toBe(key);
    expect(JSON.stringify(moved)).toBe(JSON.stringify(plain));
  });

  it('agentDecision counts the agent\'s root frame, not a harness one', () => {
    const before = { ...rootFrames };
    agentDecision('corp', () => agentDecision('corp', () => undefined));
    asSide('runner', () => undefined);
    expect(rootFrames.agent - before.agent).toBe(1);
    expect(rootFrames.other - before.other).toBe(1);
  });
});

describe('model sites read the modelled side\'s table (part 1 review R1, R2): pins', () => {
  // Every entry scaled by `f` (int entries kept), inside its bounds
  const by = (f: number) => makeTable(Object.fromEntries(ENTRIES.filter(e => e.scale !== 'int').map(e => [e.id, Math.min(e.bounds[1], Math.max(e.bounds[0], (ROUND_0 as Record<string, number>)[e.id] * f))])));
  const round0 = () => makeTable();
  /** Training tables with one role moved: `published.runner` or `active.corp` (the others round-0, distinct ids). */
  const moved = (role: 'publishedRunner' | 'activeCorp' | 'publishedCorp' | 'activeRunner', t: Table) =>
    setTables({
      active: { corp: role === 'activeCorp' ? t : round0(), runner: role === 'activeRunner' ? t : round0() },
      published: { corp: role === 'publishedCorp' ? t : round0(), runner: role === 'publishedRunner' ? t : round0() },
    });
  function board(turn: 'runner' | 'corp', ice: string, programs: { code: string; tokens?: Record<string, number> }[], grip: string[] = [], rezzed = true): { s: GameState; ice: CardInstance } {
    const s = newGame(1);
    if (turn === 'runner') startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    for (const p of programs) {
      const pid = installProgramForTest(s, p.code);
      if (p.tokens) Object.assign(s.runner.rig.programs.find(c => c.instanceId === pid)!, { tokens: { ...p.tokens } });
    }
    s.corp.servers.hq = { ...s.corp.servers.hq, ice: [] };
    const iceId = installIceForTest(s, ice, 'hq', rezzed);
    if (grip.length) s.runner.grip = grip.map(code => createCardInstance(s, code));
    s.runner.credits = 5;
    s.corp.credits = 5;
    return { s, ice: s.corp.servers.hq.ice.find(c => c.instanceId === iceId)! };
  }
  const KARUNA = '30047';
  const AUDREY = '34004';
  const CARMEN = '30015';
  const OVERCLOCK = '30029';
  const ANSEL = '30038';
  const grip = [CARMEN, OVERCLOCK, CARMEN, OVERCLOCK, CARMEN];

  // R1: Karunā with 2 credits, Audrey (2 virus counters) beside Carmen (rd253CountFirst's C1 board). The plan's spends
  // are the Runner's (valueOnRead in modelling('runner')): in a Corp decision they read published.runner
  it('R1 Audrey: the Corp\'s plan choice moves with published.runner, not with active.corp', () => {
    const plan = (turn: 'corp' | 'runner') => {
      const { s, ice } = board(turn, KARUNA, [{ code: AUDREY, tokens: { virus: 2 } }, { code: CARMEN }], grip);
      s.runner.credits = 2;
      return decision(s, 'corp', () => bestBreakPlan(s, ice, 2)!);
    };
    const pick = (turn: 'corp' | 'runner') => plan(turn).breaker.cardCode;
    expect(pick('corp')).toBe(CARMEN);
    moved('activeCorp', by(0.4));
    expect(pick('corp')).toBe(CARMEN);
    moved('publishedRunner', by(0.4));
    expect(pick('corp')).toBe(AUDREY);
    setTables(null);
    // On the Runner's turn her spare counter is priced 0 and only the discard counts, so she stays the choice under any
    // table: the plan's value shows which table it read
    expect(pick('runner')).toBe(AUDREY);
    const { value } = plan('runner');
    moved('activeCorp', by(2.5));
    expect(plan('runner').value).toBe(value);
    moved('publishedRunner', by(2.5));
    expect(plan('runner').value).toBeGreaterThan(value);
  });

  // R1, the self-break click: a rezzed Ansel and no breaker, 3 clicks at clickRate, the Runner's spend
  it('R1 bioroid: a Corp frame\'s click-break price is 3 clicks at published.runner\'s click, not active.corp\'s', () => {
    const price = () => {
      const { s, ice } = board('corp', ANSEL, [], [OVERCLOCK, CARMEN, OVERCLOCK]);
      return decision(s, 'corp', () => icePrice(s, ice).value);
    };
    const t = by(2);
    moved('activeCorp', t);
    expect(price()).toBeCloseTo(3 * tableValues(ROUND_0_TABLE).click, 9);
    moved('publishedRunner', t);
    expect(price()).toBeCloseTo(3 * tableValues(t).click, 9);
  });

  // R2: a Runner-only entry (unknownIceCreditsRich: an unrezzed ice's guessed price) read in a Corp frame is the Runner's
  // table as the Corp models it; a Corp-only entry (brokeSlope, the Corp's own credits) read in a Runner frame is the Corp's
  it('R2 one-sided entries: unknownIceCreditsRich in a Corp frame follows published.runner; brokeSlope in a Runner frame follows published.corp', () => {
    const unknownIce = () => {
      const { s, ice } = board('corp', ANSEL, [], [], false);
      s.corp.credits = 9;
      return decision(s, 'corp', () => icePrice(s, ice).credits);
    };
    const t = by(1.6);
    moved('activeCorp', t);
    expect(unknownIce()).toBe(tableValues(ROUND_0_TABLE).unknownIceCreditsRich);
    moved('publishedRunner', t);
    expect(unknownIce()).toBe(tableValues(t).unknownIceCreditsRich);

    const corpCredits = () => {
      const { s } = board('runner', ANSEL, []);
      s.corp.credits = 1;
      return decision(s, 'runner', () => sideCreditValue(s, 'corp', 'corp'));
    };
    // Only brokeSlope moved: the Runner's own table (a two-sided entry would read it here) must not move it
    const slope = makeTable({ brokeSlope: 2 * tableValues(ROUND_0_TABLE).brokeSlope });
    // the base reads round-0 in every role (play's tables ship the Corp's own brokeSlope since part 7's Corp half)
    moved('activeCorp', round0());
    const base = corpCredits();
    for (const role of ['activeCorp', 'activeRunner', 'publishedRunner'] as const) {
      moved(role, slope);
      expect(corpCredits(), role).toBe(base);
    }
    moved('publishedCorp', slope);
    expect(corpCredits()).toBeGreaterThan(base);
  });
});
