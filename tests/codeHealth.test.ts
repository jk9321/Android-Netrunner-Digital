import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sideOff, tuning } from '../src/ai/synergy';
import { ALL_CARDS, getCardScript } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { hiddenFromRunner, openInstalled } from '../src/core/engine/helpers';
import { iceScript, iceSubtypes } from '../src/core/engine/ice';
import { subroutineFacts } from '../src/ai/subroutineCosts';
import { lends } from '../src/ai/corp/hold';
import { newGame } from './helpers';
import { readersOf } from './helpers/callSites';

/**
 * Guards from the AI code audit.
 * Both lists below may only shrink: a new entry means new card data or a new dead switch, which the audit is
 * there to stop.
 */

/**
 * The shared value files price kinds of things, not cards: a card's own worth goes in its entry in
 * src/ai/cards/. These are the card codes still named in them, each waiting for a home.
 */
const VALUE_FILES = ['valueModel', 'evaluate', 'effectValues', 'damageClock', 'counterValues', 'handValues', 'iceValues'];
const CODES_IN_VALUE_FILES: Record<string, string> = {
};

/** Plan switches that are off, each with why it stays in the code. */
const OFF_SWITCHES: Record<string, string> = {
  // Oracles (spec-round2.md) measure headroom; they can never ship on
  'oracle.grip': 'measurement oracle, never a default',
  'oracle.safestRemote': 'measurement oracle, never a default',
  'oracle.rd': 'measurement oracle, never a default',
  'oracle.think': 'measurement oracle (decision-quality ceiling), never a default',
  'oracle.gripThreat': 'measurement oracle (Phase 2 K0: grip in the threat and search deals only), never a default',
  'oracle.gripReply': 'measurement oracle (Phase 2 K0: grip in the Runner reply only), never a default',
  // Merge rule (Jeff 2026-11-07): an item that misses its gate merges off, with its reason
};

/**
 * Module-level `let` in src/ai: what a position is worth reads the pricing context (pricing.ts), not
 * flags flipped around calls. These are the ones left, each with why it is not pricing state. May only shrink.
 */
const MODULE_LETS: Record<string, string> = {
  // The pricing context is immutable frames and this one pointer (the F3 by-position maps are const behind a generation
  // key, valueModel clearStateEntries, L-26)
  'pricing:current': 'the current pricing frame: withPricing points it at a new frame and back, installTop replaces it at the top level',
  'params:made': 'the table id counter (params.ts makeTable): each table a new id, never a value',
  'worker:agent': 'the web worker holds its one agent',
  'synergyTags:SYNERGY': 'the card tag table, filled once from src/ai/cards at load',
  'synergy:ownCache': 'deck profiles by table, side and position (a cache; clearOwnCache replaces it between training games)',
  'valueModel:deckCard': 'the deck-average hook handValues registers once (an import cycle otherwise)',
  'valueModel:agendaOdds': "the Runner's agenda-belief port evaluate.ts registers once (hiddenPool.ts rootAgendaBelief; an import cycle otherwise, ai-honest-runner-view)",
  'valueModel:nextStateId': "guardLoop's id counter for positions",
};

/**
 * Every top-level declaration of pricing.ts, `const` included, so module state can't come back unseen. The
 * only state is `current` (the pointer); `frameChecks` is a test-only switch, `keysOf` a cache of each immutable frame's
 * keys (a frame never changes, so its keys never go stale). A new declaration goes here with its reason.
 */
const PRICING_DECLARATIONS: Record<string, string> = {
  'type Plan': 'a type',
  'interface Anchor': 'a type',
  'interface Pricing': 'a type',
  'const frameChecks': "test-only switch (tests/setup.ts): frames frozen and their Sets sealed; off in play",
  'function valueSet': 'makes a known set (sealed under frameChecks)',
  'const refuse': "frameChecks' throwing Set write",
  'function sealed': "makes a Set throw on writes (frameChecks; the top-level frame's empty set always)",
  'function checked': 'frameChecks helper: freezes a new frame',
  'let current': 'THE pointer: the one piece of module state',
  'const pricing': 'reads the pointer',
  'const plan': 'reads the pointer',
  'function framed': 'makes a frame from a patch (or returns the current one when nothing changes)',
  'function withPricing': 'the scope setter',
  'function installTop': 'the top-level setter (throws inside a scope)',
  'function asSide': 'a side scope (a frame through withPricing)',
  'function leafHandByCard': 'reads the pointer',
  'const actingSide': 'reads the pointer',
  'const runnerFrame': 'reads the pointer',
  'interface FrameKeys': 'a type',
  'const keysOf': "a cache of each frame's keys, keyed by the frame object (frames are immutable)",
  'function frameKeys': 'the key method',
  'function buildKeys': "the key method's builder",
  // Learned round 1 part 1 (part1-brief.md 2.2): the tables live in the frame (`table`, `tables`); these read or set it
  'interface Tables': 'a type',
  'const oneTable': 'makes the roles for withParams (one table for every role)',
  'function playTables': "makes play's roles from the shipped tables (part 7)",
  'const PLAY': "a constant: play's roles, made once at load from params.ts PLAY_TABLES (frozen tables)",
  'const NO_TABLE': 'a constant: the training top frame\'s table, which throws when read',
  'const P': 'reads the pointer (the frame\'s table)',
  'const tablesInForce': 'reads the pointer',
  'const tableFor': 'reads the pointer (the frame\'s tables)',
  'function rolesKey': 'reads the pointer',
  'const rootFrames': 'a counter for the lean training record (scripts and tests read it); never read by a decision',
  'function setTables': 'the top-level setter for training (throws inside a scope)',
  'function withParams': 'a top-level scope for tests and scripts (throws inside a scope)',
  'const inTraining': 'reads the pointer',
  'function roundZeroRead': "a harness's round-0 scope (top level)",
  'function allRoundZero': 'roundZeroRead: every table a frame can read is round-0 (part 7 review R1)',
  'function checkTable': 'frameChecks helper: a table written in place throws',
  'function agentDecision': 'a side scope (asSide), counted in rootFrames',
  'function modelling': 'a table-only scope (a frame through withPricing)',
};

/**
 * AI-LATER-MONEY-HANDMADE-MEMO's guard: the module-level WeakMaps keyed by GameState outside
 * valueModel, each named with how a board edited in place after it was asked is caught. `stateEntries`: the F3 maps,
 * filled through valueModel stateEntries, whose tripwire freezes an asked board in the tests (askedFreeze). `freezeAsked`:
 * a map whose set calls freezeAsked, the same tripwire. The others are not tripwired; a new one goes on
 * this list, through stateEntries or memo, or with its reason.
 */
const STATE_CACHES: Record<string, 'stateEntries' | string> = {
  'damageClock:threats': 'stateEntries',
  'damageClock:handThreats': 'stateEntries',
  'damageClock:certainUses': 'stateEntries',
  'scoreChance:scoreChances': 'stateEntries',
  'scoreChance:reachesBySpare': 'stateEntries',
  'scoreChance:needsByGrip': 'stateEntries',
  'scoreChance:handChances': 'stateEntries',
  'handValues:deckAverage': 'stateEntries',
  'handValues:clickCache': 'stateEntries',
  'hiddenPool:pools': 'stateEntries',
  'hiddenPool:sureHq': 'stateEntries',
  'simpleCorp:settledPlays': 'stateEntries',
  'turnPlanner:runnerViews': 'freezeAsked on the board and the view: the guessed view per decision board (R-115)',
  'turnPlanner:corpViews': 'freezeAsked on the board and the view: the guessed view per decision board (R-115)',
  'evaluate:tagDamageDecks': "not tripwired: keyed by the Corp's state object, whether its live cards hold a damage-clock tag use (a deck fact, no value)",
  'promptChain:runAfters': 'not tripwired: the one-step boards the run term simulated, per answer (outside F3)',
  'promptOutcome:rootRdIds': "not tripwired: the R&D cards the Corp knows the place of, per board (F117 D1 (ii); read from the board's rdKnownToCorp only)",
  'stopperDenial:byRoot': "not tripwired: a stopper's denial per decision root (its anchor), keyed by the frame, the stopper, its counters and the tags of the board priced, read on the root: no entry hangs on the board it prices",
  'promptOutcome:facesShown': "not tripwired: the cards a prompt board's active prompt shows by face (F117 D1 (i); core/view.ts's face rule, read once per prompt state)",
  'cards/systemGateway:rootRd': "not tripwired: the decision root's R&D, carried to its look-aheads (not a value)",
  'runner/prompt:shownByState': "freezeAsked: the cards the engine's view shows the Runner in its prompt, per board (B3; tripwired since B4a, brief rev 1d)",
  'boards:built': "freezeAsked on the boards it serves: lever G's board after (board, action), the engine's output only (speed pass, addendum-g.md; frozen and seed in the key)",
};

/**
 * Exported mutable module objects that are on-hit audits (a script switches one on and reads its counts; off in play):
 * the module-let guard above sees `let` only (audit SB-AUDIT-FLAG). May only shrink.
 */
const AUDIT_FLAGS = ['boards:priceAudit', 'corp/rezMoney:rezMoneyAudit', 'damageClock:threatsAudit', 'handValues:clickAudit', 'handValues:drawAudit', 'stepCounts:installChainAudit', 'synergy:ownAudit', 'valueModel:buildAudit'];

/**
 * Every comparison with a card in runs.ts and its peels, runnerAI.ts and every file under runner/, that is a
 * `cardCode ===`/`!==`, a use of a card-code constant (defined there or imported from runs.ts), a card code literal, or a
 * `.title` compared, keyed by its line's text, with the reason it stays. May only shrink: a card fact goes to
 * its entry (src/ai/cards, RunFacts), not into a new comparison.
 */
// Manegarm's toll is the card's entry's holdFacts.approach, read through iceCosts.ts approachTolls (tracker R-10d)
const CARD_COMPARISONS: Record<string, string> = {
  'breakPlans.ts: export const faceupCopies = (breaker: CardInstance): number => (breaker.hostedCards ?? []).filter(h => h.cardCode === breaker.cardCode && !h.tokens?.facedown).length;':
    'faceupCopies (R-261a): generic, a card\'s hosted copies of itself (BreakerFacts.breakByHostedCopy names the card: Matryoshka)',
  'subroutineCosts.ts: return state.runner.rig.programs.filter(c => c.cardCode === code && c.hostedOnId === ice.instanceId);':
    'hostedTrojans: generic, the code its caller passes (counterValues.ts hostShare since B3b: the first copy of an idle trojan on a host)',
  'runner/walkTranslate.ts: return !!run && (src.cardCode === run.eventCode || run.runEffects.some(e => e.instanceId === src.instanceId));':
    "runSource (R-D 3b B1): a prompt's card is the run's own event, a card identity read from the run, not a card's fact",
};

describe('AI code health (audit guards)', () => {
  // Found-list rows 20 and 34: every `name` (path:line) location in docs/ai-priced-quantities.md must hold the name. A branch that
  // moves an owner's line refreshes the location by hand (the script's --fix only moves one it can prove).
  it('keeps every location in the AI registry on a line that holds its name', () => {
    const root = new URL('..', import.meta.url);
    const run = spawnSync(process.execPath, ['scripts/value-owners/verify-registry.mjs', '--all'], { cwd: root, encoding: 'utf8' });
    expect(run.stdout).toMatch(/locations checked/);
    expect(run.stdout + run.stderr, 'stale registry locations (docs/ai-priced-quantities.md)').toMatch(/ 0 stale/);
  });

  it('keeps the on-hit audit objects to this list, each off by default', () => {
    const dir = new URL('../src/ai/', import.meta.url);
    const found = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ts')).flatMap(file =>
      [...readFileSync(new URL(file, dir), 'utf8').matchAll(/^export const (\w+Audit) = \{ on: (\w+)/gm)].map(m => ({ key: `${file.replace(/\\/g, '/').replace(/\.ts$/, '')}:${m[1]}`, on: m[2] })),
    );
    expect(found.map(x => x.key).sort()).toEqual([...AUDIT_FLAGS].sort());
    expect(found.filter(x => x.on !== 'false')).toEqual([]);
  });

  it('keeps pricing state in the pricing context: no new module-level let in src/ai', () => {
    const dir = new URL('../src/ai/', import.meta.url);
    const found = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ts')).flatMap(file =>
      [...readFileSync(new URL(file, dir), 'utf8').matchAll(/^(?:export )?let (\w+)/gm)].map(m => `${file.replace(/\.ts$/, '')}:${m[1]}`),
    );
    expect(found.filter(key => !(key in MODULE_LETS)), 'a flag that changes what a position is worth goes in pricing.ts (withPricing)').toEqual([]);
    expect(Object.keys(MODULE_LETS).filter(key => !found.includes(key))).toEqual([]);
  });

  it('holds no module state in pricing.ts but the current frame (B1b bar 3): every top-level declaration is named', () => {
    const text = readFileSync(new URL('../src/ai/pricing.ts', import.meta.url), 'utf8');
    const found = [...text.matchAll(/^(?:export )?(const|let|var|function|interface|type|class|enum) (\w+)/gm)].map(m => `${m[1]} ${m[2]}`);
    expect(found.filter(d => !(d in PRICING_DECLARATIONS)), 'name it in PRICING_DECLARATIONS, with why it is not module state').toEqual([]);
    expect(Object.keys(PRICING_DECLARATIONS).filter(d => !found.includes(d))).toEqual([]);
    expect(found.filter(d => /^(let|var) /.test(d))).toEqual(['let current']);
  });

  it('names every module-level WeakMap keyed by GameState outside valueModel, and fills the tripwired ones through stateEntries (audit 2026-11-26)', () => {
    const dir = new URL('../src/ai/', import.meta.url);
    const text = (file: string) => readFileSync(new URL(file, dir), 'utf8');
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ts') && f !== 'valueModel.ts');
    const found = files.flatMap(file => [...text(file).matchAll(/^(?:export )?(?:const|let) (\w+)\b[^\n]*new WeakMap<GameState\b/gm)].map(m => `${file.replace(/\\/g, '/').replace(/\.ts$/, '')}:${m[1]}`));
    expect(found.filter(key => !(key in STATE_CACHES)), 'name it in STATE_CACHES: through stateEntries, or why not').toEqual([]);
    expect(Object.keys(STATE_CACHES).filter(key => !found.includes(key))).toEqual([]);
    for (const [key, how] of Object.entries(STATE_CACHES).filter(([, how]) => how === 'stateEntries')) {
      const [file, name] = key.split(':');
      expect(text(`${file}.ts`), key).toMatch(new RegExp(`stateEntries\\(${name}, state\\)`));
      expect(how).toBe('stateEntries');
    }
  });

  it('reads the diagnostics sink only through its write helpers (audit Step 3 group B: no decision reads it)', () => {
    const dir = new URL('../src/ai/', import.meta.url);
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ts'));
    const text = (file: string) => readFileSync(new URL(file, dir), 'utf8');
    // The context field is touched in diagnostics.ts only, once in each helper (tally, note, inReply; clockOn went with the threat model, ai-threat-delete)
    expect(files.filter(f => f !== 'diagnostics.ts' && /\.diagnostics\b/.test(text(f))), 'write through tally / note').toEqual([]);
    expect([...text('diagnostics.ts').matchAll(/pricing\(\)\.diagnostics/g)].length).toBe(3);
    // The setup functions that hand out the sink are for scripts and tests, never imported by the AI itself; askTiming.ts
    // is the app's boundary (the beta timing readout's sink around one ask, worker.ts and client.ts), not AI logic
    const setup = files.filter(f => /import \{[^}]*\b(installDiagnostics|withDiagnostics|newDiagnostics)\b[^}]*\} from '\.\/diagnostics'/.test(text(f)));
    expect(setup).toEqual(['askTiming.ts']);
    expect(files.filter(f => /from '\.\.?\/askTiming'/.test(text(f))).map(f => f.replace(/\\/g, '/')).sort(), 'askTiming is for the app boundary only').toEqual(['client.ts', 'worker.ts']);
    const exported = [...text('diagnostics.ts').matchAll(/^export (?:const|function|interface|type) (\w+)/gm)].map(m => m[1]).sort();
    expect(exported).toEqual(['Diagnostics', 'inReply', 'installDiagnostics', 'newDiagnostics', 'note', 'tally', 'withDiagnostics']);
  });

  it('names no new card codes in the shared value files', () => {
    const found = VALUE_FILES.flatMap(file =>
      [...readFileSync(new URL(`../src/ai/${file}.ts`, import.meta.url), 'utf8').matchAll(/'(3\d{4})'/g)].map(m => `${file}:${m[1]}`),
    );
    const unlisted = found.filter(key => !(key in CODES_IN_VALUE_FILES));
    expect(unlisted, 'move the card logic to its entry in src/ai/cards/').toEqual([]);
    // A listed code that's gone: take it off the list
    expect(Object.keys(CODES_IN_VALUE_FILES).filter(key => !found.includes(key))).toEqual([]);
  });

  it('compares with a card in runs.ts and its peels, runnerAI.ts and runner/ only where the list says why (R-A A-move; R-B B2)', () => {
    // runner/ stays inside this guard
    const runner = (readdirSync(new URL('../src/ai/runner/', import.meta.url)) as string[]).filter(f => f.endsWith('.ts')).map(f => `runner/${f}`);
    expect(runner).toContain('runner/run.ts');
    // runs.ts's peels stay inside this guard
    const files = ['runs.ts', 'subroutineCosts.ts', 'breakPlans.ts', 'iceCosts.ts', 'serverOdds.ts', 'accessPrices.ts', 'breachWorth.ts', 'runnerAI.ts', ...runner];
    const source = (f: string) => readFileSync(new URL(`../src/ai/${f}`, import.meta.url), 'utf8');
    // Card-code constants: defined in either file (`const NAME = '3dddd'`), whether used there or imported from runs.ts
    const constants = files.flatMap(f => [...source(f).matchAll(/const ([A-Z_]+) = '3\d{4}'/g)].map(m => m[1]));
    // None are left (the last two are card-entry facts now); one that comes back is caught by name below
    const usesConstant = constants.length ? new RegExp(`\\b(${constants.join('|')})\\b`) : /(?!)/;
    const found = files.flatMap(f =>
      source(f)
        .split('\n')
        .map(line => line.trim())
        .filter(line => !line.startsWith('//') && !line.startsWith('*') && !line.startsWith('import ') && !/^(export )?const [A-Z_]+ = '3\d{4}';/.test(line))
        .filter(line => /\bcardCode\s*[!=]==/.test(line) || usesConstant.test(line) || /'3\d{4}'/.test(line) || /\.title\s*[!=]==/.test(line))
        .map(line => `${f}: ${line}`),
    );
    expect(found.filter(key => !(key in CARD_COMPARISONS)), 'move the card fact to its entry (src/ai/cards, RunFacts)').toEqual([]);
    // A listed comparison that's gone: take it off the list
    expect(Object.keys(CARD_COMPARISONS).filter(key => !found.includes(key))).toEqual([]);
  });

  it('keeps every measurement oracle off and off for the Runner (spec-round2.md: an oracle never ships on)', () => {
    expect(Object.values(tuning.plan.oracle).every(v => v === false)).toBe(true);
    expect(sideOff.runner).toContain('oracle');
  });

  // TEST-SCRIPT-DECIDE-COPIES-STALE (F146): scripts are not typechecked (tsconfig.json includes src, tests, worker,
  // server), so a script that reads a plan switch moved or deleted from tuning.plan reads undefined with no error and
  // measures a Corp beta no longer plays. Code only: a tree patch's text (a string or template) names an older src's
  // switches on purpose. One level down too, for a switch that is an object (plan().runnerDebts.<name>).
  it('reads in scripts/ only plan switches that tuning.plan has (audit 2026-12-01)', () => {
    const plan = tuning.plan as unknown as Record<string, unknown>;
    const reads = (file: string, text: string): string[] => {
      const out: string[] = [];
      const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[mc]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
      const at = (n: ts.Node) => `${file}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const visit = (n: ts.Node) => {
        const call = ts.isPropertyAccessExpression(n) ? n.expression : undefined;
        if (call && ts.isPropertyAccessExpression(n) && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'plan' && !call.arguments.length) {
          const name = n.name.text;
          if (!(name in plan)) out.push(`${at(n)} plan().${name}`);
          else {
            const sub = plan[name];
            const parent = n.parent;
            if (sub && typeof sub === 'object' && ts.isPropertyAccessExpression(parent) && parent.expression === n && !(parent.name.text in sub)) out.push(`${at(n)} plan().${name}.${parent.name.text}`);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(src);
      return out;
    };
    // The guard bites: a code read of a missing switch, and of a missing debt, but not a patch's text
    expect(reads('x.ts', 'plan().tagFirst; plan().runnerDebts.hqRepaet; plan().runnerDebts.hqRepeat; const t = `plan().pettyCashFirst`;')).toEqual(['x.ts:1 plan().tagFirst', 'x.ts:1 plan().runnerDebts.hqRepaet']);
    const dir = new URL('../scripts/', import.meta.url);
    // Only a file that says `plan()` is parsed (F185)
    const files = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => /\.(ts|mts|js|mjs|cjs)$/.test(f));
    expect(files.flatMap(f => {
      const text = readFileSync(new URL(f, dir), 'utf8');
      return /\bplan\s*\(\s*\)/.test(text) ? reads(f, text) : [];
    })).toEqual([]);
  });

  it('has no off switch without a reason', () => {
    const off = Object.entries(tuning.plan).flatMap(([name, value]) =>
      value === false ? [name] : value && typeof value === 'object' ? Object.entries(value).filter(([, v]) => v === false).map(([side]) => `${name}.${side}`) : [],
    );
    expect(off.filter(name => !(name in OFF_SWITCHES)), 'an off switch: delete its path, or give the reason here').toEqual([]);
    expect(Object.keys(OFF_SWITCHES).filter(name => !off.includes(name))).toEqual([]);
  });

  // Tracker R-120 (AI-HIDDEN-INSTALLED-PREDICATE-COPIES):
  // "hidden from the Runner" is one engine test, helpers.ts openInstalled and its negation hiddenFromRunner (rules
  // 1.12.1, 10.2.2a, 10.2.3a). Outside helpers.ts, a read of `.runnerKnows` with `isRezzed` or `faceUp` on its line or
  // the three before is a copy of that test; only the ones left on purpose are listed, by file and count, each with its
  // reason (readers: runner-rework/r-c1/m1/readers.md). A new copy reads the engine's predicate, or is listed here.
  const HIDDEN_TEST_LEFT: Record<string, [number, string]> = {
    'core/view.ts': [1, "the view's field copy of runnerKnows beside faceUp's (not a test)"],
    'core/view/reconstruct.ts': [1, "the rebuilt board's field copy of runnerKnows beside faceUp's (not a test)"],
    'ui/components/RunOverlay.tsx': [3, "the viewer's peek (canPeekCorp) and the 'seen' badge (known but facedown, another fact); UI outside M1's files"],
    'ui/components/ServerColumn.tsx': [5, "the viewer's peek (canCorpPeek) and the 'seen' badges (known but facedown, another fact); UI outside M1's files"],
    'ui/mobile/MobileCardSheet.tsx': [1, "the viewer's sight (canSee*Secrets, identities, the hidden placeholder); UI outside M1's files"],
    'ui/mobile/MobileCorpBoard.tsx': [5, "the viewer's sight (corpVisible) and the 'seen' badges (known but facedown, another fact); UI outside M1's files"],
    'ui/mobile/MobileServerSheet.tsx': [3, "the viewer's sight (corpVisible) and the 'seen' badge (known but facedown, another fact); UI outside M1's files"],
  };
  it("reads a side's score in src/ai only through progress (valueModel.ts) or at the classed sites (F201, red team 2026-12-04-f201-f202 #10)", () => {
    // Nearness to the win is progress (score + 7 - pointsToWin, rules 1.17.2); a raw read is only where the printed score
    // is the rule or the key: each count is the file's raw `corp.score` / `runner.score` reads, comments out
    const LEFT: Record<string, [number, string]> = {
      'valueModel.ts': [2, "fingerprint's frameChecks key (with pointsToWin beside it)"],
      'winNow.ts': [4, "the win target (pointsToWin - score), the search key's score (with pointsToWin), the win test score >= pointsToWin, and the kill side's modelled score (canStillKill: the points it scores this turn added for the threat gates)"],
      'subroutineCosts.ts': [2, 'threatOver: a Threat condition reads the printed score (rules 10.12.3)'],
      'cards/liberation.ts': [2, 'Threat reads the printed score (rules 10.12.3)'],
      'corp/rez.ts': [1, 'a modelled steal adds points to the score itself'],
      'turnPlanner.ts': [2, "the Corp's positionKey (forbidden in F201; tracker F207)"],
      'damageClock.ts': [2, "threatReach: the threat level a Corp's scored agenda or the Runner's steal reaches (rules 1.17.1a reads the printed scores)"],
      'cards/elevation.ts': [2, "a Runner-side card price on the Runner's own score: no Runner identity changes its target"],
      'cards/downfall.ts': [1, "Complete Image's play condition: the Runner has 3 or more agenda points (the printed score is the rule)"],
      'simpleCorp.ts': [3, "the clean-sheet Corp's rules: did a line score (the printed score went up, a fact), and the SC_OVERRIDES measurement log"],
    };
    const dir = new URL('../src/ai/', import.meta.url);
    const files = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => f.endsWith('.ts'));
    const found: Record<string, number> = {};
    for (const f of files) {
      const code = readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      const n = [...code.matchAll(/\b(?:corp|runner)\.score\b/g)].length;
      if (n) found[f] = n;
    }
    expect(found, "read progress(state, side), or class the read here with its reason").toEqual(Object.fromEntries(Object.entries(LEFT).map(([f, [n]]) => [f, n])));
  });

  it('tests "hidden from the Runner" only through the engine predicate, outside the listed copies (R-C1 M1)', () => {
    const src = new URL('../src/', import.meta.url);
    const files = (readdirSync(src, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => /\.tsx?$/.test(f) && f !== 'core/engine/helpers.ts');
    const found: Record<string, number> = {};
    for (const f of files) {
      // Comments out (kept as blank space, so the line numbers hold); then each read (not a write, not a delete) of the flag
      const code = readFileSync(new URL(f, src), 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).split('\n').map(l => l.replace(/\/\/.*$/, ''));
      code.forEach((line, i) => {
        for (const m of line.matchAll(/\.runnerKnows\b(?!\s*=[^=])/g)) {
          if (/delete\s+\S*$/.test(line.slice(0, m.index))) continue;
          if (/isRezzed|faceUp/.test(code.slice(Math.max(0, i - 3), i + 1).join('\n'))) found[f] = (found[f] ?? 0) + 1;
        }
      });
    }
    const left = Object.fromEntries(Object.entries(HIDDEN_TEST_LEFT).map(([f, [n]]) => [f, n]));
    expect(found, 'read helpers.ts openInstalled / hiddenFromRunner, or list the copy with its reason').toEqual(left);
  });

  it('hiddenFromRunner is the negation of openInstalled over every flag (R-C1 M1)', () => {
    const c = createCardInstance({ nextInstanceId: 1 }, '30066');
    for (const isRezzed of [false, true]) for (const faceUp of [undefined, false, true]) for (const runnerKnows of [undefined, true]) {
      const x = { ...c, isRezzed, faceUp, runnerKnows };
      expect(hiddenFromRunner(x)).toBe(!isRezzed && !faceUp && !runnerKnows);
      expect(openInstalled(x)).toBe(!hiddenFromRunner(x));
    }
  });

  // Corp pipeline guards
  const aiFiles = () => (readdirSync(new URL('../src/ai/', import.meta.url), { recursive: true }) as string[]).filter(f => f.endsWith('.ts'));
  const aiText = (f: string) => readFileSync(new URL(`../src/ai/${f}`, import.meta.url), 'utf8');

  it('reads the run position in src/ai only through iceAtPosition or at a listed read that is right while the position is empty (audit 2026-11-18, AI-RUN-POSITION-EMPTY)', () => {
    // While run.positionEmpty is set (the Runner's ice left: rules 6.2.4, 8.5.10), server.ice[icePosition] is the ice just
    // outward of the empty position, already passed (6.2.6b; src/core/engine/helpers.ts iceLeavingPosition). A new read
    // goes through iceAtPosition, or comes here with why it is right then. The reasons are the audit's table (question 4)
    const REZ_WINDOW = 'a rez window only, and the engine allows no rez at an empty position (src/core/engine/actions/corp.ts, iceAtPosition)';
    const INWARD = 'slice(0, icePosition) is exactly the ice inward of the Runner, empty position or not';
    const READS: [file: string, line: string, why: string][] = [
      ['simpleCorp.ts', 'if (run.icePosition !== null && !rezEffectOf(card.cardCode) && bypassedOnRez(state, server, run.icePosition, card)) continue;', `runRez's bypass read: ${REZ_WINDOW}`],
      ['corp/hold.ts', 'const pos = opts.from ?? run?.icePosition ?? (tolls.length || stoppers.length ? -1 : null);', `runQuestion's default: every caller without \`from\` is ${REZ_WINDOW}; with no position and an approach toll ahead, past the last ice (R-C1 W0b commit 2)`],
      ['corp/hold.ts', 'from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;', 'runStands, the Movement Phase or an empty position: icePosition - 1 is the next ice inward either way'],
      ['corp/hold.ts', 'from = run.icePosition ?? -1;', "runStands' encounter: an empty position takes the Movement branch before it"],
      ['corp/hold.ts', 'from = run.icePosition ?? sv.ice.length - 1;', "runStands' approach: an empty position takes the Movement branch before it"],
      ['runner/walkView.ts', 'const from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;', "the Runner's question, runStands' Movement branch (R-C1 W1): icePosition - 1 is the next ice inward either way"],
      ['runner/walkView.ts', 'const from = run.icePosition ?? -1;', "the Runner's question, runStands' encounter: an empty position takes the Movement branch before it"],
      ['runner/walkView.ts', 'const from = run.icePosition ?? sv.ice.length - 1;', "the Runner's question, runStands' approach: an empty position takes the Movement branch before it"],
      ['runner/walkTranslate.ts', 'const inward = new Set((sv?.ice ?? []).slice(0, run.icePosition ?? 0).map(c => c.instanceId));', `the translator's jack-out in the Movement Phase (R-C1 W1 commit 3): ${INWARD}`],
      ['iceCosts.ts', 'if (!run || !server || run.icePosition === null) return 0;', 'creditsAhead: a null check'],
      ['iceCosts.ts', 'if (!run || !server || run.icePosition === null) return { ahead: 0, current: now?.need ?? 0 };', 'iceCreditsAhead: a null check'],
      ['iceCosts.ts', 'const inner = server.ice.slice(0, run.icePosition).filter(c => !trashed?.has(c.instanceId));', `creditsAhead: ${INWARD}`],
      ['iceCosts.ts', 'const inner = server.ice.slice(0, run.icePosition);', `iceCreditsAhead: ${INWARD}`],
      ['iceCosts.ts', 'if (!run || run.icePosition === null) return new Set();', 'bypassesAhead: a null check'],
      ['iceCosts.ts', 'const current = state.corp.servers[run.server]?.ice[run.icePosition];', "bypassesAhead: the outward ice counts as one more encounter, the same \"to be safe\" count it makes for the ice just passed"],
      ['iceCosts.ts', 'const at = run?.server === server ? run.icePosition : null;', 'iceMayFlatline: reads the phase and positionEmpty with it, so a passed ice is out'],
      ['runs.ts', 'const pos = run.icePosition;', "runRestWorth: `i < pos` is the ice inward; `i === pos` only with the position not empty"],
      ['cards/midnightSun.ts', "const at = run.phase === 'initiation' ? ice : run.icePosition === null ? 0 : run.icePosition + (run.phase === 'movement' || run.positionEmpty ? 0 : 1);", "Into the Depths' ice still ahead: the ice at the position counts only with the position not empty"],
      ['playout.ts', 'server.ice[run.icePosition] ? [server.ice[run.icePosition]] : []', 'rezCandidates: the legality filter after it drops the outward ice (no rez at an empty position)'],
    ];
    const comment = (t: string) => /^(\/\/|\*|\/\*\*)/.test(t);
    const reads = aiFiles().flatMap(f =>
      aiText(f)
        .split('\n')
        .map(l => l.trim())
        .filter(l => !comment(l) && /\bicePosition\b/.test(l.replace(/'icePosition'/g, '')) && !l.includes('iceAtPosition('))
        .map(l => ({ file: f.replace(/\\/g, '/'), line: l })),
    );
    const unlisted = reads.filter(r => READS.filter(([f, l]) => f === r.file && r.line.includes(l)).length !== 1);
    expect(unlisted, 'a read of run.icePosition with no reason listed: use iceAtPosition, or list why it is right while run.positionEmpty').toEqual([]);
    const unused = READS.filter(([f, l]) => !reads.some(r => r.file === f && r.line.includes(l)));
    expect(unused, 'a listed read that is gone: drop it from the list').toEqual([]);
  });

  it("runStands' one reading at an open subroutine choice stays sound: no self-trashing ice can lend to a borrow (AI Coordinator ruling on found row 68; read the comment at runStands in src/ai/corp/hold.ts)", () => {
    // The argument: a subroutine still ahead never lowers what the Runner needs, except trashThisIce, which takes its ice
    // out of a later borrow (Mycoweb 35053: "Resolve 1 subroutine on a rezzed sentry." / "... on another rezzed code
    // gate."). So every ice with a trashThisIce fact, printed or granted, is run through the walk's lender rule (lends) for
    // every borrow any ice makes, and none may lend
    const s = newGame(3);
    const facts = (labels: string[]) => labels.map(l => subroutineFacts(l).does);
    const ice = ALL_CARDS.filter(c => c.type_code === 'ice').map(c => createCardInstance(s, c.code));
    const labelsOf = (c: ReturnType<typeof createCardInstance>) => (iceScript(c)?.subroutines ?? []).map(sub => sub.label);
    const borrows = [...new Set(ice.flatMap(c => facts(labelsOf(c)).flat().flatMap(e => (e.kind === 'borrow' ? [e.subtype] : []))))];
    const trashes = (does: { kind: string }[][]) => does.some(d => d.some(e => e.kind === 'trashThisIce'));
    const selfTrashers = ice.filter(c => trashes(facts(labelsOf(c))));
    // Not vacuous: Vicsek trashes itself, Mycoweb borrows
    expect(selfTrashers.map(c => c.cardCode)).toContain('36042');
    expect(borrows.length).toBeGreaterThan(0);
    const lending = selfTrashers.flatMap(c => borrows.filter(b => lends(iceSubtypes(c, s), b)).map(b => `${c.cardCode} lends to a ${b} borrow`));
    expect(lending, 'a self-trashing ice can lend: read the comment at runStands (src/ai/corp/hold.ts) and read that subroutine both ways again for this case').toEqual([]);
    // A granted subroutine (Thunderbolt Armaments) goes on any ice, a lender too: none may trash its ice
    const granted = ALL_CARDS.filter(c => trashes(facts((getCardScript(c.code)?.grantedSubroutines ?? []).map(sub => sub.label)))).map(c => c.code);
    expect(granted, 'a granted subroutine trashes its ice: read the comment at runStands (src/ai/corp/hold.ts)').toEqual([]);
  });

  it('builds no Corp install destination in src/ai (the Corp picks its installs from the legal list)', () => {
    // An install action built with a server: none since the old Corp's placement owner (corp/placement.ts) was deleted
    const ALLOWED: Record<string, string> = {
      'runnerAI.ts': 'Runner installs have no server',
    };
    // A destination written any way: a property (`targetServerId: x`), a shorthand (`{ ...pick, targetServerId }`) or an
    // assignment (`a.targetServerId = x`); a type's optional field (`targetServerId?:`) is not a write (audit SB-PLACEMENT-GUARD-WEAK)
    const writes = /\b(targetServerId|asNewRemote)\s*:(?!\s*(string|boolean)\b)|[{,]\s*(targetServerId|asNewRemote)\s*[,}]|\.(targetServerId|asNewRemote)\s*=(?!=)/;
    const found = aiFiles().filter(f => writes.test(aiText(f)));
    expect(found.filter(f => !(f in ALLOWED))).toEqual([]);
  });

  // The value-import graph of src/ai (type-only imports left out: they vanish at run time)
  const importGraph = () => {
    const files = aiFiles().map(f => f.replace(/\\/g, '/'));
    const graph: Record<string, string[]> = {};
    for (const f of files) {
      const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '';
      graph[f] = [...aiText(f).matchAll(/^(?:import|export)\s+(?!type\b)[^'"]*?from\s+'(\.[^']+)'/gm)]
        .map(m => new URL(m[1], `file:///${dir}`).pathname.slice(1))
        .flatMap(p => [`${p}.ts`, `${p}/index.ts`].filter(c => c in Object.fromEntries(files.map(x => [x, 1]))).slice(0, 1));
    }
    return graph;
  };
  /** The strongly connected components with more than one module (Tarjan). */
  const cycles = (graph: Record<string, string[]>): string[][] => {
    let n = 0;
    const index: Record<string, number> = {}, low: Record<string, number> = {}, stack: string[] = [], on = new Set<string>(), out: string[][] = [];
    const visit = (v: string) => {
      index[v] = low[v] = n++;
      stack.push(v);
      on.add(v);
      for (const w of graph[v]) {
        if (!(w in index)) {
          visit(w);
          low[v] = Math.min(low[v], low[w]);
        } else if (on.has(w)) low[v] = Math.min(low[v], index[w]);
      }
      if (low[v] !== index[v]) return;
      const c: string[] = [];
      for (let w = ''; w !== v; ) {
        w = stack.pop()!;
        on.delete(w);
        c.push(w);
      }
      if (c.length > 1) out.push(c);
    };
    for (const v of Object.keys(graph)) if (!(v in index)) visit(v);
    return out;
  };

  /**
   * The value imports inside src/ai's import cycles, by importing file (shrink only). The valuation layer is one cycle by
   * design (the card entries read the layer, the layer reads the entries: cards/index.ts); what must not grow is the
   * number of imports holding it together. A new import inside a cycle fails with its edge named: break it (a port, a
   * type-only import, a helper moved below the cycle) or list it here with the owner's reason in the commit. An edge
   * listed here that the code no longer has fails until it is removed, so the list only shrinks.
   * Edges are compared after PEELED_FROM, so a file peeled out of an owner (RULE-OWNER-FILES) inherits its parent's
   * edges: a peel that only moves code adds no edge, and the parent's import of its own peel is not one. Written from
   * beta 1df39c6 (the valuation cycle: 24 files, 119 edges; 124 in all cycles).
   */
  const CYCLE_EDGES: Record<string, string[]> = {
    'accessRisk.ts': ['effectValues.ts', 'handValues.ts'],
    'cardPlans.ts': ['cards/index.ts', 'effectValues.ts', 'evaluate.ts', 'runs.ts'],
    'cardProfiles.ts': ['cards/index.ts'],
    'cardValues.ts': ['cardProfiles.ts', 'cards/index.ts', 'effectValues.ts'],
    'cards/downfall.ts': ['effectValues.ts', 'runs.ts'],
    'cards/elevation.ts': ['cardPlans.ts', 'cardValues.ts', 'counterValues.ts', 'effectValues.ts', 'runs.ts'],
    'cards/index.ts': ['cards/downfall.ts', 'cards/elevation.ts', 'cards/liberation.ts', 'cards/midnightSun.ts', 'cards/parhelion.ts', 'cards/systemGateway.ts', 'cards/uprising.ts', 'cards/vantagePoint.ts'],
    'cards/liberation.ts': ['counterValues.ts', 'effectValues.ts', 'evaluate.ts', 'placedCounters.ts', 'runs.ts'],
    'cards/midnightSun.ts': ['effectValues.ts', 'placedCounters.ts', 'runs.ts'],
    'cards/parhelion.ts': ['effectValues.ts'],
    'cards/systemGateway.ts': ['cardProfiles.ts', 'counterValues.ts', 'effectValues.ts', 'evaluate.ts', 'nextTurnMoney.ts', 'runs.ts'],
    'cards/uprising.ts': ['effectValues.ts'],
    'cards/vantagePoint.ts': ['effectValues.ts', 'evaluate.ts', 'placedCounters.ts', 'prompts.ts', 'runs.ts', 'tagUse.ts'],
    'counterValues.ts': ['cards/index.ts', 'iceValues.ts', 'runs.ts'],
    'effectValues.ts': ['accessRisk.ts', 'cardProfiles.ts', 'cards/index.ts', 'counterValues.ts', 'evaluate.ts', 'handValues.ts', 'iceValues.ts', 'nextTurnMoney.ts', 'runs.ts'],
    'evaluate.ts': ['accessRisk.ts', 'cardPlans.ts', 'cardProfiles.ts', 'cardValues.ts', 'cards/index.ts', 'counterValues.ts', 'effectValues.ts', 'handValues.ts', 'iceValues.ts', 'nextTurnMoney.ts', 'runs.ts', 'tagUse.ts'],
    'freeRez.ts': ['cards/index.ts'],
    'handValues.ts': ['cardPlans.ts', 'cardProfiles.ts', 'cardValues.ts', 'cards/index.ts', 'counterValues.ts', 'evaluate.ts', 'iceValues.ts', 'nextTurnMoney.ts'],
    'iceValues.ts': ['accessRisk.ts', 'cardValues.ts', 'cards/index.ts', 'evaluate.ts', 'freeRez.ts', 'handValues.ts', 'nextTurnMoney.ts', 'runs.ts'],
    'nextTurnMoney.ts': ['cards/index.ts'],
    'placedCounters.ts': ['cards/index.ts', 'effectValues.ts', 'evaluate.ts', 'handValues.ts', 'runs.ts'],
    'pricing.ts': ['synergy.ts'],
    'prompts.ts': ['cards/index.ts', 'counterValues.ts', 'effectValues.ts', 'evaluate.ts', 'handValues.ts', 'iceValues.ts', 'runs.ts'],
    'runnerReply.ts': ['turnPlanner.ts'],
    'runs.ts': ['cards/index.ts', 'counterValues.ts', 'effectValues.ts', 'evaluate.ts', 'handValues.ts', 'nextTurnMoney.ts'],
    'synergy.ts': ['pricing.ts'],
    'tagUse.ts': ['cards/index.ts', 'effectValues.ts', 'evaluate.ts', 'placedCounters.ts', 'runs.ts'],
    'turnPlanner.ts': ['runnerReply.ts'],
  };
  /** A file peeled out of an owner -> that owner (the peel's step adds its line). */
  const PEELED_FROM: Record<string, string> = {
    'breachWorth.ts': 'runs.ts',
    'accessPrices.ts': 'runs.ts',
    'serverOdds.ts': 'runs.ts',
    'iceCosts.ts': 'runs.ts',
    'keptInstall.ts': 'runs.ts',
    'breakPlans.ts': 'runs.ts',
    'subroutineCosts.ts': 'runs.ts',
    'damageClock.ts': 'effectValues.ts',
    'scoreChance.ts': 'effectValues.ts',
    'promptOutcome.ts': 'prompts.ts',
    'promptChain.ts': 'prompts.ts',
    'promptCards.ts': 'prompts.ts',
    'psiBid.ts': 'prompts.ts',
  };
  const cycleEdges = (): string[] => {
    const graph = importGraph();
    const as = (f: string) => PEELED_FROM[f] ?? f;
    const out = new Set<string>();
    for (const c of cycles(graph)) {
      const inCycle = new Set(c);
      for (const f of c) for (const t of graph[f]) if (inCycle.has(t) && as(f) !== as(t)) out.add(`${as(f)} -> ${as(t)}`);
    }
    return [...out].sort();
  };

  it('keeps corp/ and runner/ out of every import cycle', () => {
    const found = cycles(importGraph());
    expect(found.filter(c => c.some(f => f.startsWith('corp/'))), 'corp/ reads the valuation layer; the layer reads corp/ only through corpPorts.ts').toEqual([]);
    // runner/ holds the order only (tracker R-28)
    expect(found.filter(c => c.some(f => f.startsWith('runner/'))), 'runner/ reads the agent only through its context (runner/core.ts RunnerContext)').toEqual([]);
  });

  it('adds no import inside an import cycle (CYCLE_EDGES, shrink only; a peel inherits its parent\'s edges)', () => {
    const listed = Object.entries(CYCLE_EDGES).flatMap(([f, ts]) => ts.map(t => `${f} -> ${t}`)).sort();
    const found = cycleEdges();
    expect(found.filter(e => !listed.includes(e)), 'new imports inside a cycle: break them or list them in CYCLE_EDGES').toEqual([]);
    expect(listed.filter(e => !found.includes(e)), 'listed edges the code no longer has: remove them from CYCLE_EDGES').toEqual([]);
  });

  // Tracker R-28, ended by R-357: the agents import the planner and the reply, never the other way (the reply's agents and
  // the oracle's play-out are registered by index.ts), so no import cycle holds an agent
  it('keeps every import cycle free of the agents (runnerAI.ts, simpleCorp.ts)', () => {
    const found = cycles(importGraph()).filter(c => c.includes('runnerAI.ts') || c.includes('simpleCorp.ts'));
    expect(found).toEqual([]);
  });

  // Who reaches the Runner agent from outside runnerAI.ts. May only shrink.
  it('constructs HeuristicRunnerAI or calls a rankMainActions outside runnerAI.ts only in these files', () => {
    const ALLOWED: Record<string, string> = {
      'index.ts': 'createAgent: the Normal Runner; the oracle play-out and the reply agents it registers',
      'simpleCorp.ts': "B3's second Runner turn (secondTurnLeaf, SIMPLE.depth2, off by default)",
    };
    const found = aiFiles().map(f => f.replace(/\\/g, '/')).filter(f => f !== 'runnerAI.ts' && /\brankMainActions\(|new HeuristicRunnerAI\b/.test(aiText(f)));
    expect(found.filter(f => !(f in ALLOWED))).toEqual([]);
    expect(Object.keys(ALLOWED).filter(f => !found.includes(f)), 'a file left the list: take it out of ALLOWED').toEqual([]);
  });

  // Tracker R-140: what is left of today's run price is kept for these live readers, each with its reader by file and function and its
  // row. A new reader fails, and so does a reader that left (take it off).
  it("keeps today's run price only for these live readers (untangle U1c; was the fenced path, R-140)", () => {
    const REFUSAL = "the walk's refusal or fact gap (runner/core.ts decide: walkRunAction, then runAction): both Runners' fallback, tracker F142";
    const HELPER = (owner: string) => `${owner}'s helper`;
    const KEPT: Record<string, Record<string, string>> = {
      runAction: { 'runner/core.ts#decide': REFUSAL },
      creditsAhead: { 'accessPrices.ts#accessCredits': HELPER('accessCredits') },
      iceCreditsAhead: { 'iceCosts.ts#creditsAhead': HELPER('creditsAhead') },
      // A Crew takes one ice, so every reader that adds up ice asks with its whole list
      iceTrashOn: { 'iceCosts.ts#creditNeeds': 'the credit readers\' list', 'runs.ts#runPrices': "the price readers' list" },
      creditNeeds: {
        'accessPrices.ts#outsideNeeds': "accessCredits' ice before a run, and accessClicks' bioroids (a trashed one asks no clicks)",
        'iceCosts.ts#iceCreditsAhead': HELPER('creditsAhead'),
        'runner/walkWorth.ts#outsidePrice': "the walk's waste term",
      },
      // R-157: the access's purse when serverValue gets none
      accessCredits: {
        'accessPrices.ts#accessPurseOf': "the steal set's purse when none is passed (R-D cp fix B: serverValue with none, the Corp's certainWin), as stealTax's; R-246: also a steal toll's earlier steals with no purse (stealHit's prior)",
        'accessPrices.ts#stealTax': "the access's purse when serverValue gets none (R-157; the walk passes its end board's purse, Rev 1 S2)",
        'accessPrices.ts#trashNetNoPurse': 'the same, for a trash (R-157; V3: trashNet with no purse; the walk reads purseTrash)',
      },
      // R-10d's toll formula, for the two readers above
      // R-393: runRestWorth reads it as a gate only (a toll the Runner can pay neither way, from what the ice leaves, is no way in)
      approachCost: { 'accessPrices.ts#accessCredits': HELPER('accessCredits'), 'iceCosts.ts#creditsAhead': HELPER('creditsAhead'), 'runs.ts#runRestWorth': 'R-393: the gate on a toll the bank cannot pay' },
      // R-149: the rest of a run once the breach has begun (past the run term's bound, the walk's own `past` value, counted
      // as inRunStats.deep; prompts.ts's sibling 0.8 has its own tracker line)
      runRestWorth: {
        'promptOutcome.ts#scoreOutcome': 'the breach begun (no ice ahead; R-149)',
        'runner/inRun.ts#rest': "the breach begun, or past the last ice (no ice ahead), or past the run term's bound (DEPTH, MAX_ANSWERS: counted, inRunStats.deep; R-149)",
      },
      runPrices: { 'runs.ts#runRestWorth': HELPER('runRestWorth'), 'effectValues.ts#passOdds': "the Corp's steal and run-success odds read the Runner's own way past (ruling-steal-odds 12-17)", 'effectValues.ts#seenWayIn': "stealOdds' run gate: the way in as the Runner sees the ice (R-D ruling, rd-coread-steal-odds 12-18)" },
      // The Corp's rez model reads the Runner's bypasses through bypassesAhead
      runBypasses: { 'iceCosts.ts#bypassesAhead': "the run under way's bypasses: iceCreditsAhead (accessCredits' purse)" },
      // The borrow row's price through icePrice to the walk's outside price
      borrowedSubroutines: { 'subroutineCosts.ts#SUB_ROWS': "the borrow row's price and block with a host (subroutineCost, subroutineBlocks): icePrice's (V8)" },
    };
    for (const [name, allowed] of Object.entries(KEPT)) expect(readersOf(name), name).toEqual(Object.keys(allowed).sort());
    // Deleted (tracker L-47): no reader left (a comment may name one as history; readersOf reads code only)
    for (const name of ['encounterAction', 'approachClickReserve', 'runScore', 'runShortfall', 'runCreditSpend', 'fencedRunCredits', 'bypassSkips', 'windowDerez', 'walkReads', 'walkAnswers', 'callerRows', 'callerFor', 'CallerKind', 'asCaller']) expect(readersOf(name), name).toEqual([]);
    const all = aiFiles().map(f => aiText(f)).join('\n');
    for (const decl of ['function runScore(', 'function runShortfall(', 'function runCreditSpend(', 'fencedRunCredits =', 'function bypassSkips(', 'function windowDerez(', 'function walkReads(', 'walkAnswers =', 'callerRows:', 'runPriceAnswer', 'function callerFor(', 'type CallerKind', 'readonly caller:', 'caller: ']) expect(all.includes(decl), decl).toBe(false);
    // The walk pays the Manegarm toll; prompts.ts has no block of its own
    for (const f of ['prompts.ts', 'promptOutcome.ts', 'promptChain.ts', 'promptCards.ts']) expect(aiText(f), f).not.toMatch(/toll\?\.toll /);
  });

  // D2's list: no run decision reads the per-ice price. Its readers, by file and function: the Corp's valuations and rezzes, iceValues.ts's Runner
  // view (iceWorthOf), runSuccess's passOdds and Vantage Point's sum (debt row), and the walk's outside price (D4's two
  // named approximations). A new reader fails.
  it('reads icePrice, iceCost and iceCreditNeed only at these readers (D2, R-C1 W2)', () => {
    const CORP = "the Corp's valuation or rez (D2: leave)";
    const D2: Record<string, Record<string, string>> = {
      icePrice: {
        'iceCosts.ts#iceCost': 'its total',
        'accessPrices.ts#outsideNeeds': "the purse and the clicks before a run when serverValue gets none (R-157)",
        'runs.ts#runPrices': "runRestWorth's (R-149)",
        'iceCosts.ts#unknownIcePrice': "D4: the unknown ice's outside price, today's policy (V8, CP2: unknown ice only; a known one is walked); their damage risk together apart (unrezzedRouteRisk); read by the walk's outsidePrice and stealOdds' run gate (seenWayIn), so the two agree",
      },
      iceCost: {
        'iceValues.ts#iceWorthOf': "the Runner's guess for unrezzed ice in its own view",
        'iceValues.ts#stopOrCost': `${CORP}, and the Runner's view of a rezzed ice: standingCost's price (iceWorthOf, iceBreaks, breakCostAt, countRezBudget) and trojanRelief's, with and without a trojan's counters`,
        'iceValues.ts#trojanRelief': "what a trojan takes off a standing price, at most the guess for unrezzed ice; the walk reads it only for counters spent and cards lost (heldRelief), never as an ice's price on the run",
        'iceValues.ts#placedIceWorth': `${CORP}: an ice in R&D, priced installed (V4's deckPlayedWorth through placedIce, Corp view only)`,
        'iceValues.ts#protects': CORP,
        'effectValues.ts#priceIce': "Vantage Point's sum, behind the re-entry guard (the same debt row)",
        'iceCosts.ts#runBypasses': "bypassesAhead's, read by iceCreditsAhead (accessCredits' purse, R-157)",
        'iceCosts.ts#weakestIce': "the Corp's install prompt that trashes ice first (Mercia B4LL4RD, Ansel 1.0): not a run decision",
      },
      iceCreditNeed: {
        'iceCosts.ts#creditNeeds': "a list's needs with the Runner's ice trashers taken once each: the walk's waste term (walkWorth.ts outsidePrice, D4's second named approximation: the rezzed ice outward of an unknown unrezzed one)",
        'accessPrices.ts#accessCredits': "the purse when serverValue gets none (R-157)",
        'iceCosts.ts#iceCreditsAhead': "creditsAhead's, for accessCredits' purse (R-157; its refusal-fallback reader went with R-C1 CP2 O's B1)",
        'simpleCorp.ts#runIceNeed': "the clean-sheet Corp's run rez (runRez): the Runner's need for the approached ice in the run under way; lock, fit and lock money read the hold walk (iceFit.ts)",
        'iceFit.ts#iceNeedNow': "the window count's bar metric (12-16 definition) and the clean-sheet Corp's ice ranking (the dearest tax); never a lock or fit decision",
      },
    };
    for (const [name, allowed] of Object.entries(D2)) expect(readersOf(name), name).toEqual(Object.keys(allowed).sort());
  });

  // About 18 scripts snapshot, restore and cast the agent's own fields by name
  it("keeps the Runner agent's own fields, under today's names, in today's order", async () => {
    const { HeuristicRunnerAI } = await import('../src/ai/runnerAI');
    // iceGuesses: whether a server's ice guesses last counted (iceGuess.ts GuessMemory); walkLine: the walk's last line (runner/inRun.ts LineHolder); b1: a ranking's run-row B1 values (runnerAI.ts onBoard)
    expect(Object.keys(new HeuristicRunnerAI())).toEqual(['side', 'freeActions', 'memory', 'planner', 'planMemory', 'iceGuesses', 'walkLine', 'b1']);
  });

  // The files of src/ai that choose an in-run action. May only shrink
  it('chooses an in-run action (jack out, break, a bioroid click, a boost, continue) only in these files', () => {
    const ALLOWED: Record<string, string> = {
      'runner/run.ts': "the walk's refusal fallback (runAction: the run goes on, else the first legal action; R-C1 CP2 O deleted its encounter code)",
      'runner/walkTranslate.ts': "the walk's line to the next engine action (R-C1 W1 commit 3), read by W2's decision inside a run (runner/inRun.ts) and the engine judge",
    };
    const chosen = /'(JACK_OUT|BREAK_SUBROUTINE|BIOROID_BREAK|BOOST_BREAKER|CONTINUE_RUN)'/;
    const found = aiFiles().map(f => f.replace(/\\/g, '/')).filter(f => chosen.test(aiText(f)));
    expect(found.filter(f => !(f in ALLOWED))).toEqual([]);
    expect(Object.keys(ALLOWED).filter(f => !found.includes(f)), 'a file left the list: take it out of ALLOWED').toEqual([]);
  });

  // The context holds what the order reads, and the fields listed unread
  it("keeps RunnerContext's keys to this list, each read by runner/core.ts or listed with its reason", () => {
    const core = aiText('runner/core.ts');
    const body = core.slice(core.indexOf('export interface RunnerContext {'), core.indexOf('\n}\n', core.indexOf('export interface RunnerContext {')));
    const keys = [...body.matchAll(/^ {2}(\w+)\??[(:]/gm)].map(m => m[1]);
    // walkLine: the walk readers' one (runner/inRun.ts: the last line asked in a run)
    expect(keys).toEqual(['view', 'memory', 'walkLine', 'remember', 'prompt', 'counted', 'rank', 'lookahead', 'offTurnRank', 'clearInstead', 'moneyInstead', 'moneyNext', 'note']);
    const UNREAD: Record<string, string> = {};
    const read = (k: string) => new RegExp(`\\bctx\\.${k}\\b`).test(core);
    expect(keys.filter(k => !read(k) && !(k in UNREAD)), 'a context field with no reader: read it in runner/core.ts or delete it').toEqual([]);
    expect(Object.keys(UNREAD).filter(k => read(k)), 'a listed field is read now: take it off UNREAD').toEqual([]);
  });

  // The ranking's flat numbers are named in RUNNER_TERMS, one key per site
  it('reads each RUNNER_TERMS key at exactly one site in src, and keeps the table to these keys', async () => {
    const { RUNNER_TERMS } = await import('../src/ai/runner/terms');
    const KEYS = [
      // tagRemovalResource and tagRemovalNoResource: the L-48 debt plan.runnerDebts.tag
      'tagRemovalResource', 'tagRemovalNoResource',
    ];
    expect(Object.keys(RUNNER_TERMS)).toEqual(KEYS);
    expect(Object.isFrozen(RUNNER_TERMS)).toBe(true);
    const sites = aiFiles().flatMap(f => [...aiText(f).matchAll(/\bRUNNER_TERMS\.(\w+)/g)].map(m => m[1]));
    for (const k of KEYS) expect(sites.filter(x => x === k).length, `RUNNER_TERMS.${k}: one key per site`).toBe(1);
    expect(sites.filter(x => !KEYS.includes(x))).toEqual([]);
  });

  // No numeric literal but 0 and 1 in the ranking's functions, outside this list (may only shrink)
  it('holds no numeric literal other than 0 and 1 in scoreMain, rankMainActions and offTurnRank but the listed ones', async () => {
    const ts = (await import('typescript')).default;
    const LISTED: Record<string, string> = {
      'scoreMain: for (let i = 0; i < 3; i++) {': 'the prompt-follow depth (twice: a run event asking its own questions first, CardAI runAfterOwnPrompts; our own prompts): a loop bound, not a score',
    };
    const text = aiText('runnerAI.ts');
    const src = ts.createSourceFile('runnerAI.ts', text, ts.ScriptTarget.Latest, true);
    const lines = text.split('\n');
    const want = new Set(['scoreMain', 'rankMainActions', 'offTurnRank']);
    const found: string[] = [];
    const seen = new Set<string>();
    const visit = (n: import('typescript').Node, fn?: string) => {
      let name = fn;
      if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name && want.has(n.name.getText(src))) {
        name = n.name.getText(src);
        seen.add(name);
      }
      if (name && ts.isNumericLiteral(n) && n.text !== '0' && n.text !== '1') found.push(`${name}: ${lines[src.getLineAndCharacterOfPosition(n.getStart(src)).line].trim()}`);
      ts.forEachChild(n, c => visit(c, name));
    };
    visit(src);
    expect([...seen].sort()).toEqual([...want].sort());
    expect(found.filter(k => !(k in LISTED)), 'name the number in runner/terms.ts RUNNER_TERMS (R-C2 replaces it), or list it with a reason').toEqual([]);
    expect(Object.keys(LISTED).filter(k => !found.includes(k)), 'a listed literal is gone: take it off the list').toEqual([]);
  });

  // The walk's traversal is in src/ai/walk/ so both readings sit on it; it imports no value from src/ai outside walk/ (types only: the traversal
  // reads the board it is given, never a price), and only the readings' own modules import it, each with its reason here
  it('keeps src/ai/walk free of value imports from the rest of src/ai, and imported only by the readings (R-C1 W1)', () => {
    const graph = importGraph();
    const walk = Object.keys(graph).filter(f => f.startsWith('walk/'));
    expect(walk.length).toBeGreaterThan(0);
    expect(walk.flatMap(f => graph[f].filter(d => !d.startsWith('walk/')).map(d => `${f} -> ${d}`)), 'the traversal reads no valuation value: import types only').toEqual([]);
    const READERS: Record<string, string> = {
      'corp/hold.ts': "the Corp's reading (corpReading, Walk) and its gathering",
      'runner/runLine.ts': "the Runner's reading and its question (R-C1 W1 commit 2), read in play through runner/read.ts and runner/inRun.ts (W2)",
      'runner/walkView.ts': "the Runner-view gathering (searchIce on the open ice; R-C1 W1 commit 2)",
      'iceCosts.ts': "the one approach-toll collector (walk/tolls.ts, R-C1 W2 R-139): the Runner's run prices read the tolls the walk reads",
      'accessPrices.ts': "the run-credit card filter (walk/runCredits.ts isCentral, successCredits): the access purse counts the cards the walk counts",
      'subroutineCosts.ts': "the subroutine rows' facts the walk owns (walk/traversal.ts traceMatch, walk/hq.ts corpDraws and hqEndsRun): runs.ts's reads, moved with its peel",
      'breakPlans.ts': "the run-credit card filter (walk/runCredits.ts): the break solver's run budget counts the cards the walk counts",
      'runner/read.ts': "the run-credit card filter (walk/runCredits.ts, R-C1 CP1 fix round F3): the playout takes the line's spend off the cards the gathering counted",
      'runner/cardCredits.ts': "the run-credit card filter (walk/runCredits.ts) for the payers the walk's money part prices card by card and the playout writes (R-C1 CP2 R-146; read.ts reads it there now)",
      'workMeter.ts': "the work meter's walk counters (walkWork, untangle U1w): decisionWork reads them as differences, never a value; the caches that serve a stored answer charge them again (chargeWork)",
      'corp/rez.ts': "the stopper gather (walk/stoppers.ts serverStoppers, learned round 1 part 2 S3): stopGain's rerun gate asks whether another stopper use is left for the server this turn, facts only (its losses passed as 0)",
      'runner/walkTranslate.ts': "the break cards' split (walk/traversal.ts breakCardSplit, R-432): the real play spends Boomerang and Poison Vial in the order the walk priced",
    };
    const found = Object.keys(graph).filter(f => !f.startsWith('walk/') && graph[f].some(d => d.startsWith('walk/')));
    expect(found.filter(f => !(f in READERS)), 'a new reader of the traversal: list it with its reason (both coordinators review src/ai/walk)').toEqual([]);
  });

  // The Runner's reading, its gathering and its worth are read only through the readers below (and a port)
  it("keeps the Runner's walk reading read by nothing in src/ai but its own files (R-C1 W1)", () => {
    const graph = importGraph();
    // and the translator: read in src through runner/inRun.ts, and by the engine judge (tests/helpers/walkJudge.ts) only
    const OWN = ['runner/runLine.ts', 'runner/walkView.ts', 'runner/walkWorth.ts', 'runner/walkTranslate.ts'];
    for (const f of OWN) expect(graph[f], f).toBeDefined();
    // The readers, each the reading's only door for its callers: runnerAI.ts and
    // runner/core.ts reach them directly, prompts.ts and the card entries through runnerPorts.ts (runner/ports.ts fills it)
    const READERS: Record<string, string> = {
      'runner/read.ts': 'readers 1 and 6 (a run planned, its outcome; the cost part of the line; R-C2 Part 3 F4 deleted the shortfall)',
      'runner/inRun.ts': "readers 2 and 3 (the run under way's next step, the line's step at a prompt, the run term); R-D 2a: the access board's purse (accessPurse, for the access decision)",
    };
    const readers = Object.keys(graph).filter(f => !OWN.includes(f) && graph[f].some(d => OWN.includes(d)));
    expect(readers.filter(f => !(f in READERS)), 'a reader of the walk outside runner/read.ts and runner/inRun.ts: go through them').toEqual([]);
    expect(Object.keys(READERS).filter(f => !readers.includes(f)), 'a listed reader no longer reads it: take it off').toEqual([]);
  });

  // One Runner in every frame (tracker L-47): no pricing-frame `caller`, constructor option or runner/callers.ts
  it('has no Runner caller kind: no pricing-frame caller, no caller option, no runner/callers.ts (untangle U1c 2b)', () => {
    expect(aiFiles().map(f => f.replace(/\\/g, '/'))).not.toContain('runner/callers.ts');
    const reads = /pricing\(\)\s*\.\s*caller\b|\{[^}]*\bcaller\b[^}]*\}\s*=\s*pricing\(\)/;
    expect(aiFiles().filter(f => reads.test(aiText(f)))).toEqual([]);
    const sites = aiFiles().map(f => f.replace(/\\/g, '/')).flatMap(f => [...aiText(f).matchAll(/new HeuristicRunnerAI\(([^)]*)\)/g)].map(m => ({ f, args: m[1] })));
    expect(sites.filter(s => /\bcaller\s*:/.test(s.args)).map(s => `${s.f}: ${s.args}`)).toEqual([]);
  });

  // R-138: a subroutine's meaning is read from its facts, never its text. A regex applied to a
  // subroutine label, or one holding a subroutine sentence, lives only in subroutineCosts.ts's facts table (ICE_TYPE to subroutineFacts)
  it("reads subroutine text with a regex in src/ai only in subroutineCosts.ts's subroutineFacts table (R-C1 W2, R-138)", () => {
    const code = (t: string) => t.split('\n').map(l => l.replace(/^\s*(\/\*|\*|\/\/).*$/, '').replace(/\s\/\/\s.*$/, ''));
    // A regex literal (after an operator, a bracket or `return`), its body, and what a `.test`/`.exec` on it reads
    const literal = /(?:^|[=(,!:?&|]|return)\s*\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+)\/[dgimsuy]*(\.(?:test|exec)\(([^)]*)\))?/g;
    const sentence = /subroutine|end the run|unless the runner/i;
    const onLabel = /label\w*(\[[^\]]*\])?(\s*\?\?\s*'')?\)?(\.trim\(\))?\.(match|matchAll|replace|search|split)\(\s*\//i;
    const hit = (l: string) => onLabel.test(l) || [...l.matchAll(literal)].some(m => sentence.test(m[1]) || /label/i.test(m[3] ?? ''));
    const found = aiFiles()
      .map(f => f.replace(/\\/g, '/'))
      .flatMap(f => {
        let ls = code(aiText(f));
        if (f === 'subroutineCosts.ts') {
          const from = ls.findIndex(l => l.startsWith('const ICE_TYPE'));
          const to = ls.findIndex(l => l.startsWith('export function creditCost'));
          ls = ls.map((l, i) => (i >= from && i < to ? '' : l));
        }
        return ls.flatMap((l, i) => (hit(l) ? [`${f}:${i + 1}`] : []));
      });
    expect(found).toEqual([]);
    // The table is still there for the test to cut around
    expect(aiText('subroutineCosts.ts')).toMatch(/^const ICE_TYPE[\s\S]*^export function subroutineFacts[\s\S]*^export function creditCost/m);
  });

  it('imports corp/ from outside it only in these files', () => {
    const ALLOWED: Record<string, string> = {
      'corpPortOwners.ts': 'the one corpPorts registration (the Corp owners the valuation layer and prompts.ts read)',
      'index.ts': 'the AI entry',
      'simpleCorp.ts': 'the Corp agent: corp/legal.ts keptActions and corp/rez.ts stopReadings',
      'iceFit.ts': "runnerTurnHold (remoteLocked / iceFitsRig) reads the hold owner (corp/hold.ts serverHold), the Corp's money on the Runner's turn (corp/rezMoney.ts) and the stake (corp/pools.ts)",
      'rezTiming.ts': "the Corp's rez timing for every Corp agent: rezForRun reads the hold owner (corp/hold.ts serverHold) and the agenda pool (corp/pools.ts stake, reachablePoints)",
      'winNow.ts': "score-now's F196 drop rule (corp-cp-fix item 2): the hold owner's runnerTurn hold (corp/hold.ts serverHold) on a newly installed winning agenda's server",
      // runner/walkView.ts reads the Corp's gathering through walk/gathering.ts, so runner/ imports nothing of corp/
    };
    const graph = importGraph();
    const found = Object.keys(graph).filter(f => !f.startsWith('corp/') && graph[f].some(d => d.startsWith('corp/')));
    expect(found.filter(f => !(f in ALLOWED)), 'read a Corp owner through corpPorts.ts').toEqual([]);
  });

  // prompts.ts's run term reads the hold owner's run stand (its walk key with it, not a third port) and the let-in loss,
  // runLoss, and may not import corp/
  // letIn (Downfall): the trace bid in prompts.ts reads the let-in owner, corp/rez.ts letInValue
  // runWorth: the let-in with the Runner's turn over, or the board of a run just ended, for a Psi Game's bids (psiBid.ts)
  // iceServers: where the order offers an ice's install, for the price of an ice in R&D (handValues.ts placedIce)
  // centralOrder: HQ and R&D in the ice fallback's order (iceFit.ts thinnestCentrals), for prompts.ts's tie
  // between an ice install prompt's servers
  // rezCostAnswer: an ice's rez cost paid with a forfeit (rezPayment.ts), the counts' price, for prompts.ts's answer
  // rezPaid: what a rez takes from the pool and pays back (rezPayment.ts rezSetCost), for the rez budget (iceValues.ts)
  it('keeps the Corp ports to exactly these ten (corpPorts.ts)', async () => {
    const { corpPorts } = await import('../src/ai/corpPorts');
    expect(Object.keys(corpPorts).sort()).toEqual(['centralOrder', 'holdingRezIds', 'iceServers', 'keep', 'letIn', 'rezCostAnswer', 'rezPaid', 'runLoss', 'runStands', 'runWorth']);
    expect(aiFiles().filter(f => /\bregisterCorpPorts\(/.test(aiText(f)) && !f.endsWith('corpPorts.ts'))).toEqual(['corpPortOwners.ts']);
  });

  it("keeps the hold owner's readers to this list (corp/hold.ts serverHold)", () => {
    const readers = aiFiles().filter(f => f.replace(/\\/g, '/') !== 'corp/hold.ts' && /\bserverHold\b/.test(aiText(f))).map(f => f.replace(/\\/g, '/')).sort();
    // iceFit.ts runnerTurnHold (the remote lock and ice fit); winNow.ts, score-now's drop rule (a newly installed winning agenda in a server that does not hold); rezTiming.ts, the match-point rez
    expect(readers).toEqual(['corp/rez.ts', 'corp/rezMoney.ts', 'iceFit.ts', 'rezTiming.ts', 'winNow.ts']);
  });

  // The walk reads the bypass as an option with its true spends (no Runner price in the traversal), so hold.ts imports none
  // of the Runner's prices or bypass pickers
  it('keeps the Runner\'s prices and bypass pickers out of corp/hold.ts (R-C1 W0b)', () => {
    const imported = [...aiText('corp/hold.ts').matchAll(/^import [^;]*?\{([^}]*)\}/gm)].flatMap(m => m[1].split(',').map(x => x.trim().replace(/^type /, '')));
    const PRICES = ['runBypasses', 'bypassesAhead', 'iceCost', 'iceCreditNeed', 'counterWorthOf', 'runClick', 'spendCost'];
    expect(imported.filter(x => PRICES.includes(x))).toEqual([]);
    expect(imported).toContain('bypassModes');
  });

  // Audit VAL-DEAD: every export of the eight valuation files
  // has a reader in src. A reader is a use in a src file outside the export's own statement; in another file only where
  // that file imports the name (a same-named local is not a reader); a re-export or a test is not a reader. The exports
  // with no reader are listed here, each with why it stays; the list may only shrink.
  const DEAD_VALUATION_EXPORTS: Record<string, string> = {
    'valueModel:clearBuildTargets': 'test and script cache reset (scripts/cache-bisect.ts)',
    'handValues:clearHandCaches': 'test and script cache reset',
    'damageClock:clearDamageThreats': 'test and script cache reset',
    'iceValues:clearDeckShares': 'test and script cache reset',
    'cardValues:upgradeValue': "no src reader since the old Corp's deletion; its tests and registry row go with it (follow-up row)",
  };
  it('has a src reader for every valuation export but the listed ones (V-A; shrink only)', () => {
    const VALUATION = ['valueModel', 'handValues', 'effectValues', 'damageClock', 'evaluate', 'cardValues', 'cardProfiles', 'counterValues', 'iceValues'];
    const src = (readdirSync(new URL('../src/', import.meta.url), { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)).map(f => f.replace(/\\/g, '/'));
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
    const raw: Record<string, string> = Object.fromEntries(src.map(f => [f, readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')]));
    const code: Record<string, string[]> = Object.fromEntries(src.map(f => [f, strip(raw[f]).split('\n')]));
    const imports = (f: string, name: string) => [...raw[f].matchAll(/^import\s+(?!type\b)\{([^}]*)\}/gm)].some(m => new RegExp(`\\b${name}\\b`).test(m[1]));
    // VA-DEAD-GUARD-REEXPORTS: a reader must be loaded by the app. The src modules reachable from the
    // entry points (src/main.tsx and the server's imports of src), following relative imports and re-exports
    const resolveFrom = (from: string, spec: string) => {
      const base = new URL(spec, `file:///src/${from}`).pathname.replace(/^\/src\//, '');
      return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base].find(f => f in raw);
    };
    const reachable = new Set<string>();
    const visit = (f: string | undefined) => {
      if (!f || reachable.has(f)) return;
      reachable.add(f);
      for (const m of raw[f].matchAll(/^(?:import|export)\b[^'"]*?from\s+['"](\.[^'"]+)['"]|^import\s+['"](\.[^'"]+)['"]/gm)) visit(resolveFrom(f, m[1] ?? m[2]));
    };
    visit('main.tsx');
    for (const dir of ['../server/', '../worker/']) {
      let files: string[];
      try {
        files = (readdirSync(new URL(dir, import.meta.url), { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f));
      } catch {
        continue;
      }
      for (const f of files) for (const m of readFileSync(new URL(`${dir}${f}`, import.meta.url), 'utf8').matchAll(/from\s+['"](?:\.\.\/)+src\/([^'"]+)['"]/g)) visit(resolveFrom('x', `./${m[1]}`));
    }
    const dead: string[] = [];
    for (const v of VALUATION) {
      const file = `ai/${v}.ts`;
      const lines = code[file];
      lines.forEach((line, i) => {
        const m = /^export (?:function|const|let) (\w+)/.exec(line);
        if (!m) return;
        // The export's own statement: to the next line that starts a top-level statement
        let end = i + 1;
        while (end < lines.length && !/^[^\s})\]]/.test(lines[end])) end++;
        const name = m[1];
        const re = new RegExp(`\\b${name}\\b`);
        const use = (l: string) => re.test(l) && !/^\s*(import\b|export \{|export \*)/.test(l) && !/^\s*\w+,?\s*$/.test(l);
        const read = src.some(f => reachable.has(f) && (f === file ? lines.some((l, j) => (j < i || j >= end) && use(l)) : imports(f, name) && code[f].some(use)));
        if (!read) dead.push(`${v}:${name}`);
      });
      // re-exports (`export { NAME } from './x'`): read only where a loaded src file imports NAME from this file
      for (const m of raw[file].matchAll(/^export\s+\{([^}]*)\}\s+from/gm))
        for (const name of m[1].split(',').map(n => n.trim().split(/\s+as\s+/).pop()!).filter(Boolean)) {
          const fromHere = (f: string) => [...raw[f].matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/gm)].some(i => resolveFrom(f, i[2]) === file && new RegExp(`\\b${name}\\b`).test(i[1]));
          if (!src.some(f => f !== file && reachable.has(f) && fromHere(f))) dead.push(`${v}:${name}`);
        }
    }
    expect(dead.filter(k => !(k in DEAD_VALUATION_EXPORTS)), 'a valuation export with no reader in src: delete it, or list it here with why').toEqual([]);
    expect(Object.keys(DEAD_VALUATION_EXPORTS).filter(k => !dead.includes(k)), 'it has a reader now: take it off the list').toEqual([]);
  });

  // History stays out of src/ai comments (docs/ai-history.md keeps it): a comment line may not carry a GitHub Actions run
  // id (an 11-digit number) or a dated ruling ("Jeff 2026-...", "the AI Coordinator, 2026-..."). The lines left are listed
  // here by file and text; the list may only shrink, and a new line goes to docs/ai-history.md instead.
  it('keeps run ids and dated rulings out of src/ai comments', () => {
    const LEFT: string[] = [];
    const history = /\b\d{11}\b|\b(Jeff|AI Coordinator|coordinator),? 2026-/;
    const comment = (l: string) => l.match(/^\s*(?:\/\/|\/\*|\*)(.*)$/)?.[1] ?? l.match(/\s\/\/\s(.*)$/)?.[1];
    const found = aiFiles().map(f => f.replace(/\\/g, '/')).flatMap(f => aiText(f).split('\n').filter(l => history.test(comment(l) ?? '')).map(l => `${f}: ${l.trim()}`));
    expect(found.filter(x => !LEFT.includes(x)), 'history in a comment: move it to docs/ai-history.md').toEqual([]);
    expect(LEFT.filter(x => !found.includes(x)), 'a listed line is gone: take it off LEFT').toEqual([]);
  });

  // Tracker and review ids (F199, R-235, L-48, I83) and dates belong in commit messages (RULE-CHECKS-BEFORE-PUSH), not in
  // src/ai comments. A path's own date (docs/batch-logs/2026-11-05-...) is a name, not history. Comment lines that still
  // carry one, counted per file: the counts may only shrink.
  it('keeps tracker ids and dates out of src/ai comments (per-file counts, shrink only)', () => {
    const LEFT: Record<string, number> = {};
    const tracker = /\b(F\d{2,3}[a-z]?|R-\d{1,3}[a-z]?|L-\d{1,3}|I\d{2,3}|20\d\d-\d\d-\d\d|1[0-2]-[0-3]\d)\b/;
    const comment = (l: string) => l.match(/^\s*(?:\/\/|\/\*|\*)(.*)$/)?.[1] ?? l.match(/\s\/\/\s(.*)$/)?.[1];
    const counts: Record<string, number> = {};
    for (const f of aiFiles().map(f => f.replace(/\\/g, '/')))
      for (const l of aiText(f).split('\n')) {
        const c = comment(l)?.replace(/\S*\/\S*/g, '');
        if (c && tracker.test(c)) counts[f] = (counts[f] ?? 0) + 1;
      }
    expect(Object.entries(counts).filter(([f, n]) => n > (LEFT[f] ?? 0)), 'a tracker id or date in a comment: it goes in the commit message').toEqual([]);
    expect(Object.entries(LEFT).filter(([f, n]) => (counts[f] ?? 0) < n), 'fewer left now: lower its count in LEFT').toEqual([]);
  });
});
