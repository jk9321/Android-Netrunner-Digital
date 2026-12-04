/**
 * Learned round 1 part 1 (netrunner-ai/learned-round-1/part1-brief.md): the settings tables. The registry agrees with
 * round-0.json and with the literals part 0 ruled (a frozen copy, fixtures/learn/ruled-literals.csv); no table read sits
 * outside a function body (red team S5); which table a frame reads (2.2: active, published, modelling); training mode
 * throws on a read outside a decision and on a misspelt id; a harness makes no root frame of its own in training (2.4);
 * the census has an action for every row (2.3, red team S3); the hold walk reads no table (its caches key on the
 * question, red team M2); and an entry moved in a table made after import moves a direct reader (liveness, S5).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { createInitialGameState, GameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS } from '../scripts/nsg-sample-decks';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { ENTRIES, K, makeTable, ROUND_0_TABLE, tableValues, vectorOf } from '../src/ai/params';
import ROUND_0 from '../src/ai/params/round-0.json';
import { agentDecision, asSide, modelling, P, pricing, rootFrames, setTables, tablesInForce, withParams, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { nextTurn } from '../src/ai/nextTurnMoney';
import { nextTurnBoard, questionKey, solveTurn, turnQuestion } from '../src/ai/corp/hold';
import { creditSlide, pointValue } from '../src/ai/valueModel';
import { census } from '../scripts/learn/census/census';
import { CENSUS_ACTIONS } from '../scripts/learn/census/actions';
import { installIceForTest, newGame } from './helpers';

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
    expect(rows.length).toBe(128); // 131 ruled; row 1381 deleted by R-253 (a copy of row 188), rows 18/19 by proof 7 (no reads)
    const covered = new Set<string>();
    for (const line of rows) {
      const [row, entry, , , text] = line.split(',');
      expect((ROUND_0 as Record<string, number>)[entry], `row ${row}`).toBe(Number(text));
      expect(ENTRIES.find(e => e.id === entry)?.rows as readonly number[], `row ${row}`).toContain(Number(row));
      covered.add(entry);
    }
    expect(covered.size).toBe(ENTRIES.length);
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

  it('in play every role is round-0 and no frame is made for a table', () => {
    expect(tablesInForce().active.corp).toBe(ROUND_0_TABLE);
    expect(pricing().table).toBe(ROUND_0_TABLE);
    asSide('corp', () => {
      const corpFrame = pricing();
      asSide('runner', () => expect(pricing().table).toBe(ROUND_0_TABLE));
      modelling('runner', () => expect(pricing()).toBe(corpFrame));
    });
  });

  it('the root side prices its own outcomes with active, the other side modelled with published, both directions', () => {
    train();
    asSide('corp', () => {
      expect(id()).toBe(activeCorp.id);
      asSide('runner', () => {
        expect(id()).toBe(publishedRunner.id);
        // The reply sample's own Corp moves: the Corp again, its own table
        asSide('corp', () => expect(id()).toBe(activeCorp.id));
        // A Corp answer inside the reply (a prompt it answers): the Corp's own table
        modelling('corp', () => expect(id()).toBe(activeCorp.id));
      });
      // incomeLine: a Runner prompt answered in the Corp's frame
      modelling('runner', () => {
        expect(id()).toBe(publishedRunner.id);
        expect(pricing().side).toBe('corp');
      });
    });
    asSide('runner', () => {
      expect(id()).toBe(activeRunner.id);
      // Wildcat Strike: the Corp's answer to a Runner card's choice, in the Runner's frame
      modelling('corp', () => {
        expect(id()).toBe(publishedCorp.id);
        expect(pricing().side).toBe('runner');
        expect(P(K.click)).toBe(tableValues(publishedCorp).click);
      });
    });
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
    const game = new GameRunner(createInitialGameState(deckGameSetup(1001, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const before = { ...rootFrames };
    for (let i = 0; i < 120 && game.step(); i++);
    expect(rootFrames.other - before.other, 'harness root frames in training').toBe(0);
    expect(rootFrames.agent - before.agent).toBeGreaterThan(0);
  }, 300_000);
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
