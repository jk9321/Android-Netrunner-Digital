import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sideOff, tuning } from '../src/ai/synergy';
import { ALL_CARDS, getCardScript } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { hiddenFromRunner, openInstalled } from '../src/core/engine/helpers';
import { iceScript, iceSubtypes } from '../src/core/engine/ice';
import { subroutineFacts } from '../src/ai/runs';
import { lends } from '../src/ai/corp/hold';
import { newGame } from './helpers';
import { readersOf } from './helpers/callSites';

/**
 * Guards from the AI code audit (2026-11-05, thread "Audit AI code for overlaps and conflicts", cleanup item 1).
 * Both lists below may only shrink: a new entry means new card data or a new dead switch, which the audit is
 * there to stop.
 */

/**
 * The shared value files price kinds of things, not cards: a card's own worth goes in its entry in
 * src/ai/cards/ (the Nov 3 refactor). These are the card codes still named in them, each waiting for a home.
 */
const VALUE_FILES = ['valueModel', 'evaluate', 'effectValues', 'counterValues', 'handValues', 'iceValues'];
const CODES_IN_VALUE_FILES: Record<string, string> = {
};

/** Plan switches that are off, each with why it stays in the code. */
const OFF_SWITCHES: Record<string, string> = {
  rigEffects: 'experiment, off until a batch says so',
  'clickByPlay.corp': 'Corp side lost its batch; kept for re-testing',
  'handByCard.corp': 'used by the planner leaf; off in the rule ranking, kept for re-testing',
  'handByCard.runner': 'used by the planner leaf; off in the rule ranking, kept for re-testing',
  rdTurnsLeft: 'missed its paired batch (2026-11-07: decked 186 vs 173); the honest clock, kept for when urgency is priced by points',
  // Tuning pass 1 (2026-11-08, review-1 R4): measured reasons, paired vs base run 42403086049
  oneAgendaGuess: 'Runner-view consistency (runs.ts remoteAgendaOdds in corpBoardValue); -0.6 ± 0.7 alone (run 42403914400); carried broke +1.3 ± 1.0 alone and the set\'s +4.0 ± 2.0 (run 42463624862); +7% time; on when a human hole needs it',
  // Tuning pass round 2 (spec-round2.md): oracles measure headroom; they can never ship on
  'oracle.grip': 'measurement oracle, never a default',
  'oracle.safestRemote': 'measurement oracle, never a default',
  'oracle.rd': 'measurement oracle, never a default',
  'oracle.think': 'measurement oracle (decision-quality ceiling), never a default',
  'oracle.gripThreat': 'measurement oracle (Phase 2 K0: grip in the threat and search deals only), never a default',
  'oracle.gripReply': 'measurement oracle (Phase 2 K0: grip in the Runner reply only), never a default',
};

/**
 * Module-level `let` in src/ai (review item 6): what a position is worth reads the pricing context (pricing.ts), not
 * flags flipped around calls. These are the ones left, each with why it is not pricing state. May only shrink.
 */
const MODULE_LETS: Record<string, string> = {
  // B1b: the pricing context is immutable frames and this one pointer (the version, key, base plan and root ids went;
  // the three F3 by-position maps are const again behind a generation key, valueModel clearStateEntries, L-26)
  'pricing:current': 'the current pricing frame: withPricing points it at a new frame and back, installTop replaces it at the top level',
  'worker:agent': 'the web worker holds its one agent',
  'synergyTags:SYNERGY': 'the card tag table, filled once from src/ai/cards at load',
  'evaluate:AGENDA_CLICK': 'a measured rate a script sets (setAgendaClick), not per call',
  'valueModel:deckCard': 'the deck-average hook handValues registers once (an import cycle otherwise)',
  'valueModel:agendaOdds': "the Runner's agenda-odds port evaluate.ts registers once (runs.ts remoteAgendaOdds; an import cycle otherwise, ai-honest-runner-view)",
  'valueModel:nextStateId': "guardLoop's id counter for positions",
};

/**
 * B1b bar 3: every top-level declaration of pricing.ts, `const` included, so module state can't come back unseen. The
 * only state is `current` (the pointer); `frameChecks` is a test-only switch, `keysOf` a cache of each immutable frame's
 * keys (a frame never changes, so its keys never go stale). A new declaration goes here with its reason.
 */
const PRICING_DECLARATIONS: Record<string, string> = {
  'type Plan': 'a type',
  'interface Anchor': 'a type',
  'interface Pricing': 'a type',
  'const frameChecks': "test-only switch (tests/setup.ts): frames frozen and their Sets sealed; off in play",
  'function valueSet': 'makes a known or rezzingToUse set (sealed under frameChecks)',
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
  'interface FrameKeys': 'a type',
  'const keysOf': "a cache of each frame's keys, keyed by the frame object (frames are immutable)",
  'function frameKeys': 'the key method',
  'function buildKeys': "the key method's builder",
};

/**
 * Code audit 2026-11-26 (AI-LATER-MONEY-HANDMADE-MEMO's guard): the module-level WeakMaps keyed by GameState outside
 * valueModel, each named with how a board edited in place after it was asked is caught. `stateEntries`: the F3 maps,
 * filled through valueModel stateEntries, whose tripwire freezes an asked board in the tests (askedFreeze). `freezeAsked`:
 * a map whose set calls freezeAsked, the same tripwire. The others predate F3 and are not tripwired; a new one goes on
 * this list, through stateEntries or memo, or with its reason.
 */
const STATE_CACHES: Record<string, 'stateEntries' | string> = {
  'effectValues:threats': 'stateEntries',
  'handValues:deckAverage': 'stateEntries',
  'handValues:clickCache': 'stateEntries',
  'hiddenPool:pools': 'stateEntries',
  'turnPlanner:runnerViews': 'freezeAsked on the board and the view: the guessed view per decision board (R-115)',
  'turnPlanner:corpViews': 'freezeAsked on the board and the view: the guessed view per decision board (R-115)',
  'synergy:ownCache': "not tripwired: a side's own card profile per board (outside F3)",
  'prompts:runAfters': 'not tripwired: the one-step boards the run term simulated, per answer (outside F3)',
  'prompts:rootRdIds': "not tripwired: the R&D cards the Corp knows the place of, per board (F117 D1 (ii); read from the board's rdKnownToCorp only)",
  'prompts:facesShown': "not tripwired: the cards a prompt board's active prompt shows by face (F117 D1 (i); core/view.ts's face rule, read once per prompt state)",
  'cards/systemGateway:rootRd': "not tripwired: the decision root's R&D, carried to its look-aheads (not a value)",
  'runner/prompt:shownByState': "freezeAsked: the cards the engine's view shows the Runner in its prompt, per board (B3; tripwired since B4a, brief rev 1d)",
  'boards:built': "freezeAsked on the boards it serves: lever G's board after (board, action), the engine's output only (speed pass, addendum-g.md; frozen and seed in the key)",
};

/**
 * Exported mutable module objects that are on-hit audits (a script switches one on and reads its counts; off in play):
 * the module-let guard above sees `let` only (audit SB-AUDIT-FLAG). May only shrink.
 */
const AUDIT_FLAGS = ['corp/rezMoney:rezMoneyAudit', 'effectValues:threatsAudit', 'handValues:clickAudit', 'handValues:drawAudit'];

/**
 * R-A A-move (spec r-a.md Files, red team A4): every comparison with a card in runs.ts, runnerAI.ts and (R-B B2, red team
 * 2026-11-25 finding 4) every file under runner/, that is a
 * `cardCode ===`/`!==`, a use of a card-code constant (defined there or imported from runs.ts), a card code literal, or a
 * `.title` compared, keyed by its line's text, with the reason it stays (R-B's work). May only shrink: a card fact goes to
 * its entry (src/ai/cards, RunFacts), not into a new comparison.
 */
// R-C1 W0b commit 0 (R-10d): the three Manegarm comparisons (approachCost, runShortfall's 5 a copy, approachClickReserve)
// are gone: the toll is the card's entry's holdFacts.approach, read through runs.ts approachTolls. The row "one approach
// toll owner" is now the field; the three formulas (greedy a copy, 5 a copy under 2 clicks, all or nothing) stay as they
// were and go with the Runner's run readers in W2 (tracker R-10d)
const CARD_COMPARISONS: Record<string, string> = {
  'runs.ts: return state.runner.rig.programs.filter(c => c.cardCode === code && c.hostedOnId === ice.instanceId);':
    'hostedTrojans: generic, the code its caller passes (counterValues.ts hostShare since B3b: the first copy of an idle trojan on a host)',
  "runnerAI.ts: if (cardCode === WINDOW_OF_OPPORTUNITY && plan().bypass && prompt?.side === 'runner' && !state.activeRun) {":
    'Window of Opportunity (class P): its install simulated, then its run priced on the result; R-B: one door for a card that installs and runs',
  "runnerAI.ts: const options = { ...runEventOptions(WINDOW_OF_OPPORTUNITY, ready), memory: this.memory, wary: this.synergy && tuning.wary };":
    'Window of Opportunity (class P): the same procedure reads its run entry by its code; R-B',
  'runnerAI.ts: const full = state.runner.rig.programs.find(p => p.cardCode === READ_WRITE_SHARE && (p.hostedCards?.length ?? 0) >= 4);':
    "Read-Write Share (class P): the full-share rule, R-B decision 1's counted-question slot",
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
    // The setup functions that hand out the sink are for scripts and tests, never imported by the AI itself
    const setup = files.filter(f => /import \{[^}]*\b(installDiagnostics|withDiagnostics|newDiagnostics)\b[^}]*\} from '\.\/diagnostics'/.test(text(f)));
    expect(setup).toEqual([]);
    const exported = [...text('diagnostics.ts').matchAll(/^export (?:const|function|interface|type) (\w+)/gm)].map(m => m[1]).sort();
    expect(exported).toEqual(['Diagnostics', 'inReply', 'installDiagnostics', 'newDiagnostics', 'note', 'tally', 'unsunk', 'withDiagnostics']);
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

  it('compares with a card in runs.ts, runnerAI.ts and runner/ only where the list says why (R-A A-move; R-B B2)', () => {
    // runner/ stays inside this guard (R-B B2, red team finding 4): the branches after B2 (O3, B5) edit runner/run.ts
    const runner = (readdirSync(new URL('../src/ai/runner/', import.meta.url)) as string[]).filter(f => f.endsWith('.ts')).map(f => `runner/${f}`);
    expect(runner).toContain('runner/run.ts');
    const files = ['runs.ts', 'runnerAI.ts', ...runner];
    const source = (f: string) => readFileSync(new URL(`../src/ai/${f}`, import.meta.url), 'utf8');
    // Card-code constants: defined in either file (`const NAME = '3dddd'`), whether used there or imported from runs.ts
    const constants = files.flatMap(f => [...source(f).matchAll(/const ([A-Z_]+) = '3\d{4}'/g)].map(m => m[1]));
    expect(constants.length).toBeGreaterThan(0);
    const usesConstant = new RegExp(`\\b(${constants.join('|')})\\b`);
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

  // Audit 2026-12-01 TEST-SCRIPT-DECIDE-COPIES-STALE (F146 brief rev 1, commit 3): scripts are not typechecked
  // (tsconfig.json includes src, tests, worker, server), so a script that reads a plan switch moved or deleted from
  // tuning.plan (tagFirst, now plan.corpDebts.tagFirst; pettyCashFirst, deleted at Stage C7) reads undefined with no
  // error and measures a Corp beta no longer plays. Code only: a tree patch's text (a string or template) names an older
  // src's switches on purpose. One level down too, for a switch that is an object (plan().corpDebts.<name>).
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
    expect(reads('x.ts', 'plan().tagFirst; plan().corpDebts.tagFrist; plan().corpDebts.tagFirst; const t = `plan().pettyCashFirst`;')).toEqual(['x.ts:1 plan().tagFirst', 'x.ts:1 plan().corpDebts.tagFrist']);
    const dir = new URL('../scripts/', import.meta.url);
    // Live scripts only (scripts/archive/ is kept as it was, not maintained), and only a file that says `plan()` is parsed (F185)
    const files = (readdirSync(dir, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => /\.(ts|mts|js|mjs|cjs)$/.test(f) && !f.startsWith('archive/'));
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

  // R-C1 M1 (brief runner-rework/briefs/rc1-m1-hidden-predicate.md, tracker R-120 AI-HIDDEN-INSTALLED-PREDICATE-COPIES):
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

  // Step 4 Stage B guards (brief-stage-b.md, spec-step4-corp-core.md P10)
  const aiFiles = () => (readdirSync(new URL('../src/ai/', import.meta.url), { recursive: true }) as string[]).filter(f => f.endsWith('.ts'));
  const aiText = (f: string) => readFileSync(new URL(`../src/ai/${f}`, import.meta.url), 'utf8');
  const lines = (f: string) => aiText(f).split('\n').length - 1;

  it('reads the run position in src/ai only through iceAtPosition or at a listed read that is right while the position is empty (audit 2026-11-18, AI-RUN-POSITION-EMPTY)', () => {
    // While run.positionEmpty is set (the Runner's ice left: rules 6.2.4, 8.5.10), server.ice[icePosition] is the ice just
    // outward of the empty position, already passed (6.2.6b; src/core/engine/helpers.ts iceLeavingPosition). A new read
    // goes through iceAtPosition, or comes here with why it is right then. The reasons are the audit's table (question 4)
    const REZ_WINDOW = 'a rez window only, and the engine allows no rez at an empty position (src/core/engine/actions/corp.ts, iceAtPosition)';
    const INWARD = 'slice(0, icePosition) is exactly the ice inward of the Runner, empty position or not';
    const READS: [file: string, line: string, why: string][] = [
      ['corp/rez.ts', 'if (!run || run.icePosition === null) return null;', `countedRez: ${REZ_WINDOW}`],
      ['corp/rez.ts', 'if (!run || !server || run.icePosition === null) return null;', `matchPointRez: ${REZ_WINDOW}`],
      ['corp/hold.ts', 'const pos = opts.from ?? run?.icePosition ?? (tolls.length ? -1 : null);', `runQuestion's default: every caller without \`from\` is ${REZ_WINDOW}; with no position and an approach toll ahead, past the last ice (R-C1 W0b commit 2)`],
      ['corp/hold.ts', 'sv.ice[run.icePosition ?? -1]?.instanceId && isLegalAction', `runQuestion's paidAnotherWay: ${REZ_WINDOW}, and the rez's legality is asked`],
      ['corp/hold.ts', 'from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;', 'runStands, the Movement Phase or an empty position: icePosition - 1 is the next ice inward either way'],
      ['corp/hold.ts', 'from = run.icePosition ?? -1;', "runStands' encounter: an empty position takes the Movement branch before it"],
      ['corp/hold.ts', 'from = run.icePosition ?? sv.ice.length - 1;', "runStands' approach: an empty position takes the Movement branch before it"],
      ['runner/walkView.ts', 'const from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;', "the Runner's question, runStands' Movement branch (R-C1 W1): icePosition - 1 is the next ice inward either way"],
      ['runner/walkView.ts', 'const from = run.icePosition ?? -1;', "the Runner's question, runStands' encounter: an empty position takes the Movement branch before it"],
      ['runner/walkView.ts', 'const from = run.icePosition ?? sv.ice.length - 1;', "the Runner's question, runStands' approach: an empty position takes the Movement branch before it"],
      ['runner/walkTranslate.ts', 'const inward = new Set((sv?.ice ?? []).slice(0, run.icePosition ?? 0).map(c => c.instanceId));', `the translator's jack-out in the Movement Phase (R-C1 W1 commit 3): ${INWARD}`],
      ['runs.ts', 'if (!run || !server || run.icePosition === null) return 0;', 'creditsAhead and iceCreditsAhead: null checks'],
      ['runs.ts', 'bioroidClicks(state, server.ice.slice(0, run.icePosition))', `creditsAhead: ${INWARD}`],
      ['runs.ts', 'const inner = server.ice.slice(0, run.icePosition);', `iceCreditsAhead: ${INWARD}`],
      ['runs.ts', 'if (!plan().bypass || !run || run.icePosition === null) return new Set();', 'bypassesAhead: a null check'],
      ['runs.ts', 'const current = state.corp.servers[run.server]?.ice[run.icePosition];', "bypassesAhead: the outward ice counts as one more encounter, the same \"to be safe\" count it makes for the ice just passed"],
      ['runs.ts', 'const pos = run.icePosition;', "runRestWorth: `i < pos` is the ice inward; `i === pos` only with the position not empty"],
      ['playout.ts', 'server.ice[run.icePosition] ? [server.ice[run.icePosition]] : []', 'rezCandidates: the legality filter after it drops the outward ice (no rez at an empty position)'],
      ['rezModel.ts', 'if (!run || run.icePosition === null) return undefined;', `modelRezParts: ${REZ_WINDOW}`],
      ['rezModel.ts', 'const pass = restOfRun(state, run.icePosition - 1, synergy);', `modelRezParts: ${REZ_WINDOW}`],
      ['rezModel.ts', 'if (runBypassed(after, rezzed)) return { pass, rez: restOfRun(after, run.icePosition - 1, synergy), stops: false };', `modelRezParts: ${REZ_WINDOW}`],
      ['rezModel.ts', 'throughIce(after, rezzed, run.icePosition, synergy)', `modelRezParts: ${REZ_WINDOW}`],
      ['rezModel.ts', 'if (!run || run.icePosition === null) return false;', `runBypassed: ${REZ_WINDOW}`],
      ['rezModel.ts', 'ice.slice(0, run.icePosition + 1), true).has(ice.instanceId);', `runBypassed: ${REZ_WINDOW}`],
      ['rezModel.ts', "activeRun: { ...b.activeRun!, phase: 'approach_server', icePosition: null, serverApproached: false, encounter: null },", 'rezEndBoard (corp-cp-fix F195): a write, the end board at the approach to the server (no ice position there, 6.9.4g)'],
      ['rezModel.ts', "if (!run || run.icePosition === null || run.phase !== 'approach_ice') return undefined;", `rezReading (untangle U7b): ${REZ_WINDOW}`],
      ['rezModel.ts', 'if (!sv || sv.ice[run.icePosition]?.instanceId !== ice.instanceId) return undefined;', `rezReading: ${REZ_WINDOW}, and the approached ice is the one asked`],
      ['rezModel.ts', 'const inward = sv.ice.slice(0, run.icePosition);', `rezReading's scope (no unrezzed ice further in): ${INWARD}`],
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

  it('returns an install destination for an ordinary Corp install only in corp/placement.ts', () => {
    // An install action built with a server: the placement owner, the counted lines' steps (in it too). The ranking's own
    // ice-trash variants (corpAI.ts iceTrashInstalls) went with it in Stage C7
    const ALLOWED: Record<string, string> = {
      'runnerAI.ts': 'Runner installs have no server',
    };
    // A destination written any way: a property (`targetServerId: x`), a shorthand (`{ ...pick, targetServerId }`) or an
    // assignment (`a.targetServerId = x`); a type's optional field (`targetServerId?:`) is not a write (audit SB-PLACEMENT-GUARD-WEAK)
    const writes = /\b(targetServerId|asNewRemote)\s*:(?!\s*(string|boolean)\b)|[{,]\s*(targetServerId|asNewRemote)\s*[,}]|\.(targetServerId|asNewRemote)\s*=(?!=)/;
    const found = aiFiles().filter(f => f.replace(/\\/g, '/') !== 'corp/placement.ts' && writes.test(aiText(f)));
    expect(found.filter(f => !(f in ALLOWED))).toEqual([]);
  });

  // Stage B review R8: the value-import graph of src/ai (type-only imports left out: they vanish at run time)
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

  // 16 to 17 (R-14h fix commit 3, ruled in rulings 16 (f)): handValues.ts imports nextTurnMoney.ts (the Runner's next-turn
  // money, read for a card drawn 'later'), and nextTurnMoney.ts imports cards/ (turnIncomeOf, clickMoneyOf), which is in
  // the valuation cycle, so nextTurnMoney.ts joins it: cardPlans, cardProfiles, cardValues, cards/{elevation, index,
  // liberation, systemGateway, vantagePoint}, counterValues, effectValues, evaluate, handValues, iceValues, nextTurnMoney,
  // prompts, runs, threatModel. A copy of the money in handValues would keep 16 and break one owner per quantity.
  // 17 to 18 (ai-punisher-field, F119-S addendum-structure.md item 2): freeRez.ts's pendingFreeRezzes reads the free-rez tag
  // use from the card entries (cards/, in the cycle), in place of Unleash's code, so freeRez.ts joins it. A code list in
  // freeRez.ts would keep 17 and leave a new set's free-rez card out.
  it('keeps corp/ and runner/ out of every import cycle, and the largest cycle in src/ai at or under 18 modules (29 before R8, ai-runner-rd-2c)', () => {
    const found = cycles(importGraph());
    expect(found.filter(c => c.some(f => f.startsWith('corp/'))), 'corp/ reads the valuation layer; the layer reads corp/ only through corpPorts.ts').toEqual([]);
    // R-B B1 (and the Corp side's conditions for parking the cycle below, tracker R-28): runner/ holds the order only
    expect(found.filter(c => c.some(f => f.startsWith('runner/'))), 'runner/ reads the agent only through its context (runner/core.ts RunnerContext)').toEqual([]);
    expect(Math.max(...found.map(c => c.length))).toBeLessThanOrEqual(18);
  });

  // R-B B1, tracker R-28 (parked by both coordinators 2026-11-24): the cycle that holds the Runner agent is these four and
  // does not grow; ending it needs a registrar every entry loads (red team 2026-11-24 finding 5)
  it('keeps the cycle holding runnerAI.ts to exactly {corpAI, runnerAI, runnerReply, turnPlanner}', () => {
    const found = cycles(importGraph()).filter(c => c.includes('runnerAI.ts'));
    expect(found.map(c => [...c].sort())).toEqual([['corpAI.ts', 'runnerAI.ts', 'runnerReply.ts', 'turnPlanner.ts']]);
  });

  // R-B B1 (brief b1-core.md point 7): who reaches the Runner agent from outside runnerAI.ts. May only shrink.
  it('constructs HeuristicRunnerAI or calls a rankMainActions outside runnerAI.ts only in these files', () => {
    const ALLOWED: Record<string, string> = {
      'index.ts': 'createAgent: the Normal Runner',
      'search.ts': "the Hard Runner's base and the search playouts' Runners (heuristicFor); the Hard Corp's and Runner's rankMainActions",
      'runnerReply.ts': "the reply's Runner and the oracle playout's Runner",
      'corpAI.ts': "the Corp agent's own rankMainActions (not the Runner's)",
    };
    const found = aiFiles().map(f => f.replace(/\\/g, '/')).filter(f => f !== 'runnerAI.ts' && /\brankMainActions\(|new HeuristicRunnerAI\b/.test(aiText(f)));
    expect(found.filter(f => !(f in ALLOWED))).toEqual([]);
    expect(Object.keys(ALLOWED).filter(f => !found.includes(f)), 'a file left the list: take it out of ALLOWED').toEqual([]);
  });

  // R-C1 W2 commit 3, the fence (brief rc1-w2-readers-move.md C3, C4, C8: tracker R-140), made smaller by untangle U1c
  // commit 2 (brief u1c-reply-reads-walk.md rev 1 items 1 and 2): the fenced path (the reply row's branch) is deleted, and
  // what is left of today's run price is kept for these live readers, each with its reader by file and function and its
  // row. A new reader fails, and so does a reader that left (take it off).
  it("keeps today's run price only for these live readers (untangle U1c; was the fenced path, R-140)", () => {
    const REFUSAL = "the walk's refusal or fact gap (runner/core.ts decide: walkRunAction, then runAction): both Runners' fallback, tracker F142";
    const HELPER = (owner: string) => `${owner}'s helper`;
    const KEPT: Record<string, Record<string, string>> = {
      runAction: { 'runner/core.ts#decide': REFUSAL },
      // R-C1 CP2 O (B1): runAction's encounter code (encounterAction, approachClickReserve, the jack-out) is deleted: 0 fires
      creditsAhead: { 'runs.ts#accessCredits': HELPER('accessCredits') },
      iceCreditsAhead: { 'runs.ts#creditsAhead': HELPER('creditsAhead') },
      // R-157: the access's purse when serverValue gets none. R-C2 Part 0 (331 self-play games) reached it from two callers:
      // trashNetNoPurse < trashNet < serverWorth (3,109 times) and stealTax < serverWorth < serverValue (7 times). Tāo's
      // server weights and Vantage Point's pick were not reached in those pools (not shown dead: their decks did not get there)
      accessCredits: {
        'runs.ts#stealSet': "the steal set's purse when none is passed (R-D cp fix B: serverValue with none, the Corp's certainWin), as stealTax's",
        'runs.ts#stealTax': "the access's purse when serverValue gets none (R-157; the walk passes its end board's purse, Rev 1 S2)",
        'runs.ts#trashNetNoPurse': 'the same, for a trash (R-157; V3: trashNet with no purse; the walk reads purseTrash)',
      },
      // R-10d's toll formula, for the two readers above
      approachCost: { 'runs.ts#accessCredits': HELPER('accessCredits'), 'runs.ts#creditsAhead': HELPER('creditsAhead') },
      // R-149: the rest of a run once the breach has begun (R-C2 Part 1a: the 0.8 past the run term's bound is gone; the
      // walk's own `past` value there, counted as inRunStats.deep; prompts.ts's sibling 0.8 stays, its own tracker line)
      runRestWorth: {
        'prompts.ts#scoreOutcome': 'the breach begun (no ice ahead; R-149)',
        'runner/inRun.ts#rest': "the breach begun, or past the last ice (no ice ahead), or past the run term's bound (DEPTH, MAX_ANSWERS: counted, inRunStats.deep; R-149)",
      },
      runPrices: { 'runs.ts#runRestWorth': HELPER('runRestWorth') },
      // U7: the Corp's rez model reads the Runner's bypasses through bypassesAhead
      runBypasses: { 'runs.ts#bypassesAhead': "the run under way's bypasses: rezModel.ts runBypassed (the Corp's, U7) and iceCreditsAhead (accessCredits' purse)" },
      // V8: the borrow row's price through icePrice to the walk's outside price
      borrowedSubroutines: { 'runs.ts#SUB_ROWS': "the borrow row's price and block with a host (subroutineCost, subroutineBlocks): icePrice's (V8)" },
    };
    for (const [name, allowed] of Object.entries(KEPT)) expect(readersOf(name), name).toEqual(Object.keys(allowed).sort());
    // Deleted by untangle U1c commit 2 (the fenced path and the caller table) and commit 2b (the caller kind, rev 1 item 6:
    // commit 3 parked, tracker L-47): no reader left (a comment may name one as history; readersOf reads code only)
    for (const name of ['encounterAction', 'approachClickReserve', 'runScore', 'runShortfall', 'runCreditSpend', 'fencedRunCredits', 'bypassSkips', 'windowDerez', 'walkReads', 'walkAnswers', 'callerRows', 'callerFor', 'CallerKind', 'asCaller']) expect(readersOf(name), name).toEqual([]);
    const all = aiFiles().map(f => aiText(f)).join('\n');
    for (const decl of ['function runScore(', 'function runShortfall(', 'function runCreditSpend(', 'fencedRunCredits =', 'function bypassSkips(', 'function windowDerez(', 'function walkReads(', 'walkAnswers =', 'callerRows:', 'runPriceAnswer', 'function callerFor(', 'type CallerKind', 'readonly caller:', 'caller: ']) expect(all.includes(decl), decl).toBe(false);
    // The Manegarm toll's old block (prompts.ts) went with the fenced path: the walk pays the toll
    expect(aiText('prompts.ts')).not.toMatch(/toll\?\.toll /);
  });

  // R-C1 W2 commit 3, D2's list (plan 4.4; brief commit 3; Rev 1 S4b): after W2 no run decision outside the fenced path
  // reads the per-ice price. Its readers, by file and function: the Corp's valuations and rezzes, iceValues.ts's Runner
  // view (iceWorthOf), runSuccess's passOdds and Vantage Point's sum (debt row, the Corp side's 11.2 answer 4), the
  // walk's outside price (D4's two named approximations, V8 in CP2), and the fenced path. A new reader fails.
  it('reads icePrice, iceCost and iceCreditNeed only at these readers (D2, R-C1 W2)', () => {
    // Untangle U1c commit 2: the fenced path (R-140) is deleted; its rows here left with it or name the live reader kept
    const CORP = "the Corp's valuation or rez (D2: leave)";
    const D2: Record<string, Record<string, string>> = {
      icePrice: {
        'runs.ts#iceCost': 'its total',
        'runs.ts#accessCredits': "the purse when serverValue gets none (R-157)",
        'runs.ts#runPrices': "runRestWorth's (R-149)",
        'runner/walkWorth.ts#outsidePrice': "D4: the unknown ice's outside price, today's policy (V8, CP2: unknown ice only; a known one is walked)",
      },
      iceCost: {
        'corp/cardRules.ts#iceAdvanceValue': CORP,
        'corp/rez.ts#decideRez': CORP,
        'iceValues.ts#countRezBudget': CORP,
        'iceValues.ts#iceWorthOf': `${CORP}; its Runner view (iceValues.ts:65) listed`,
        'iceValues.ts#protects': CORP,
        'iceValues.ts#protectsIn': CORP,
        'rezModel.ts#throughIce': "the Corp's rez model",
        'effectValues.ts#passOdds': "runSuccess's pass odds (the debt row, the Corp side's 11.2 answer 4)",
        'effectValues.ts#priceIce': "Vantage Point's sum, behind the re-entry guard (the same debt row)",
        'runs.ts#runBypasses': "bypassesAhead's, read by rezModel.ts runBypassed (the Corp's, U7) and by iceCreditsAhead (accessCredits' purse, R-157)",
        'runs.ts#weakestIce': "the Corp's install prompt that trashes ice first (Mercia B4LL4RD, Ansel 1.0): not a run decision",
      },
      iceCreditNeed: {
        'corp/rez.ts#countedRez': CORP,
        'corp/rez.ts#decideRez': CORP,
        'rezModel.ts#atRezzed': "the Corp's rez model",
        'rezModel.ts#modelRezParts': "the Corp's rez model",
        'rezModel.ts#throughIce': "the Corp's rez model",
        'effectValues.ts#canTank': "runSuccess's pass odds (the debt row)",
        'effectValues.ts#passOdds': "runSuccess's pass odds (the debt row)",
        'runner/walkWorth.ts#outsidePrice': "Rev 1 S4b: the waste term, D4's second named approximation (V8, CP2: the rezzed ice outward of an unknown unrezzed one; a known one is walked, never a waste trigger)",
        'runs.ts#accessCredits': "the purse when serverValue gets none (R-157)",
        'runs.ts#iceCreditsAhead': "creditsAhead's, for accessCredits' purse (R-157; its refusal-fallback reader went with R-C1 CP2 O's B1)",
      },
    };
    for (const [name, allowed] of Object.entries(D2)) expect(readersOf(name), name).toEqual(Object.keys(allowed).sort());
  });

  // R-B B1 (brief b1-core.md point 7): 'calls runScore only in these files' went with runScore (untangle U1c commit 2; the
  // fence test above checks it has no reader)

  // Red team 2026-11-24 finding 11 (a): about 18 scripts snapshot, restore and cast the agent's own fields by name
  it("keeps the Runner agent's own fields, under today's names, in today's order", async () => {
    const { HeuristicRunnerAI } = await import('../src/ai/runnerAI');
    // R-C1 W2 commit 0 adds two at the end (the caller kind and the rankings made, runner/callers.ts), so no index moves
    // R-C1 W2 commit 2 adds the walk's last line at the end (runner/inRun.ts LineHolder). Untangle U1c commit 2 takes out
    // `rankings` (the reply's ranking index, read only by the deleted caller table) and commit 2b `caller` (the kind, rev 1
    // item 6): walkLine moves up two (named, M5). R-C2 Part 2a adds `b1` at the end (a ranking's run-row B1 values, runnerAI.ts onBoard).
    // R-C2 Part 3 F4 takes out `savingFor` (saving up for a run, deleted): synergy moves up one. F5 takes out `debug` (its one
    // reader, the nudge's log, is deleted): planner moves up one. F6 takes out `digForBreakers` (the dig check, deleted)
    expect(Object.keys(new HeuristicRunnerAI())).toEqual(['side', 'freeActions', 'memory', 'synergy', 'planner', 'planMemory', 'walkLine', 'b1']);
  });

  // R-B B2 (brief b2-run.md rev 1, Guards): the files of src/ai that choose an in-run action. May only shrink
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

  // R-B B2 (part 3, red team 2026-11-25 finding 3): the context holds what the order reads, and the two fields B3 reads next
  it("keeps RunnerContext's keys to this list, each read by runner/core.ts or listed with its reason", () => {
    const core = aiText('runner/core.ts');
    const body = core.slice(core.indexOf('export interface RunnerContext {'), core.indexOf('\n}\n', core.indexOf('export interface RunnerContext {')));
    const keys = [...body.matchAll(/^ {2}(\w+)\??[(:]/gm)].map(m => m[1]);
    // R-C1 W2 commit 2: the walk readers' two (runner/inRun.ts: the Runner's wary reading, the last line asked in a run)
    expect(keys).toEqual(['view', 'memory', 'walkLine', 'wary', 'remember', 'base', 'prompt', 'counted', 'noteCounted', 'rank', 'lookahead', 'offTurnRank', 'note', 'debug']);
    const UNREAD: Record<string, string> = {
      view: "read by B3's prompt answer; until then the handle of table (a) in tests/runnerCore.test.ts",
      // R-C2 Part 3 F5: its one reader, logNudge, went with the nudge; optional, and set only by search.ts (the Hard Runner,
      // a forbidden file in Part 3): delete it with search.ts's next change
      debug: 'set by search.ts only, unread since R-C2 Part 3 F5 deleted the nudge log',
    };
    const read = (k: string) => new RegExp(`\\bctx\\.${k}\\b`).test(core);
    expect(keys.filter(k => !read(k) && !(k in UNREAD)), 'a context field with no reader: read it in runner/core.ts or delete it').toEqual([]);
    expect(Object.keys(UNREAD).filter(k => read(k)), 'a listed field is read now: take it off UNREAD').toEqual([]);
  });

  // R-B B2 (part 2, red team 2026-11-25 finding 5): the ranking's flat numbers are named in RUNNER_TERMS, one key per site
  it('reads each RUNNER_TERMS key at exactly one site in src, and keeps the table to these keys', async () => {
    const { RUNNER_TERMS } = await import('../src/ai/runner/terms');
    const KEYS = [
      // R-C2 Part 3 F1 deleted bigHandDraw and bigHandClicks; F4 savingGain, savingSpend, savingSpendFloor, saveUpWorthFloor
      // and saveUpShortfallCap; F5 kept tagRemovalResource and tagRemovalNoResource as the L-48 debt plan.runnerDebts.tag;
      // F6 deleted digDraw and digStackFloor
      'tagRemovalResource', 'tagRemovalNoResource', 'facedownTrojanHost',
    ];
    expect(Object.keys(RUNNER_TERMS)).toEqual(KEYS);
    expect(Object.isFrozen(RUNNER_TERMS)).toBe(true);
    const sites = aiFiles().flatMap(f => [...aiText(f).matchAll(/\bRUNNER_TERMS\.(\w+)/g)].map(m => m[1]));
    for (const k of KEYS) expect(sites.filter(x => x === k).length, `RUNNER_TERMS.${k}: one key per site`).toBe(1);
    expect(sites.filter(x => !KEYS.includes(x))).toEqual([]);
  });

  // R-B B2 (part 2): no numeric literal but 0 and 1 in the ranking's functions, outside this list (may only shrink; R-C2
  // Part 3 F4 deleted the fourth, saveUpTarget; F6 the third, the dig check's three breaker types)
  it('holds no numeric literal other than 0 and 1 in scoreMain, rankMainActions and offTurnRank but the listed ones', async () => {
    const ts = (await import('typescript')).default;
    const LISTED: Record<string, string> = {
      'scoreMain: for (let i = 0; i < 3; i++) {': 'the prompt-follow depth (twice: Window of Opportunity, our own prompts): a loop bound, not a score',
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

  // R-C1 W1 commit 0 (brief rc1-w1-runner-question.md rev 1, S1, the Corp side's condition 3): the walk's traversal moved to
  // src/ai/walk/ so both readings sit on it; it imports no value from src/ai outside walk/ (types only: the traversal
  // reads the board it is given, never a price), and only the readings' own modules import it (corp/hold.ts in W1 commit
  // 0; W1 commit 2 adds the Runner's reading in runner/, with its reason here)
  it('keeps src/ai/walk free of value imports from the rest of src/ai, and imported only by the readings (R-C1 W1)', () => {
    const graph = importGraph();
    const walk = Object.keys(graph).filter(f => f.startsWith('walk/'));
    expect(walk.length).toBeGreaterThan(0);
    expect(walk.flatMap(f => graph[f].filter(d => !d.startsWith('walk/')).map(d => `${f} -> ${d}`)), 'the traversal reads no valuation value: import types only').toEqual([]);
    const READERS: Record<string, string> = {
      'corp/hold.ts': "the Corp's reading (corpReading, Walk) and its gathering",
      'runner/runLine.ts': "the Runner's reading and its question (R-C1 W1 commit 2), read in play through runner/read.ts and runner/inRun.ts (W2)",
      'runner/walkView.ts': "the Runner-view gathering (searchIce on the open ice; R-C1 W1 commit 2)",
      'runs.ts': "the one approach-toll collector (walk/tolls.ts, R-C1 W2 R-139): the Runner's run prices read the tolls the walk reads",
      'runner/read.ts': "the run-credit card filter (walk/runCredits.ts, R-C1 CP1 fix round F3): the playout takes the line's spend off the cards the gathering counted",
      'runner/cardCredits.ts': "the run-credit card filter (walk/runCredits.ts) for the payers the walk's money part prices card by card and the playout writes (R-C1 CP2 R-146; read.ts reads it there now)",
      'turnPlanner.ts': "the work meter's walk counters (walkWork, untangle U1w): decisionWork reads them as differences, never a value",
    };
    const found = Object.keys(graph).filter(f => !f.startsWith('walk/') && graph[f].some(d => d.startsWith('walk/')));
    expect(found.filter(f => !(f in READERS)), 'a new reader of the traversal: list it with its reason (both coordinators review src/ai/walk)').toEqual([]);
  });

  // R-C1 W1 commit 2 (brief rc1-w1-runner-question.md rev 1, seam readers: a new code-health test): the Runner's reading,
  // its gathering and its worth are read by nothing in play in W1; W2 adds the readers (through a port, brief S1)
  it("keeps the Runner's walk reading read by nothing in src/ai but its own files (R-C1 W1)", () => {
    const graph = importGraph();
    // and the translator (commit 3): read by the engine judge (tests/helpers/walkJudge.ts) only
    const OWN = ['runner/runLine.ts', 'runner/walkView.ts', 'runner/walkWorth.ts', 'runner/walkTranslate.ts'];
    for (const f of OWN) expect(graph[f], f).toBeDefined();
    // R-C1 W2 commit 2: the readers (brief S1), each the reading's only door for its callers: runnerAI.ts and
    // runner/core.ts reach them directly, prompts.ts and the card entries through runnerPorts.ts (runner/ports.ts fills it)
    const READERS: Record<string, string> = {
      'runner/read.ts': 'readers 1 and 6 (a run planned, its outcome; the cost part of the line; R-C2 Part 3 F4 deleted the shortfall)',
      'runner/inRun.ts': "readers 2 and 3 (the run under way's next step, the line's step at a prompt, the run term); R-D 2a: the access board's purse (accessPurse, for the access decision)",
    };
    const readers = Object.keys(graph).filter(f => !OWN.includes(f) && graph[f].some(d => OWN.includes(d)));
    expect(readers.filter(f => !(f in READERS)), 'a reader of the walk outside runner/read.ts and runner/inRun.ts: go through them').toEqual([]);
    expect(Object.keys(READERS).filter(f => !readers.includes(f)), 'a listed reader no longer reads it: take it off').toEqual([]);
  });

  // R-C1 W2 commit 0 put which Runner is deciding in the pricing frame (`caller`) and named it at every construction of
  // HeuristicRunnerAI; untangle U1c commit 2b deleted it (rev 1 item 6: one Runner in every frame, commit 3 parked as
  // tracker L-47). No frame field, constructor option or file of it comes back (runner/callers.ts is gone)
  it('has no Runner caller kind: no pricing-frame caller, no caller option, no runner/callers.ts (untangle U1c 2b)', () => {
    expect(aiFiles().map(f => f.replace(/\\/g, '/'))).not.toContain('runner/callers.ts');
    const reads = /pricing\(\)\s*\.\s*caller\b|\{[^}]*\bcaller\b[^}]*\}\s*=\s*pricing\(\)/;
    expect(aiFiles().filter(f => reads.test(aiText(f)))).toEqual([]);
    const sites = aiFiles().map(f => f.replace(/\\/g, '/')).flatMap(f => [...aiText(f).matchAll(/new HeuristicRunnerAI\(([^)]*)\)/g)].map(m => ({ f, args: m[1] })));
    expect(sites.filter(s => /\bcaller\s*:/.test(s.args)).map(s => `${s.f}: ${s.args}`)).toEqual([]);
  });

  // R-C1 W2 commit 1 (R-138, Rev 1 M9): a subroutine's meaning is read from its facts, never its text. A regex applied to a
  // subroutine label, or one holding a subroutine sentence, lives only in runs.ts's facts table (ICE_TYPE to subroutineFacts)
  it("reads subroutine text with a regex in src/ai only in runs.ts's subroutineFacts table (R-C1 W2, R-138)", () => {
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
        if (f === 'runs.ts') {
          const from = ls.findIndex(l => l.startsWith('const ICE_TYPE'));
          const to = ls.findIndex(l => l.startsWith('export function creditCost'));
          ls = ls.map((l, i) => (i >= from && i < to ? '' : l));
        }
        return ls.flatMap((l, i) => (hit(l) ? [`${f}:${i + 1}`] : []));
      });
    expect(found).toEqual([]);
    // The table is still there for the test to cut around
    expect(aiText('runs.ts')).toMatch(/^const ICE_TYPE[\s\S]*^export function subroutineFacts[\s\S]*^export function creditCost/m);
  });

  it('imports corp/ from outside it only in these files', () => {
    const ALLOWED: Record<string, string> = {
      'corpAI.ts': 'the Corp agent, and the one corpPorts registration',
      'search.ts': 'the Hard Corp agent (corpDecide)',
      'index.ts': 'the AI entry',
      'rezModel.ts': 'the Corp agenda pool (corp/pools.ts) inside the priced rez',
      'winNow.ts': "score-now's F196 drop rule (corp-cp-fix item 2): the hold owner's runnerTurn hold (corp/hold.ts serverHold) on a newly installed winning agenda's server",
      // R-C1 W1 commit 2 listed runner/walkView.ts here (the Corp's gathering of open cards); R-C1 W2 commit 0(a) reads it
      // through walk/gathering.ts, so runner/ imports nothing of corp/
    };
    const graph = importGraph();
    const found = Object.keys(graph).filter(f => !f.startsWith('corp/') && graph[f].some(d => d.startsWith('corp/')));
    expect(found.filter(f => !(f in ALLOWED)), 'read a Corp owner through corpPorts.ts').toEqual([]);
  });

  // Four to six with ai-run-answers (Stage D item 1 follow-up 3, ruling 9.1): prompts.ts's run term reads the hold
  // owner's run stand (its walk key with it, not a third port) and the let-in loss, runLoss, and may not import corp/
  // Untangle U-M commit 1: perfectRecallTarget went with Perfect Recall's prompt block (its only port reader); commit 5:
  // freeInstallTarget with Synapse Global's (the chain answers it)
  it('keeps the Corp ports to exactly these four (corpPorts.ts)', async () => {
    const { corpPorts } = await import('../src/ai/corpPorts');
    expect(Object.keys(corpPorts).sort()).toEqual(['holdingRezIds', 'keep', 'runLoss', 'runStands']);
    expect(aiFiles().filter(f => /\bregisterCorpPorts\(/.test(aiText(f)) && !f.endsWith('corpPorts.ts'))).toEqual(['corpAI.ts']);
  });

  // Step 4 Stage C4 (brief-stage-c.md): the card-specific rules live in corp/cardRules.ts; its exports may only shrink
  it('keeps the card rules of corp/cardRules.ts to this list (shrink only)', () => {
    const names = [...aiText('corp/cardRules.ts').matchAll(/^export (?:function|const) (\w+)/gm)].map(m => m[1]).sort();
    // Stage C7: bangunBait, myoshuSaving and untaianAdvance had only the ranking as their reader and went with it
    // Untangle U-M commit 1: overAdvance (C2) and trapAdvanceCap (C3) deleted, quiet in the fire count; commit 4: isPettyCash
    // (C1) and advancesAsIce (C4)
    expect(names).toEqual(['iceAdvanceValue']);
  });

  it("keeps the hold owner's readers to this list (corp/hold.ts serverHold)", () => {
    const readers = aiFiles().filter(f => f.replace(/\\/g, '/') !== 'corp/hold.ts' && /\bserverHold\b/.test(aiText(f))).map(f => f.replace(/\\/g, '/')).sort();
    // corp-cp-fix item 2 (F196): winNow.ts, score-now's drop rule (a newly installed winning agenda in a server that does not hold)
    expect(readers).toEqual(['corp/candidates.ts', 'corp/lines.ts', 'corp/placement.ts', 'corp/rez.ts', 'corp/rezMoney.ts', 'winNow.ts']);
  });

  // R-C1 W0b commit 1 (brief rev 1, row 88a; Gemini check: no Runner price in the traversal): the walk reads the bypass
  // as an option with its true spends, so hold.ts imports none of the Runner's prices or the old bypass pickers
  it('keeps the Runner\'s prices and bypass pickers out of corp/hold.ts (R-C1 W0b)', () => {
    const imported = [...aiText('corp/hold.ts').matchAll(/^import [^;]*?\{([^}]*)\}/gm)].flatMap(m => m[1].split(',').map(x => x.trim().replace(/^type /, '')));
    const PRICES = ['runBypasses', 'bypassesAhead', 'iceCost', 'iceCreditNeed', 'counterWorthOf', 'runClick', 'spendCost'];
    expect(imported.filter(x => PRICES.includes(x))).toEqual([]);
    expect(imported).toContain('bypassModes');
  });

  // Valuation V-A (brief-stage-va-owners.md rev 2, ruling 8; audit VAL-DEAD): every export of the eight valuation files
  // has a reader in src. A reader is a use in a src file outside the export's own statement; in another file only where
  // that file imports the name (a same-named local is not a reader); a re-export or a test is not a reader. The exports
  // with no reader are listed here, each with why it stays, for V-B and Jeff; the list may only shrink.
  const DEAD_VALUATION_EXPORTS: Record<string, string> = {
    'valueModel:clearBuildTargets': 'test and script cache reset (scripts/cache-bisect.ts)',
    'handValues:clearHandCaches': 'test and script cache reset',
    'effectValues:clearDamageThreats': 'test and script cache reset',
    'iceValues:clearDeckShares': 'test and script cache reset',
    'evaluate:AGENDA_RUN': 'scripts only (a measured rate, logged)',
    'evaluate:setAgendaClick': 'scripts only (scripts/human-agreement.ts sweeps AGENDA_CLICK)',
  };
  it('has a src reader for every valuation export but the listed ones (V-A; shrink only)', () => {
    const VALUATION = ['valueModel', 'handValues', 'effectValues', 'evaluate', 'cardValues', 'cardProfiles', 'counterValues', 'iceValues'];
    const src = (readdirSync(new URL('../src/', import.meta.url), { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)).map(f => f.replace(/\\/g, '/'));
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
    const raw: Record<string, string> = Object.fromEntries(src.map(f => [f, readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')]));
    const code: Record<string, string[]> = Object.fromEntries(src.map(f => [f, strip(raw[f]).split('\n')]));
    const imports = (f: string, name: string) => [...raw[f].matchAll(/^import\s+(?!type\b)\{([^}]*)\}/gm)].some(m => new RegExp(`\\b${name}\\b`).test(m[1]));
    // V-B B1 (recount VA-DEAD-GUARD-REEXPORTS): a reader must be loaded by the app. The src modules reachable from the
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

  // src/ai's total may only go down. Stage B ends at 13,938: beta at 545f146 is 13,851 (the Runner draws branch added 52
  // to the Stage A tree's 13,799), Stage B adds 77 (corp/core.ts's pipeline and the B5 time fix; AI Coordinator
  // 2026-11-14 21:05Z) and review R8 adds 10 (board.ts and corpPorts.ts, the seam that takes corp/ out of the cycle).
  // Stage C repays this when the ranking is deleted; target after C is below 13,799 on the Corp side.
  // Raised to 14,189 by ai-runner-fixes for the Runner audit's new owners (icePrice's credits/value split, breachRest, the
  // steal-damage owner, damageWorth's draw-back, the whole-ice damage count, tankDamage: the one lethal-tank test the encounter also reads, +16), named in review-runner-fixes.md as a recorded debt (AI Coordinator
  // 2026-11-15 01:29Z). Stage C's target after its deletions is unchanged (below 13,799) and this guard goes back down then.
  // ai-runner-unknowns adds 141 (trapHit/accessDamage, unrezzedDamageRisk, runPrices, drawBackClicks, the rules text in
  // subroutineDamage, the damageThreat key): pending the AI Coordinator's yes in its review
  // ai-prompt-time adds 14 (prompts.ts: the Archives-shuffle family answer and its test, agendaFirst shared with Peer Review;
  // Jeff and the AI Coordinator 2026-11-15 15:20Z): approved by the AI Coordinator 2026-11-15 16:21Z (stop-1615 ruling).
  // Stage C hand-off (AI Coordinator 18:26Z): corp/ is set to the measured figure after the C7 deletions, 2,217, above the
  // brief's 2,150 and listed as a deviation with its breakdown by file; src/ai to the measured 13,824 (the Corp side
  // below 13,799 once the Runner branches' 157 and ai-prompt-time's 14 are set aside). Both down only
  // ai-corp-honest-order (brief rev 2: the guards rise only by the view function's measured lines) adds 23 to src/ai: the
  // Corp's view in turnPlanner.ts (corpDecisionView, its comment and memo, the import: +22) and its one line in corpAI.ts
  // rankMainActions (+1); corp/ is unchanged (the comment rewording holds its line count)
  // ai-honest-runner-view (brief rev 2: guards rise only by the measured lines) adds 138 to src/ai: runnerReply.ts +70
  // (the one deal of the Corp's hidden cards lifted from determinize, runnerUnknownSlots, the copy and the view; +3 of it
  // review R1, the advanced slots dealt first), search.ts -27 (determinize calls the deal), valueModel.ts +53 (corpIceMean, boardNeed's Runner branch by odds, the odds port),
  // evaluate.ts +14 (unseenCorpPool, the port's fill), turnPlanner.ts +17 (runnerDecisionView memoised, memory), runnerAI.ts
  // +8 (the baseline and runs on the view, the prompt guard), handValues.ts +3 (the deck-average key with codes)
  // ai-playout-lines (A1, brief-playout-lines.md: the guards rise only by the wiring's measured lines) adds 63 to src/ai:
  // corp/core.ts +40 (lineAsk, the Q4/Q5 sequence taken out of corpDecide, and playoutLine, the playout's Corp, with
  // their comments and its measurement hook), turnPlanner.ts +10 (the PlannerAI `line` hook and its three uses in
  // playout), diagnostics.ts +13 (the playoutLine counters, the onPlayoutLine hook and unsunk); corpAI.ts is unchanged
  // Stage C (brief-stage-c.md): corpAI.ts is the agent shell. Its size is the measured figure, down only, and it holds no
  // rule and no number: no number other than 0 and 1 outside comments, and no `score` field or scoring function.
  // ai-corp-honest-order: 109 to 110, the line that gives the order the deciding Corp's own view (rule 10.2.2a)
  it('keeps corpAI.ts a shell with no scoring function and no number', () => {
    const code = aiText('corpAI.ts')
      .split('\n')
      .filter(l => !/^\s*(\/\/|\/\*\*|\*)/.test(l))
      .join('\n');
    // ai-honest-corp-decision +8 measured: decide hands its view to corpDecide with the snapshot, chooseRez decides on the view
    expect(lines('corpAI.ts')).toBeLessThanOrEqual(118);
    expect(code.match(/(?<![\w.])\d+(\.\d+)?(?![\w.])/g)?.filter(n => n !== '0' && n !== '1') ?? []).toEqual([]);
    expect(code).not.toMatch(/\bscore\s*:|\bscore\w*\s*\(/i);
  });

  // ai-value-time: src/ai +11 measured (the tag clock kept on the original board, evaluate.ts +7 and runs.ts +2; the lazy
  // tag input, effectValues.ts +2); src/ai/corp unchanged. With ai-playout-lines' +63 (above): 13,847 + 11 + 63 = 13,921
  // ai-honest-runner-view on top of it: +138 (above), 13,921 to 14,059
  // ai-honest-corp-decision, measured: src/ai/corp +33 (corp/core.ts: corpDecide's view, the legality check before the
  // commits, honestCorpCounts), corpAI.ts +8, turnPlanner.ts +85 (corpDecisionView's mark, promptNamedIds,
  // promptCardsInPlace, keepNamed): 2,257 + 33 = 2,290 and 14,059 + 126 = 14,185
  // ai-value-owners (valuation V-A, brief rev 2: rises only by the measured lines) adds 37: the disagreement log's one
  // writer, valueModel.ts logValue (+23), the owner doc comments and the hooks that hand each owner's or copy's value to it
  // unchanged (+14 over the eight valuation files and diagnostics.ts' onValue field). V-B takes the hooks back when the
  // copies are gone; logValue stays while the log is the registry's evidence. 14,185 + 37 = 14,222; ai-corp-rd-memory + 36 (the Corp's known R&D slots and the Runner's memory on its deal, runnerReply.ts) = 14,258;
  // V-B B1 - 1 (handValues; review M1) = 14,257; V-B B2 - 7 (econValue's price deleted, the type test isEconAsset) = 14,250;
  // ai-hold-reentry + 13 (the countingHold guard: pricing.ts + 4, iceValues.ts + 1, hold.ts + 7; its second commit, the rez
  // worked out before the set is priced, hold.ts + 1; corp/ + 8) = 14,263 and corp/ 2,298;
  // V-B B3 + 4 (assetRisk, the owner's risk as one export; the formula context's risk and its doc line; corpEffect works it out); B3 paidOut + 1 (its import of the owner; inIcedServer moved, not added): + 5 = 14,268 (accepted by the AI Coordinator)
  // ai-tag-loss-time arm 0 + 7 (evaluate.ts tagLoss: the three exact skips' comment and if-block, the rule cited) = 14,275;
  // V-B B6 - 38 (Jeff's dead list, part A without centralExposure: creditValue and its two rates, FLATLINE, topDownWorth, shownIceShare, three re-exports) = 14,237; B6 - 12 (dead list part B: six unread RATES fields, PAYOUT_RISK.corpIced, the drawnCardOff branch, Smartware's and Fermenter's default branches with their two rates) = 14,225
  // ai-threat-delete - 580 (commit 1 - 555, the Corp's threat model and every src path only it read; commit 2 - 29, the run
  // record: plan.runRecord, its pricing field and key part, corpAI noteRuns; commit 3 + 4, Jeff's open-remote rule for a new
  // bare remote kept under plan.openSteal) = 13,645;
  // ai-breaker-guard-key - 2 (the depth guard as a pricing field in the key: handValues.ts - 6, its Set's add, try and
  // delete gone; pricing.ts + 4, the key segment and deckPricingKey) = 13,643
  // ai-tag-loss-bp + 13 (evaluate.ts + 8: addRigCard's header, doc and return, the clock's own-term-plus-plans lines and their
  // comment; cardPlans.ts + 5: the shared card list boardPlanCards and the predicate hasBoardPlan) = 13,656
  // V-B B6 rest - 39 (centralExposure and its imports - 46; the card-coded conditions into their entries + 8 with the four
  // CardAI fields' doc lines; Spin Doctor's spent worth into its entry - 3; counterWorthOf's default + 1; item 17 + 1) = 13,617
  // V-B B6 review M1 + 6 (Spin Doctor's spent worth prices Archives as the viewer knows it: the Corp's own cards by what
  // they are, a look-ahead discard by the odds; two imports) = 13,623 (up to + 6 allowed by the AI Coordinator)
  // M1 (a) + 2 (the Corp's option at one turn's assetRisk where the card sits, the Runner's line kept) = 13,625 (up to 13,627 allowed)
  // M1b + 3 (the cards the Corp cannot know are the decision root's R&D, not those outside the hand it noted) = 13,628 (up to 13,629 allowed)
  // Stage D item 1 branch 1 (ai-hold-facts) + 281: runs.ts + 218 (subroutineFacts, the literal facts of every pool
  // subroutine for the hold walk, ~150; each price rule's `blocks` condition and subroutineBlocks, ~40; breakPlans with
  // PlanSpends, ~25), cards/types.ts + 37 (HoldFacts), the card entries + 26 (holdFacts of 11 cards) = 13,909 (13,895 measured on beta ebc21b8)
  // Stage D item 1 branch 2 (ai-hold-walk) + 937 over ebc21b8: corp/hold.ts + 888 (the hold count as a walk through the
  // Runner's turn, brief rev 2 section 5: the gathered board and its plans, the click-by-click search, the run sequence and
  // the 'thisRun' walk, the pure per-decision answer cache; the old count, its five switches' off paths and their helpers
  // deleted), corp/rezMoney.ts + 13 (keepFor reads the run sequence), runs.ts + 8 (Thunderbolt's trash-unless fact, the
  // subroutineBlocks reader), synergy.ts + 3 (the five folded names), cards/types.ts + 13 and liberation.ts + 12 (Lycian's
  // subtype choice at rez, HoldFacts doc): corp/ 2,298 + 901 = 3,199, src/ai 13,895 + 937 = 14,832
  // Then + 168 (the 14:39Z ruling on keepFor's wide-board time): corp/hold.ts + 165 (the run sequence gathered once,
  // reachQuestion and reachOrder, and its per-decision cache of sets and orders, reachSets; a server's walked ice once
  // per board), corp/rezMoney.ts + 3: corp/ 3,367, src/ai 15,000 (3,364 and 14,997 measured on beta 85c2955)
  // Stage D item 1 follow-up 1 (ai-hold-retry), corp/hold.ts over 85c2955: review R2 + 4 (WalkStart.runnerTurn, its doc
  // line and the encounter read on 'thisRun' only); the failed run + 111 (comments + 75: the walk's file comment on what
  // a failed run leaves and what it does not count, the cut's list of what moves a retry, the Hold doc lines for rev 2;
  // code + 36: the gate `passes`, the memos by kind `WalkMemos`, the self-trashed ice `trashed`, the retry off by
  // default): corp/ 3,479, src/ai 15,112. R3 0, R4 corp/ - 2 (Botulus a fact, Audrey's flag read from its plans), src/ai 0.
  // The liability rez (design answer of 16:29Z, 2) + 25: corp/hold.ts + 17 (the walk's `liability` with its doc, the
  // walk state's `bp` and the fund it fills, the Corp's choice), cards/types.ts + 6 and liberation.ts + 2 (the fact on
  // Valentão and Piranhas): corp/ 3,494, src/ai 15,137. Then + 15 measured from beta dae0bb8 (ai-flood-bound: the
  // placesCounters fact on the card entry, its accessor, and places() reading it, with the soundness comment; its guard
  // counts + 12 over a cap with 3 lines spare): src/ai 15,152
  // Then + 128 over beta dae0bb8 (ai-winnow-reach: win-now's kill side canStillKill and its soundness comment, the
  // hidden-grip check, usableSources shared, the install into an empty iced remote and places()' re-derived bound, the
  // own-turn damage facts of Neurospike, Mindscaping and Phật Gioan Baotixita, damageThreat's key on the facts that read
  // the board): src/ai 15,280
  // Then + 23 (ai-hold-stealth: found-list row 31, corp/hold.ts runCredits splitting the run-time credits into
  // stealth and the rest with its comment, pay's stealth spend in the engine's fixed order (spendCredits),
  // duringRuns and the 'thisRun' hosted sum deleted, + 17; owner hygiene, audit AI-HOLD-OWNER-HYGIENE, comments and
  // turnIce's key with its start's kind, + 6): corp/ 3,517, src/ai 15,303
  // Then + 89 (ai-rez-keep, Stage D item 3, exploit F1: hold.ts's 'restOfTurn' start, TurnFrom, nextTurn, restOfTurn,
  // afterRun and the start threaded through runnerEarnings, walkStart, turnInput, runTarget, turnQuestion and
  // reachQuestion, + 50; rezMoney's restOfTurn keep with except, + 19; countedRez's toll pass and spendsKept, + 21; with
  // their comments): corp/ 3,606, src/ai 15,392. Then + 5 (ai-rez-keep review R1, R3, R4: spendsKept's second world and
  // its comment + 6, afterRun on memo - 3, runnerBudget one expression - 1, its comment + 3): corp/ 3,611, src/ai 15,397
  // Then + 176 in corp/ (ai-runner-money, Stage D item 1 follow-up 4, part 1: hold.ts's four readers with their
  // comments: counterCredits in runnerEarnings and 'thisRun''s budget; RunBegin, runBegins, Walk.runBegins and the runs
  // key for Side Hustle and Knickknack; turnEndDerezPicks, the pick through walkStart and turnIce, walkPick, reachPick,
  // reachPickQuestion and reachSetsOf for Lightning Laboratory) and + 31 elsewhere (the four facts' types and entries):
  // corp/ 3,787, src/ai 15,604
  // Then + 335 (ai-run-answers, Stage D item 1 follow-up 3, row 13: hold.ts's run stand, 'thisRun' split into its
  // question and its search, the stand from inside an encounter (resolving: no more breaking, a half-resolved subroutine
  // read both ways), the Movement Phase and an approach, an ice trashed under the run, a run over short of the server, a
  // Runner prompt the walk cannot read, a granted subroutine's prompt as the ice's own, its per-decision answers, with
  // comments, + 151; prompts.ts's run term, the priced pick before the per-card blocks, Shred's reveal as chance on HQ's
  // subsets, the settle as the Corp's choice (ruling 10) with its depth cap (ruling 11.1) and its "not known" past it
  // (ruling 12), its counts, with comments, + 175; the two ports and their registration + 9): corp/ 3,938, src/ai 15,939
  // Then + 10 (ai-hold-audit-fixes, audit 2026-11-18: hold.ts + 9, the locked pool's reason at 'thisRun''s budget, the
  // empty position's at runStands, the one-reading argument and the line that would make it false (ruling on found row
  // 68 b) in place of the two readings, and `lends`, the lender rule the tripwire reads; runs.ts + 1, runRestWorth's
  // empty position): corp/ 3,947, src/ai 15,949
  // Then + 21 in corp/ (ai-rez-set, Stage D rez-follow: rez.ts + 15, countedRez's R2 on rezStops with the set further in,
  // the free gate's countNeeds with its strict test and comments; hold.ts + 6, Saci's rezPays on the walk's ice and its
  // reader where the walk rezzes a set's ice) and + 7 elsewhere (the hostRezPays fact's type and Saci's entry):
  // corp/ 3,968, src/ai 15,977
  // Then + 2 in corp/ (ai-hold-inputs fix 1, the review's AI-HOLD-KNICKKNACK-MOVED: Knickknack's gain sets `moved` in
  // Walk.runBegins, with its comment):
  // corp/ 3,970, src/ai 15,979
  // Then + 15 (ai-hold-inputs fix 2, AI-HOLD-AUDREY-EMPTY-GRIP: runs.ts + 11, breakPlans' view input PlanView with
  // its comment, Audrey v2's discards bounded by it; hold.ts + 4, planFor passes the grip's and the stack's sizes):
  // corp/ 3,974, src/ai 15,994
  // Then + 11 in corp/ (ai-hold-inputs fix 3, AI-HOLD-BOOST-LEAK: hold.ts, outsideEncounter, walkBoard's plans of the
  // ice other than the encountered one and runQuestion's bypass ranking without the encounter, with comments):
  // corp/ 3,985, src/ai 16,005
  // Then + 13 in corp/ (ai-hold-inputs fix 4, AI-HOLD-RESOLVING-BYPASS: hold.ts, WalkIce.begun gathered once with
  // its comment, read by the hosted bypassers, the toll and runQuestion's bypass list, with comments):
  // corp/ 3,998, src/ai 16,018
  // Then + 8 in corp/ (ai-hold-inputs fix 5, AI-HOLD-RUNNER-TURN-ACTIVERUN: hold.ts + 2, serverHold's 'runnerTurn'
  // reads afterRun, with its comment; rezMoney.ts + 6, rezMoney, holdingRezIds and lineFloor start from afterRun, with
  // rezMoney's comment):
  // corp/ 4,006, src/ai 16,026
  // Then + 21 in corp/ (ai-hold-inputs fix 5b, red team M5: hold.ts + 20, nextTurnBoard with its comment, the
  // Runner cards' once-per-turn flags by the engine's naming; rezMoney.ts + 1, its next-turn forms read it):
  // corp/ 4,027, src/ai 16,047
  // Then + 10 in corp/ (ai-hold-inputs fix 6, AI-HOLD-MINOR-GAPS 1 and 3: hold.ts, Saci's payout read as nothing
  // under the run's pool lock in walkIce, and the lender views read the walk's start, with comments):
  // corp/ 4,037, src/ai 16,057
  // Then + 2 in corp/ (ai-rez-fixes A, AI-RUN-STOPPER-LEO-BLOCKS-OTHERS: rez.ts, runStopper falls through after LEO's
  // priced no, its comment + 3, the LEO line in the loop - 1; measured on beta 522ed85, corp/ 4,037 -> 4,039, src/ai
  // 16,054 -> 16,056, under its cap): corp/ 4,039, src/ai 16,057
  // Then + 1 in corp/ (ai-rez-fixes B, AI-STAKED-SERVERS-EMPTY-RD: rezMoney.ts, stakedServers reads agendasUnseen, its
  // import + 1, the file comment's R&D line reworded + 0; corp/ 4,039 -> 4,040, src/ai 16,056 -> 16,057, at its cap):
  // corp/ 4,040, src/ai 16,057
  // Then + 20 in corp/ (ai-placement-wiring fix 1, AI-SCORING-SHORT-DOUBLE-COUNT: rezMoney.ts + 8, `except` on the next
  // turn with its memo and comment, lineKeep's server; placement.ts + 12, scoringShort's floor with the remote out and its
  // doc naming its readers, the known double count named above reservedForAgenda (1b)): corp/ 4,060, src/ai 16,077
  // Then + 6 in corp/ (ai-placement-wiring fix 2, AI-ASSET-COVER-PLANNER-MISMATCH: candidates.ts, the asset cover's
  // waiting form a candidate at place's install, asked of isLegalAction (legalOr), with its comment): corp/ 4,066, src/ai 16,083
  // Then - 2 in corp/ (ai-placement-wiring fix 3: candidates.ts, freeInstallTarget's order on valueModel's memo, keyed by
  // the pricing context; the hand-made WeakMap deleted): corp/ 4,064, src/ai 16,081
  // Then + 4 in corp/ (ai-placement-wiring fix 4: placement.ts, the comment above iceRedirect says what the code does,
  // with the count's numbers): corp/ 4,068, src/ai 16,085. The branch's + 28 on top of ai-rez-fixes' caps (merged after
  // beta 6e254bee; measured on the merged tree: corp/ 4,068, src/ai 16,085, at the caps)
  // Then + 7 in src/ai/cards (ai-foaf-click-money, V-C checkpoint hunt finding 1: liberation.ts, Friend of a Friend's
  // clickMoney entry + 1 and its comment + 6; corp/ unchanged): corp/ 4,068, src/ai 16,092
  // Then + 147 in src/ai, corp/ unchanged (ai-runner-facts, R-A A-move: the Runner's card facts into the card entries,
  // measured against beta 920b6fa: cards/types.ts + 49 (RunFacts and its condition vocabulary), the card entries + 55 (the
  // facts with their card text), runs.ts + 35 (the vocabulary's readers in place of 25 card constants), runnerAI.ts + 8):
  // corp/ 4,068, src/ai 16,239
  // Then + 124 in src/ai, corp/ unchanged (ai-runner-core, R-B B1: the Runner's order of questions in one function,
  // measured against beta ff04f60: runner/core.ts + 107 (runnerDecide, runnerOffTurn, RunnerContext with a comment per
  // field), runnerAI.ts + 7 (runnerContext, offTurnRank; mainAction deleted), search.ts + 10 (the Hard Runner's context
  // and runnerLookahead)): corp/ 4,068, src/ai 16,363
  // Then + 61 in src/ai, corp/ unchanged (ai-runner-run, R-B B2: the decision during a run moved and the Runner's terms
  // named, measured against beta 57b02d6: runner/run.ts + 149 (runAction, encounterAction and approachClickReserve moved
  // verbatim, 118 lines, with the file comment and imports), runner/terms.ts + 44 (RUNNER_TERMS, 14 keys with a comment
  // each), runnerAI.ts - 127 (the three bodies out, the terms read), runner/core.ts - 5 (the run field and four unread
  // fields out)): corp/ 4,068, src/ai 16,424
  // Then + 19 in src/ai, corp/ unchanged (ai-runner-trash-owner, R-B O1b: the price of a trash reads the engine's cost and
  // offer and the tag a trash gives, measured against beta ad25482: runs.ts + 14 (trashNet's engine test and the tag, its
  // comment, two imports), cards/types.ts + 3 (RunFacts.trashedByRunner and its comment), cards/elevation.ts + 2 (the
  // Plaza's fact and its card text)): corp/ 4,068, src/ai 16,442
  // Then + 15 in src/ai, corp/ - 86 (ai-runner-last-credits-fix, R-14h commit 1: the next-turn money moved out of corp/,
  // bodies unchanged, measured against beta 4d85e9f (16,440): nextTurnMoney.ts + 101 (the moved bodies, the file comment,
  // three imports), corp/hold.ts - 64, corp/lines.ts - 24, the callers' import lines + 2): corp/ 3,982, src/ai 16,455
  // Then + 20 in src/ai, corp/ unchanged (R-14h commit 2: every read of the deck's average card says when the card is
  // played: valueModel.ts + 6 (DrawWhen and its comment), handValues.ts + 14 (drawMoney and its comment, the money in
  // drawWorth's key, heldFromPlayed's credits argument)): corp/ 3,982, src/ai 16,475
  // Then + 9 in src/ai, corp/ unchanged (R-14h commit 3: the Runner's 'later' money, handValues.ts + 9 (drawMoney's body
  // reads runnerEarnings once per board, laterMoneys, the import and the comment's form)): corp/ 3,982, src/ai 16,484
  // Then + 47 in src/ai, corp/ unchanged (ai-runner-prompt-view, B3 commits 0 and 1, measured against beta 8005562 (16,484):
  // runnerReply.ts + 2 (commit 0's rule 1.12.5 comment); commit 1, the Runner's per-card prompt answers moved into the
  // cards' entries, bodies unchanged: prompts.ts - 129 (14 cases, taoSwap, breaksRezzedIce and their imports out, the
  // dispatch point in), the entries + 150 (liberation.ts + 27, vantagePoint.ts + 42, elevation.ts + 34 with
  // breaksRezzedIce, systemGateway.ts + 47 with taoSwap: each entry restates its card's guard and keeps its comment),
  // cards/types.ts + 17 (PromptAsk and the promptAnswer field), cards/answers.ts + 7 (the two helpers the three
  // effect_cards answers share)): corp/ 3,982, src/ai 16,531
  // Then + 67 in src/ai, corp/ unchanged (ai-runner-prompt-view, B3b: a trojan's host gets one owner, issue #68, measured
  // against beta 58ced2b (16,531): counterValues.ts + 65 (trojanHostWorth's two inputs, unseenHostPool and hostShare, their
  // comments, two imports), runs.ts + 10 (unseenIcePool extracted from unrezzedDamageRisk with its comment), runner/terms.ts
  // + 3 (facedownTrojanHost and its comment), runnerAI.ts - 11 (trojanHostValue and two imports out, the term read)):
  // corp/ 3,982, src/ai 16,598
  // Then + 199 in src/ai, corp/ unchanged (ai-runner-prompt-view, B3 commit 2: the honest prompt view, measured against beta
  // 9c10d7f (16,598)): runner/prompt.ts + 197 (new: the three classes, the swap, the fallbacks, today's path for in-run
  // hosts and R-93's class, their comments), cards/elevation.ts + 4 and cards/types.ts + 3 (MuslihaT's promptShows and
  // the field), runnerAI.ts - 5 (promptAnswer reads runner/prompt.ts): corp/ 3,982, src/ai 16,797
  // Then + 16 in src/ai, corp/ unchanged (ai-cache-keys, F3: the three value maps by position, measured against beta
  // 12ee4b4, merged onto B3's 16,797: valueModel.ts + 24 (stateEntries, freezeAsked and the askedFreeze tripwire with their comments, scopeToGame
  // and mapGames out), pricing.ts + 22 (contextKey, its root ids and comment), effectValues.ts - 16 (threats' string key,
  // its counts and boardFacts out), handValues.ts - 14 (two string keys, their cap clears and comments out, laterMoneys to
  // memo)): corp/ 3,982, src/ai 16,813
  // Then + 66 in src/ai, corp/ - 1 (ai-pricing-frames, B1b: immutable pricing frames, measured against beta 9154f02):
  // pricing.ts + 37 (the frame checks: freeze and sealed Sets, framed, installTop, frameKeys with its per-frame cache,
  // their comments; holdPricing, version, the key functions and rootIds out), handValues.ts + 14 (inDecision and anchorAt
  // for decisionContext), valueModel.ts + 13 (the generation key, L-26), runner/core.ts + 6 and corp/core.ts + 3 (the
  // decision entries), runnerAI.ts + 2, corpAI.ts + 1, oracle.ts - 1, effectValues.ts - 2, search.ts - 3 (the
  // re-notes), corp/rez.ts - 4 (rezzingToUse a patch): corp/ 3,981, src/ai 16,879
  // Then + 8 in src/ai, corp/ unchanged (ai-runner-hidden-zones, B4a 7(a): hqAgendaOdds reads the HQ count by code and
  // count, its comment and import, measured against beta 85a89eb (16,797)): runs.ts + 8: corp/ 3,982, src/ai 16,805
  // Then + 4 in src/ai (ai-runner-hidden-zones, B4a 7(b): rdWorth reads a shuffle's shares, with its comment and import):
  // corp/ 3,982, src/ai 16,809
  // Then + 4 in src/ai (ai-runner-hidden-zones, B4a 7(c): the Archives price reads the facedown cards the Runner surely
  // knows, with its comment and import): corp/ 3,982, src/ai 16,813
  // Then + 4 in src/ai (ai-runner-hidden-zones, B4a 7(d): unseenTraps reads the hidden zones' marks by code and count,
  // the map for installed cards only, with its comments): corp/ 3,982, src/ai 16,817
  // Then + 28 in src/ai (ai-runner-hidden-zones, B4a 7(e): the deal places what the Runner knows by code and count, the
  // Corp's guess of a shuffle's share at a random place, no id read, with their comments): corp/ 3,982, src/ai 16,845
  // Then + 3 in src/ai (ai-runner-hidden-zones, B4a 7(h): the Runner's view key reads the map for installed cards and
  // the marks): corp/ 3,982, src/ai 16,848
  // Then + 2 in src/ai (ai-runner-hidden-zones, B4a 7(i): the map's entries for cards back in a hidden zone go):
  // corp/ 3,982, src/ai 16,850
  // Then + 2 in src/ai (ai-runner-hidden-zones, B4a ruling 6: corpSeenGrip reads the grip by code and count):
  // corp/ 3,982, src/ai 16,852
  // Then + 2 in src/ai (ai-runner-hidden-zones, B4a ruling 6: muWorth reads the grip by code and count, its import):
  // corp/ 3,982, src/ai 16,854
  // Then + 2 in src/ai (ai-runner-hidden-zones, B4a ruling 6: winNow's blind grip by code and count, its import):
  // corp/ 3,982, src/ai 16,856
  // Then the merge of beta 9154f02 (F3) into ai-runner-hidden-zones: B4a's + 59 above, measured on 16,797, on F3's
  // 16,813: corp/ 3,982, src/ai 16,872
  // Then + 1 in src/ai (ai-runner-hidden-zones, B4 brief rev 1d: runner/prompt.ts's shownByState freezes the asked
  // board, F3's tripwire, its import): corp/ 3,982, src/ai 16,873
  // Then the merge of beta 3680b7f (B1b) into ai-runner-hidden-zones: B4a's + 60 above, measured on 16,813, on
  // B1b's 16,879: corp/ 3,981, src/ai 16,939
  // Then + 28 in src/ai (ai-b4a-knowledge-fix, R-109: runnerReply.ts's safety net, a deal whose slot finds no code is
  // dealt again unkept in play, counted and logged; a throw under frameChecks): corp/ 3,981, src/ai 16,967
  // Then + 34 in src/ai (ai-tag-clock-input, F114 + F110 brief rev 2, ruling 3: valueModel.ts creditsLessCost, evaluate.ts
  // tagLoss's trash cost with N1 and the per-view punisher, their comments), on R-109's 16,967: corp/ 3,981, src/ai 17,001
  // B4b, merged after the tag clock (totals on its 17,001).
  // Then + 16 in src/ai (ai-runner-hidden-zones, B4b (a): the deal gives a root slot only a kind it can be, with its
  // comment): corp/ 3,981, src/ai 17,017
  // Then + 5 in src/ai (ai-runner-hidden-zones, B4b (b): remoteAgendaOdds reads the root kinds, with its comment and
  // import): corp/ 3,981, src/ai 17,022
  // Then + 1 in src/ai (ai-runner-hidden-zones, B4b (c): no trap share in an upgrade-only root card, with its comment):
  // corp/ 3,981, src/ai 17,023
  // Then + 2 in src/ai (ai-runner-hidden-zones, B4b (d): corpBoardValue's agenda share by root kind, its comment and
  // import; evaluate.ts open for this hunk only, Corp side rev 1c): corp/ 3,981, src/ai 17,025
  // Then, measured on B1b's 16,939 (before the merge of beta b744f03): + 112 in src/ai (ai-deck-arrivals, F117 commit 1:
  // the iceProtects and centralAccess keys carry the unseen HQ
  // ids, handValues.ts unseenKey; valueModel.ts memo's test-only on-hit audit, item 14): src/ai 17,051
  // Then + 6 (F117 commit 2: evaluate.ts handCount, handAndClicks' count line as its own export): src/ai 17,057
  // Then + 5 (F117 commit 3: runner/prompt.ts promptShownIds on core/view.ts's one face rule): src/ai 17,062
  // Then + 315 (F117 commit 4, the design: prompts.ts D1 seen arrivals, D2 M - C, D3 chain test and its budget, the
  // one-answer scorer the Runner's 'again' path reads; turnPlanner.ts the line frame; handValues.ts withKnownCards):
  // corp/ 3,981, src/ai 17,377
  // Then + 30 (F117 bars 6 and 7: a chain's later unseen draws go back to the deck on the staying cards' keep board,
  // toDeck; a tie between search answers goes by card code, deckTie): src/ai 17,407
  // Then + 14 (F117 departures, the Mercia ruling: a card leaving the own hand priced by its owner, arrivalTerms):
  // src/ai 17,421
  // Then + 81 (F117 departures red team, ruled: chance departures keep base's term averaged over every set the damage
  // could take, chanceBoards; byChance; C at the board before's limit; the before keep sum without the chosen D): src/ai 17,502
  // Then + 8 (F117 chanceBoards ruling: one chance-set enumerator, chanceSets, shared with hqChanceLoss): src/ai 17,510
  // Then + 21 (F117 time levers, ruled: ownHandValue(before) once per prompt state, ownHandBefore; chanceBoards' scores
  // memoised per scored board, knownKey, serial): src/ai 17,531
  // Then - 9 (F117 lever 2 dropped, ruled: the chanceBoards memo never hit, 0 hits in 331 deals; serial gone): src/ai 17,522
  // Then the merge of beta b744f03 (R-109, the tag clock) into ai-deck-arrivals: F117's + 583 above (on 16,939 to 17,522)
  // on beta's 17,001: src/ai 17,584 (F117 measured on the tag clock's 17,001, before B4b)
  // Then - 46 (F117 chanceBoards removed, ruled 15:45Z: chance departures priced as base, no averaging; hqChanceLoss as on
  // beta, chanceSets and CHANCE_SETS gone): src/ai 17,538
  // Then the merge of beta 7724180 (B4b) into ai-deck-arrivals: F117's + 537 on the tag clock's 17,001 (to 17,538), on B4b's
  // 17,025: src/ai 17,562
  // Then + 218 in src/ai (ai-punisher-field, F119-S addendum-structure.md: the TagUse type, 17 tagUse entries with their card
  // text, ipPick, the clock's tagPunisher, freeRez and the two hand plans reading the field), on 17,025: corp/ 3,981, src/ai 17,243
  // Then the merge of beta 6a7731e (F119-S) into ai-deck-arrivals: F119-S's + 218 and F117's + 537, both on B4b's 17,025:
  // src/ai 17,780
  // Then - 1 (F117 review R2: runner/prompt.ts promptShownIds reads prompts.ts shownByPrompt, one copy of the prompt's
  // faces; R1's CHAIN_BUDGET comment): src/ai 17,779
  // Then the merge of beta ecf29d1 (F117) into ai-value-b5-retime: V-B B5 and arm F's + 12 on the tag clock's 17,001 (evaluate.ts
  // tagTaken, tagRemoved, onBoard, cardTag and their doc lines; effectValues.ts optionalTerm and its doc line; liberation.ts' import),
  // on 17,779: src/ai 17,791
  // Then + 1 (B5 arm F, the Runner rework coordinator's read: Hannah's comment on its untagged later tag; beta 669e50e merged): src/ai 17,792
  // Then + 29 (ai-speed-pass, the swallowed-throw sink: speed-pass ruling-rev0.md "Lever G red team, ruled" 1, cap raise
  // ruled 2026-11-28 00:26Z; stepCounts.ts swallowed and its note at the twelve catches of simulate, the planner's steps,
  // the reply samples, the oracle, incomeLine and winNow): src/ai 17,821
  // Then + 61, corp/ + 1 (ai-speed-pass, lever G: addendum-g.md rev 2, ruling-rev0.md "G0, ruled", caps ruled 2026-11-28
  // 00:44Z; src/ai/boards.ts about 50, one line at each sharing call site, the boardsTop reset in handValues.ts inDecision,
  // imports; corp/ + 1 is placement.ts's import): corp/ 3,982, src/ai 17,882 (both counted on beta 2bac843's 17,792)
  // Then + 74 (ai-runner-rb-fixes, B4d brief rev 2: accessClicks and accessCredits, the one reader of the credits left at
  // the access (d); the flatline break with all the credits (f); the deal's prompt pins (c), less honestPromptView's swap;
  // the view args and the honest moveFeatures (e), less BOTULUS; 59fa119's rdOddsMarks moved two comment lines to src/core): on
  // the speed pass's 17,882: src/ai 17,956
  // Then + 84, corp/ + 84 (ai-runner-w0, R-C1 W0 brief rev 1 item 5: hold.ts's walk as one traversal over a reading, the
  // Reading interface, the Corp's reading and the Walk subclass, the old literal folds replaced in the same commit; the
  // Corp side grants the corp/ raise on the net count): counted on beta cc3819b's 17,953 and 3,982: corp/ 4,066, src/ai 18,037
  // Then + 25 (ai-x04b-legal-answers from main, RULE-URGENT-FIX, brief x04b-legal-toll-answers.md: answerPrompt's safety net
  // legalAnswer and its counter, the generic loop as scoredAnswer, Manegarm's legal ways): corp/ 4,066, src/ai 18,062
  // Then + 75, corp/ + 2 (ai-runner-w0b commit 0, R-C1 W0b brief rev 1 items 1-6: HoldFacts.approach and TollFacts with
  // their comments, Manegarm's entry, runs.ts approachTolls and bypassModes, the four toll readers on the field, prompts.ts
  // APPROACH_OPTIONS, less MANEGARM; corp/ + 2 is the walk's toll paying an `unless` in credits; on X-04b's 18,062): corp/ 4,068, src/ai 18,137
  // Then + 138, corp/ + 115 (ai-runner-w0b commit 1, row 88a / cut row 13: hold.ts's bypass as an option of the walk,
  // BypassCard, WalkBoard.bypasses and firstIce, the use and encounter state with their keys, spendUse, fitMasks, the line
  // hook, less runTarget's price, the `bypassed` flag and the skipped list; runs.ts + 23, runFirstIceUses): corp/ 4,183,
  // src/ai 18,275
  // Then + 69, corp/ + 69 (ai-runner-w0b commit 2, row 106 a: hold.ts's approach toll at 6.9.4g, serverTolls, the
  // targets' and questions' `approach`, atServer and meets (the encounter's toll code shared), runQuestion from past the
  // last ice and runStands' three settles reading a toll ahead, the usefulness tests): corp/ 4,252, src/ai 18,344
  // Then + 22, corp/ - 853 (ai-runner-w1 commit 0, brief rc1-w1-runner-question.md rev 1, S1 with the Corp side's four
  // conditions: the traversal, the Reading interface, the walk's state and search types, the step helpers and the lender
  // rule moved unchanged from corp/hold.ts to walk/traversal.ts; hold.ts - 858 moved, + 6 the imports and re-exports, - 1
  // blank; walk/ 875 = the 858 + its 17-line header): corp/ 3,399, walk/ 875, src/ai 18,366
  // Then + 137, corp/ + 7, walk/ + 130 (ai-runner-w1 commit 1: the members W0 left, rows 2, 9, 14, 14b, 17, 18, 19, 21,
  // with their branches, fromRunStart (S2), the end board's marks (S4), the per-card Knickknack choice; hold.ts + 7, the
  // Corp's reading's values as before): corp/ 3,406, walk/ 1,005, src/ai 18,503
  // Then + 616, walk/ + 57 (ai-runner-w1 commit 2: the line's steps, S5, at each fold the traversal makes, fromMovement),
  // runner/ + 559 (the Runner's reading and question runLine.ts 235, its gathering walkView.ts 166, its end-board worth
  // walkWorth.ts 158, read by nothing in play): corp/ 3,406, walk/ 1,062, src/ai 19,119
  // Then + 300 (ai-runner-w1 commit 3: the translator runner/walkTranslate.ts 293, read by the engine judge only; the
  // gathering's bypass fits, walkView.ts + 3, found by R-72's test; the ask's rig and plans for the translator,
  // runLine.ts + 4; hold.ts exports fitMasks, no line): corp/ 3,406, walk/ 1,062, src/ai 19,419
  // Then + 15 (ai-x04c-net-guards from main, the X-04b red team's 2 and 3: legalOrUnknown notes a non-illegal throw and
  // keeps today's answer; the noLegal count and its comment): merged in with beta 6fb8851 after ai-runner-w1 commit 4): corp/ 3,406, walk/ 1,062, src/ai 19,434
  // Then + 69, corp/ + 3 (R-C1 S, ai-runner-s-subtext, merged in with beta fbff88e after ai-runner-w1 commit 5; its ledger on beta:
  // Then + 55 (ai-runner-s-subtext, the move: runs.ts's price chosen from the facts, SUB_ROWS (40 rows, each with the
  // labels it was written for and its facts key; the regex chain's 36 patterns carried their keys in the text) and the
  // three Corp-side text sets they key on, less SUB_RULES, rulesFor, trashZone, NEXT and CHOSEN_DAMAGE; subroutineDamage
  // and subroutineTags on the facts; onlyEndsTheRun for the two Banner literals): src/ai 18,414
  // Then + 3 (ai-runner-s-subtext, rez.ts hasEndTheRun on the facts, labelEndsRun, with the Corp side's OK): corp/ 4,255, src/ai 18,417
  // Then + 2 (ai-runner-s-subtext, F4: damage behind "unless pays M" below M and behind "unless jacks out", chosen; rules 1.16.11b, 10.4.4): src/ai 18,419
  // Then + 3 (ai-runner-s-subtext, R-11: botulusBreaks asks canBreakSubroutinesWith, none on Semak-samun; rules 1.2.2, 9.8.5): src/ai 18,422
  // Then + 4 (ai-runner-s-subtext, R-10c: the borrowing ice in the price signature, subroutineCost, knownSubroutineCost and subroutineBlocks take the host; Mycoweb leaves itself out): src/ai 18,426
  // Then + 2 (ai-runner-s-subtext, R-24: runBypasses takes the first mode that applies and fits; the walk's loop, each such mode its own option, same lines): src/ai 18,428
  // here the R-24 loop is walk/traversal.ts's, the same logic, + 0 there): corp/ 3,409, walk/ 1,062, src/ai 19,503
  // Then + 46 (ai-runner-w2 commit 0(a), the Corp side's M5: the shared gathering read by the Runner's reading through the
  // port walk/gathering.ts (41 lines), which corp/hold.ts fills (+ 4: its import and registration); a port, not a move, as
  // the gathering reads valuation values the walk/ rule bars): corp/ 3,413, walk/ 1,103, src/ai 19,549
  // Then + 101 (ai-runner-w2 commit 0, the caller-kind table, plan Part P3a: runner/callers.ts 65, and + 36 for the
  // pricing frame's `caller` (pricing.ts), the agent's kind, rankings and caller frame (runnerAI.ts) and the construction
  // sites' kinds (runnerReply.ts, search.ts)): corp/ 3,413, walk/ 1,103, src/ai 19,650
  // Then + 57 (ai-runner-w2 commit 1: Attini's no-spend at threat 3 (R-141), Diviner's share with the bounced cards
  // (R-142), the real pool under the lock (W1 review R1), lender views from the facts (R-138), one approach-toll collector
  // walk/tolls.ts (R-139) and the fit-mask guard): corp/ 3,410, walk/ 1,144, src/ai 19,707
  // Then + 640 (ai-runner-w2 commit 2, the readers, brief rc1-w2-readers-move.md rev 1: runner/read.ts 226 (readers 1,
  // 4 and 5 on the walk: runWorth, bestServer, entryCost, the playout's run term), runner/inRun.ts 126 (readers 2 and 3:
  // the run's next step, the prompt step, the run term runRest with M1's bounded prompt walk), the ports runnerPorts.ts 27
  // and runner/ports.ts 10 (prompts.ts and the card entries reach the readers without a load cycle); the readers' callers
  // and the fenced path's R-140 comments: runnerAI.ts + 40, prompts.ts + 37 (S4a's walk term in scoreOutcome, the
  // walk path's hooks), systemGateway.ts + 37 (reader 6, Tāo's swap), walkWorth.ts + 35 (EndParts, the card that leaves
  // priced at its end-board counters), runs.ts + 26, runLine.ts + 25, turnPlanner.ts + 25 (positionKey's Runner fields),
  // callers.ts + 16 (B+), core.ts + 8, liberation.ts + 1, run.ts + 1): corp/ 3,410, walk/ 1,144, src/ai 20,347
  // Then - 22 (ai-runner-w2 commit 3, C3: W1's bestRun deleted, unread in play since reader 1's bestServer and its
  // ceiling (S6), its test re-pointed; the fence and D2's tests live in tests/): corp/ 3,410, walk/ 1,144, src/ai 20,325
  // Then - 82 (bar 4(b): S6's server-order bound, its ceiling and the caller rows' k deleted, the ceiling below a run's
  // worth on 3 of 330 deals; walkView's oddCost reads the stack for an empty grip): corp/ 3,410, walk/ 1,144, src/ai 20,243
  // Then + 4 (bar 6: the walk's first state in a run under way reads the engine's trashAtRunEnd, so Mayfly used once
  // costs no second trash, corp/hold.ts runMayfly): corp/ 3,414, walk/ 1,144, src/ai 20,247
  // Then + 61 (bar 6, the Runner rework ruling 22:08Z: the end board prices the draw-back at the line's clicks, at most
  // the stack, and a kept counter without this encounter's boosts, runner/walkWorth.ts; an in-run answer's card lost by
  // chance is priced by the walk's damage mark, prompts.ts walkDamage and walkStepTerms, inRun.ts rest's `lost`,
  // walkWorth.ts damageMark): corp/ 3,414, walk/ 1,144, src/ai 20,308
  // Then + 62 (ai-f136-dead-purge, merged from beta 97db520 into ai-runner-w2: the Corp's pass in a dead purge's intake
  // place, corp/candidates.ts +59 (plannerIntake's pass, purgeLive, purgePass with moneyClick and passRank), corpAI.ts +3
  // (the wiring), diagnostics.ts's two tallies on their lines, turnPlanner.ts dominated exported): corp/ 3,473, walk/ 1,144, src/ai 20,370
  // Then + 9 (bar 9, the Runner rework ruling 2026-11-30 00:14Z: a run worth no more than its click is not offered,
  // runner/read.ts rankRuns; the walk's breach-or-jack tie goes to the breach, runner/runLine.ts): corp/ 3,473, walk/ 1,144, src/ai 20,379
  // Then + 16 (the ruling of 2026-11-30 02:11Z: Knickknack O'Brian's run-begin trash has one owner, the run's line held
  // when the run is picked, runner/inRun.ts holdRunLine and runner/core.ts; the translator's trash step answers only its
  // own card's prompt, runner/walkTranslate.ts): corp/ 3,473, walk/ 1,144, src/ai 20,395
  // Then + 26 (the ruling of 2026-11-30 03:40Z, the slow-decision blocker: one question's memos, the end boards' worths
  // shared by the search and the line pass, the breach's worth by its fields, and no second search beside the line pass
  // outside the frame checks, runner/runLine.ts askRun and runner/walkWorth.ts endParts; play identical):
  // corp/ 3,473, walk/ 1,144, src/ai 20,421
  // Then + 21 (the review of 4aa072e, R1 and S1. R1, bar 4(c): S-Dobrado's bypass falls on the first ice encountered;
  // with the outermost ice unrezzed and the Corp able to rez it, the walk's first-ice uses move down one,
  // runner/walkView.ts plannedFirstIce, and D4's rez policy is named once, runner/walkWorth.ts corpCanRez. S1: reader 3's
  // run-price hooks are a flag on their card entries, cards/types.ts runPriceAnswer, in place of prompts.ts's code list):
  // corp/ 3,473, walk/ 1,144, src/ai 20,442
  // Then + 107 (R-C1 V3, brief rev 1 S2 to S4, the walk's purse only: runs.ts purseSpend (the payer, spendCredits' order),
  // accessTag (the tag at the access's clicks), purseTrash and purseTrashes (one purse spent once over the root, steal taxes
  // first), trashNetNoPurse (the fenced path as it was), serverWorth's root loop; walkWorth.ts the purse's fund): corp/ 3,473, walk/ 1,144, src/ai 20,549
  // Then + 15 (V3, the run-event purse, ruling 2026-11-30 07:28Z: runnerAI.ts paidBoard, a run event's run asked with its
  // cost paid, the walk's readers only; walkWorth.ts the success credits in the access's pool): corp/ 3,473, walk/ 1,144, src/ai 20,564
  // Then + 150 (R-C1 CP1 fix round, brief rc1-cp1-fix-round.md rev 2b: F1 the toll step fits what the toll does,
  // walkTranslate.ts; F2 the walk's start at the server, traversal.ts fromServer and walkView.ts; F3 the playout takes the
  // cards' spend off them, runner/read.ts, with the one run-credit card filter moved to walk/runCredits.ts (corp/hold.ts + 1,
  // its import); F4 the memo keys, runLine.ts and walkWorth.ts; F5 runnerAI.ts paidBoard; F6 inRun.ts inRunOptions):
  // corp/ 3,474, walk/ 1,170, src/ai 20,714; +7 for paidBoard's stack (the bar 2 pair's value loops): 20,721
  // R-C1 CP2 V8 (a known unrezzed ice walked as its card): walk/ + 24 (SearchIce.corpMay and the Corp's rez choice at its
  // approach, traversal.ts corpMayRez, beside the S path left as it was; the line step 'rez'), runner/ + 14 (walkView.ts's
  // gathering of the known ice, its fit read rezzed, Tread Lightly's planned increase; walkWorth.ts's outside price for
  // the unknown ice only; rev 1: the ice rezzed on the end board and the boards after it, read.ts and walkWorth.ts
  // rezzedOn, and the Corp's credits priced on every end, EndParts.corpMoney): corp/ 3,474, walk/ 1,194, src/ai 20,793
  // Then - 348 (untangle U1c commit 2, brief u1c-reply-reads-walk.md rev 1 item 2: the fenced path deleted, runScore,
  // runShortfall, runCreditSpend, windowDerez, bypassSkips, fencedRunCredits, the Manegarm block, the five run-price hooks,
  // the planner's runWorth and runCredits ports, the caller table and its dispatch) and - 69 (U1c commit 2b, rev 1 item 6:
  // the caller kind, runner/callers.ts and its frame field, option and frames; commit 3 parked, tracker L-47), merged
  // after V8: corp/ 3,474, walk/ 1,194, src/ai 20,376; then + 99 with ai-runner-cp2-speed (below): 20,475
  // Then + 99 (ai-runner-cp2-speed, brief rc1-cp2-speed-f143-f144.md, ruling 2026-11-30 14:45Z: F143 A the breach-only
  // question's key, B its answers by the whole walk input, C the labels keyed by their price total with the dyadic guard;
  // runner/runLine.ts only): src/ai 20,892
  // R-C1 CP2 R-146 (ai-runner-cp2-r146, ai-untangle-u1d): runner/cardCredits.ts, the one owner of which card a run's card credits come off
  // and their worth (+114), its readers (+20: walkWorth.ts endParts and the purse, runs.ts purseSpend, read.ts) and, by
  // review R3, walk/runCredits.ts isStealthCard (walk/ + 2, the one Stealth test): walk/ 1,196, src/ai 20,612 (runs.ts runStealthCredits reads it too)
  // Then + 130 (untangle U1d commit 1, brief u1d-reply-budget.md rev 1 item 2: the reply budget, runnerReply.ts ReplyBudget,
  // its line, ask and result types and today's policy replyBudget, replySampled's values and work; turnPlanner.ts playLine
  // split from playout and replyRounds, the planner's lines valued from the budget's samples): src/ai 20,742
  // Then - 38 (U1d commit 2, rev 0 item 2: the dead second round deleted, turnPlanner.ts contenders, REPLY.extra,
  // REPLY.contendGap, plan.replyContenders and its sideOff entry, diagnostics' onClose): src/ai 20,704
  // Then + 31 (U1d commit 3, rev 1 item 1, F138: turnPlanner.ts redealOf, the line's unseen draws, carried by the reply
  // call; runnerReply.ts guessHidden deals them from the top of R&D after its one shuffle): src/ai 20,735
  // Then + 6 (R-C1 CP2 I83, the coordinators' ruling 11-30 condition 3: plan.runnerDebts.hqRepeat, the off switch of the
  // HQ re-run discount kept as an L-48 debt, synergy.ts; the three I83 commits before it fit under the cap): src/ai 20,741
  // Then + 2 (I83 review fix, Corp C1 / R-C1 R1: prompts.ts Peer Review reads certainHandCards, its import and comment): src/ai 20,743
  // Then + 156, corp/ + 27, walk/ + 21 (untangle U1w, brief u1w-work-cap.md rev 2; commit 1 + 150: the work meter's
  // counters, evaluate.ts evalCalls and walk/traversal.ts walkWork with its charge-back helpers; the cross-question memos'
  // charge-backs, corp/hold.ts turnAnswers and entries, reachAnswers, runAnswers, runner/runLine.ts breachAnswers and the
  // worth count; turnPlanner.ts decisionWork, WORK_UNIT, PLANNER.workCap, replyRounds' stop and the capped scoring;
  // runnerReply.ts the sample-major budget, its `over` and replySampled's stop; diagnostics onWork and planner.capped.
  // Commit 2 + 6: the cap's figure, and the meter counted in whole thirds; the branch's ledger had put one of these on
  // F148, which adds no line): corp/ 3,501, walk/ 1,217, src/ai 20,899
  // U3-del (ai-untangle-u3del), merged over U1d and R-146:
  // Then - 103, corp/ - 4 (untangle U3-del commit 1, brief u3-quiet-overrides-deleted.md rev 1, Jeff 2026-11-30 16:34Z:
  // the money step Q6 deleted, incomeLine.ts 96 with agendaStep, core.ts's call and comments, the money tally): corp/
  // 3,470, walk/ 1,194, src/ai 20,372
  // Then - 2, corp/ - 4 (U3-del commit 2: plan.tagFirst deleted, core.ts's trash, candidates.ts's mark, agent.ts's field,
  // the switch; its record joins DELETED_ON): corp/ 3,466, walk/ 1,194, src/ai 20,370
  // Then 0 (U3-del commit 3: lineAsk's post-pick veto off, scoreInTwoPick's veto flag; place()'s filter keeps the credit
  // path, so only the playout tally q5Vetoes goes)
  // Then + 103, corp/ + 4 (commit 1 reverted: bar 2 failed at g10, -2.0 ± 0.94 combined; the Corp coordinator 23:07Z:
  // moneyPick stays as a debt on tracker L-48, the Corp's credit price F140): corp/ 3,470, walk/ 1,194, src/ai 20,473
  // Then + 8, corp/ + 1 (the debt's off switch, plan.corpDebts.moneyStep, RULE-NUMBERS-SWITCHES: its declaration and core.ts's
  // plan import): corp/ 3,471, walk/ 1,194, src/ai 20,481
  // Merged over beta f52a1f4 (U1d, R-146): U3-del's net is corp/ - 3, src/ai + 6: corp/ 3,471, walk/ 1,196, src/ai 20,741
  // Merged again over beta a2f83ad (R-C1 CP2 I83): corp/ 3,471, walk/ 1,196, src/ai 20,749 (U3-del's net: corp/ - 3, src/ai + 6)
  // Then + 2, corp/ + 3 (commit 2 reverted as a debt, the Corp coordinator 2026-12-01 02:07Z: plan.corpDebts.tagFirst, core.ts's
  // trash, candidates.ts's mark, agent.ts's field): corp/ 3,474, walk/ 1,196, src/ai 20,751
  // Merged over beta 85a7c3a (U1w): corp/ 3,501, walk/ 1,217, src/ai 20,907 (U3-del's net with tagFirst kept as a debt: corp/ 0, src/ai + 8)
  // Then - 154 (ai-runner-cp2-overrides, R-C1 CP2 O, brief rc1-cp2-o-overrides.md rev 1b: runner/run.ts - 149, runAction's
  // encounter code deleted at 0 fires (B1); the card entries - 9 (Zahya, Sourdough, Tāo, Mary, Read-Write Share, Baker
  // overrides out), terms.ts - 2, prompts.ts - 1; cards/types.ts + 3 (playsHosted), inRun.ts + 2 (the server's continue),
  // runnerAI.ts + 2 (the floor's and the shuffle's notes)), merged after I83 and U1w: src/ai 20,745
  // Then + 10 (O rev 1c, RULE-NUMBERS-SWITCHES: five more keys in I83's plan.runnerDebts, the kept debts' off switches,
  // synergy.ts + 7 in its one declaration; their reads in prompts.ts, cards/systemGateway.ts, cards/vantagePoint.ts + 3): src/ai 20,755
  // Then + 54 (O review R1: prompts.ts's greedyDiscard, the Runner's discard past the chain's 200-answer cap built one card
  // at a time, with choose() and the named ANSWER_CAP): src/ai 20,809
  // Merged over beta 158a0c6 (U3-del, its net with tagFirst kept as a debt: corp/ 0, src/ai + 8): corp/ 3,501, walk/ 1,217, src/ai 20,817
  // Then + 145 (ai-runner-cp2-f1-traps, R-C1 CP2 F1, R-181, brief rc1-cp2-f1-central-traps.md rev 1: runs.ts' one trap price
  // trapCost, centralTraps, sureHqTraps, hqKnown, extraAccessWorth and the rezzed root branch; effectValues.ts' accessHit by
  // zone; Mary's and Rotary's answers on extraAccessWorth): src/ai 20,962
  // Then + 5, corp/ + 5 (F146 form A, brief f146-hold-question-speed.md: hold.ts turnQuestion asks the rig's bypass modes
  // once and builds no per-set board without one; turnQuestion exported for its test), + 2, corp/ + 2 (F146 commit 2, audit
  // AI-U3DEL-FIRST-VETO-WORK: core.ts playoutLine.first passes veto false, its comment), merged over beta's R-C1 CP2:
  // corp/ 3,508, walk/ 1,217, src/ai 20,969
  // Untangle U-M commit 1 (ai-untangle-umirror, the 10 quiet mirror rules deleted: prompts.ts's 7 blocks and LIB_INSTALLERS,
  // cardRules.ts's overAdvance and trapAdvanceCap, the perfectRecallTarget port, synergy.ts's dividends switch): corp/ 3,480 (- 21), src/ai 20,737 (- 80)
  // Untangle U-M commit 2 (placement proposals kept, B0/B4; the veto, B2; B9; assetLine and the unread reasons): corp/ 3,464 (- 16), src/ai 20,721 (- 16)
  // Untangle U-M commit 3 (assetCover, B7, with its ripple: the asset line kind, place's asset branches, pairWith, the
  // assetCover and playoutLine asset diagnostics): corp/ 3,395 (- 69), src/ai 20,649 (- 72)
  // Untangle U-M commit 4 (A3 on the Runner's side only; C1 isPettyCash, C4 advancesAsIce): corp/ 3,387 (- 8), src/ai 20,645 (- 4)
  // Untangle U-M commit 5 (prompts: D7's free install port chain, freeInstallTarget to place's free path; D10 with
  // safeAgendaRemote; D12's Corp discard; D6 and D20 kept as debts with their switches): corp/ 3,314 (- 73), src/ai 20,545 (- 100)
  // Untangle U-M commit 6 (E1, F156: incomeLine.ts protectsAgenda, moneyPick's second guard): corp/ 3,314, src/ai 20,559 (+ 14)
  // Untangle U-M commit 7 (the audit's S4s: stale veto comments, one comment a line longer): src/ai 20,560 (+ 1)
  // Merged over beta 502c98d2 (R-C1 CP2 on main, F146; core.ts playoutLine.first's veto argument and its comment gone with
  // the veto, a 1-line comment): corp/ 3,319, walk/ 1,217, src/ai 20,710
  // Untangle U-M fail split (commit 2 a culprit: B0/B4, B2, B9 kept as the L-48 debt plan.corpDebts.placementRules): corp/ 3,329 (+ 10), src/ai 20,726 (+ 16)
  // B7 back as the L-48 debt plan.corpDebts.assetCover (U-M commit 3 reverted, gated on the switch; synergy.ts + 4):
  // corp/ 3,389 (+ 70), src/ai 20,786 (+ 76)
  // Merged into the build branch over the fail split's placementRules (b0942a13), both debts on: corp/ 3,399, src/ai 20,802
  // Then + 16 (ai-runner-rc2-part1, R-C2 Part 1 brief rev 1: 1a and 1c net 0 after trims; 1d - 3, the A16 AirbladeX answer
  // deleted, the hooks' counters left to countersWorth and two seam readers adding them; 1e + 18, turnPlanner.ts playLine's
  // backtrack at a second run, R-179; 1 more measured after the merge), merged over beta 4bde581 (U-M): src/ai 20,818
  // Then + 4 (ai-runner-rc2-part2a step 0, prompts.ts: the server prompt answered with the play's click given back): 20,822
  // Then + 55 (ai-runner-rc2-part2a, runnerAI.ts onBoard and read.ts runRow/bestLine/rankRunRows: a run row on the board's
  // scale, with spendCost and runCard gone from the three event rows): 20,877
  // Then + 90 (ai-untangle-u5-v1 commit 1: src/ai/hiddenPool.ts, the one hidden-card pool, + 140 with its rules comment;
  // unseenCorpPool, hiddenCardOddsOf, unseenTraps' own list, remoteAgendaOdds' and unseenIcePool's lists deleted): src/ai 20,967
  // Then + 33 (ai-untangle-u5-v1 commit 2: agendaOdds less the marks with its viewer, accessWorth by zone and viewer): src/ai 21,000
  // Then + 7 (ai-untangle-u5-v1 commit 3: agendaOdds' Corp branch reads the Corp's own pool): src/ai 21,007
  // Then + 29 (ai-untangle-u5-v1 commit 4: unseenAgendas and hqAgendaWorth, the Runner view's central reads from the pool): src/ai 21,036
  // Then - 26 (ai-untangle-u5-v1 commit 5: arm Ab, agendaOdds over the pool alone, countAgendaOdds and plan.unseenOdds deleted): src/ai 21,010
  // Then - 47 (ai-runner-rc2-part3, F1-F3: needsBiggerHand, trapDamageMax and the big-hand draw; the nudge's Runner econ,
  // operations and damage answers; Jeff's Sourdough rules A5 and A15 with their switches): 20,963
  // Then - 132 (ai-runner-rc2-part3, F4: saving up for a run, savingFor, saveUpTarget and its five terms, read.ts shortfall,
  // runLine.ts's breach-only path with its answers, F143 A and B): 20,831
  // Then + 9 (ai-corp-f158-redirect-rez, F158/#82: decideRez, leoGain and perfectRecallTarget read the run's destination,
  // runDestination in core; rezCandidates offers the destination's root): corp/ 3,403 (+ 7), src/ai 20,840
  // Then - 219 (ai-runner-rc2-part3, F5: the tag-removal flats and the whole move nudge, nudge, moveFeatures, COUNTERS,
  // tuning.synergy and .counter, MAX_NUDGE, the opponent profile, opponentLean, logNudge and setSynergyDebug): 20,621
  // Then + 11 (ai-runner-rc2-part3, F5 rev: the tag-removal flats back as the L-48 debt plan.runnerDebts.tag): 20,632
  // Then - 6 (ai-runner-rc2-part3-f6, F6: the dig check and digForBreakers, digDraw and digStackFloor deleted;
  // digValue's Runner half kept as the L-48 debt plan.runnerDebts.dig): 20,626
  // Then + 73 (ai-untangle-u8-entries, U8: the run stoppers as card entries, play-identical; CardAI.stopper's types + 31,
  // seven entries + 19, corp/rez.ts + 23 for STOPPER_POLICY, counterStopFires and redirectMade in place of the five
  // card-coded branches): corp/ 3,426, src/ai 20,699
  // Then + 4 (ai-runner-rc2-part4b, R-184: the Runner's planner read of `dominated` kept as the L-48 debt
  // plan.runnerDebts.dominated, its switch at both turnPlanner.ts sites and its line in synergy.ts): 20,703
  // Then + 31 (ai-corp-f171a-stopper-cost, F171a: a run stopper's answer at runLoss 0 priced on its paid board,
  // prompts.ts stopperPaidScore + 21 with its counter, scoredAnswer + 3; no line deleted, a new reader of existing owners): 20,734
  // Then + 192 (ai-untangle-u7b, merged in ai-untangle-cleanup-retry: rezModel.ts rezReading, the walk's reading at a rez
  // window with no unrezzed ice further in, beside today's reading, which stays as the fallback until tracker F168 joins
  // the two; inRun.ts rezLine and its port) and - 4 (ai-untangle-u9-f139: scoringRemote moved from corp/lines.ts to
  // board.ts, the one owner of the scoring remote; mainRemote deleted): corp/ 3,413 (- 13), src/ai 20,922
  // Then + 12 (ai-runner-r204, R-204: walkWorth.ts successRiders read on every successful end, a noBreach or noSteal
  // end's too, and runRestWorth's 'none' line in runs.ts): 20,934
  // Then + 56 (ai-runner-rd-3a c1+c2, R-206 and R-210: taoWeights split from taoSwap so the floor is testable, + 8, the
  // dead RunOptions.shred/.baker fields - 4; walk/hosts.ts rigHostsOf + 31, the traversal's `taken` helper and its
  // WalkBoard.rigHosts field (rule 1.13.13: a trashed host takes its hosted cards) + 17, walkView + 4): walk 1,265, src/ai 20,990
  // Then c2b (Corp co-read C1): the rigHosts fact moved from walkView (- 4) into the shared gathering, corp/hold.ts
  // walkBoard (+ 4), so the Corp's hold reads it too: corp/ 3,417, src/ai unchanged
  // Then + 41 (ai-runner-rd-3a c3, R-174: the walk asked live at a card-begun run's run-begin prompt, walkView.ts the
  // `begin` entry and beginCard + 19, inRun.ts walkPromptStep asks and holds + 9, runLine.ts derezToCome + 7, a rig card's
  // first-ice use gone with the card (9.1.7): runs.ts + 1, corp/hold.ts firstIceOf + 4, traversal + 1): walk 1,266,
  // corp/ 3,421, src/ai 21,031
  // Then + 1 (ai-runner-rd-3a c4, R-171: scoreOutcome's run an answer begins + 8, the Alarm Clock entry's own answer
  // (A6) - 6, plannedFirstIce's clock branch - 1): 21,032
  // Then + 27 (ai-runner-rd-3a c5, R-180: Shred's first end as a walk fact, traversal.ts + 20 (WalkBoard.firstEnd,
  // WalkState.endUsed, ended's Corp choice with the run going on, the memo key, a later run not Shred's), walkView + 4,
  // runs.ts + 2, elevation.ts + 1): walk 1,286, src/ai 21,059
  // Then + 5 (ai-runner-rd-3a c5-corp, Corp co-read C2: the run under way's Shred fact moved into the shared gathering,
  // corp/hold.ts walkBoard + 5, walkView - 1; the traversal's always-ending cut not taken on an unused first end + 1):
  // walk 1,287, corp/ 3,426, src/ai 21,064
  // Then + 46 (ai-runner-rd-2f, R-D 3b, merged after rd-3a: B1 + 66, walkTranslate.ts a bypass step matched by its own
  // card's answer and mode, an offer the line does not take declined with its step kept (inRun.ts reads Translated.keep),
  // `paid` from the engine's payment record as the run ends; B3 - 26, runs.ts chainReactionBonus deleted (tracker R-203);
  // B2 + 6, walkWorth.ts successRiders prices Jailbreak's successDraws at cardRate, scoreMain's flat deleted): 21,110;
  // with beta's Alarm Clock bypass fix (- 6, merged in before rd-2f): 21,104
  // Then + 127 (ai-runner-rd-2b items 1-4, R-209: the winning steal at the game's worth; valueModel.ts stealWins and
  // stealWinWorth + 16; runs.ts + 111 for setSteals, unseenStealWorth, the breach's win chance (winFrac, rdWin, and
  // serverValueWin, its channel) and the hits and taxes a winning steal does not pay (winHit, winTax)): 21,231
  // Then + 31 (ai-runner-rd-2b item 6: walkWorth.ts + 25, a line's spends weighted by the share that does not win, and
  // the sure win; read.ts + 6, the won board the planner's playout ends on): 21,262
  // Then + 15 (ai-runner-rd-2b item 7, R-216: iceValues.ts laterTurns, the board later turns see, read by iceWorthOf): 21,277
  // Then + 7 (ai-runner-rd-2b review R1: runs.ts knownWins, a known central agenda's win only where its steal is payable): 21,284
  // Then + 107 (ai-runner-rd-2a, R-D 2a commits 1-2: accessSteal and unseenSteal, the steal's one owner, replacing stealNet,
  // taxedSteal and the `taxed` closure; accessAnswer, the access decision on the walk's owners; accessPurse and its port): 21,391
  // Then + 19 (ai-runner-rd-2a commit 3: BreachRest.noSteal, an end that cannot steal or trash priced by what the access
  // does, replacing endParts' riders-only noSteal branch): 21,410
  // Then + 9 (ai-runner-rd-2a: accessFires, the lockstep's counters of what fired in one decision, on only in its script): 21,419
  // Then + 6 (ai-runner-rd-2a, bar 1's time read: unseenSteal reads the board's steal cost once, not per pool agenda): 21,425
  // Then + 13 (ai-runner-rd-2a, after rd-2b: the winning steal folded into the steal's owner, accessSteal's `wins` (no damage,
  // a payable cost at no price) replacing winHit and winTax; unseenSteal prices the pool's own worths where one wins),
  // and the lockstep's `unseen` fire: 21,439
  // Then + 6 (ai-runner-rd-2c: 2c-1, see the commit): 21,445
  // Then + 6 (ai-runner-rd-2c: 2c-1, see the commit): 21,451
  // Then + 8 (ai-runner-rd-2g c0, red team S2: breachedServer, the access answer on the server the run breaches, and its
  // lockstep fire): 21,459
  // Then + 17 (ai-runner-rd-2g, R-225: trashedWorth, the trash of an accessed card priced by the owner of its zone, and the
  // lockstep's `zone` fire): 21,476
  // Then + 86 (ai-runner-rd-2c-2 commit 1, R-211: the redirect at the approach, RunFacts.redirect and the walk's node
  // Traversal.arrive, forced and chosen, + 37 of them in walk/ (both coordinators' review: the Corp co-read K1-K4), the
  // destination carried to the end board, walkView's redirectOf): walk 1,324, src/ai 21,562
  // Then + 26 (ai-runner-rd-2c-2 commit 2: Baker's prompt asked at the node, walkView's `redirect` entry and redirectPrompt,
  // Traversal.fromRedirect (+ 5 in walk/), walkTranslate's redirect answer): walk 1,329, src/ai 21,588
  // Then + 8 (ai-runner-rd-2c-2 commit 3: breachedServer reads runDestination, its readers runRestWorth, accessCredits and
  // creditsAhead's toll): 21,596
  // Then + 296 (ai-runner-rd-2e, R-38/R-160: the Corp's run stoppers in the Runner's walk, walk/stoppers.ts and the walk's
  // node and one rerun after a stopper's end, + 180 in src/ai/walk (both coordinators); the end board's corpLoss, the
  // after-board's stopsOn, priceServer's failed-run zero deleted, the lockstep's `stopper`, `failed`, `rerun` fires): 21,772 (counted on 62ac046)
  // Then - 35 (ai-runner-rd-2e, red team S4 and the Corp coordinator's ruling 2026-12-03: Tāo's swap reads the walk's worth,
  // runner/read.ts entryCost, its port and taoWeights with the taoFloor debt deleted): 21,737 (on 62ac046)
  // Then the merge of beta's 2c-2 (R-211) into ai-runner-rd-2e: 2e's stoppers read no redirected run (`dest`), the rerun
  // clears `dest`, the end key and the after-board's records carry both: walk 1,510, src/ai 21,859
  // Then + 2 (ai-runner-rd-2e: the lockstep's `tao` fire in taoSwap, the coordinator's bar 1 rerun; runFire's doc): 21,861
  // Then + 69 (ai-runner-rd-2d item 1, R-33a: Alarm Clock's turn-start run in the Corp's next-turn walk; corp/hold.ts + 22,
  // turnStartOf (the gathering, gated to a turn not yet begun) and walkNeed's split with the free run; walk/traversal.ts
  // + 36, WalkBoard.turnStart, WalkState startRun and owed, fromTurnStart, firstUses, the owed gain and startsTurn; the
  // entry's holdFacts.turnStartRun and its type + 8; 3 already on beta; merged after 2c-2 and 2e): walk 1,546, corp/ 3,448, src/ai 21,930
  // Then + 3 (ai-runner-rd-cp-fix A, R-239: the free-action cut on scoreMain's card-begun run returns): src/ai 21,933
  // Then + 18 (ai-runner-rd-cp-fix C, F162/F194: checkSwitch's part check, DELETED_PARTS, switchKey; planWith's bare
  // object switch sets every part): src/ai 21,951
  // Then + 42 (ai-runner-rd-cp-fix B, AI-RD2B-ARCHIVES-WIN-SET: stealSet, the steal set's one owner with its order search,
  // setSteals folded in; serverWorth's Archives branch reads it): src/ai 21,993
  // Then - 12 (ai-runner-rd-cp-fix E, the joint hunt's finding 1: plainRun, NOT_RUN_FACTS and SearchTarget.rerun deleted, the
  // rerun after any stopper's end drops the first run's facts; SearchTarget.rezTax): walk 1,543, src/ai 21,981
  // Then + 117 (ai-corp-f173-win-steal commit 1, F173: src/ai/corp + 106, nearly all corp/pools.ts, for the set form of a
  // winning access (stealPrice, fixedAgendas, accessPool, setMean, setLoss, certainWin) and the certain win as the lost
  // game, with leoGain's winning root set in corp/rez.ts; rezModel.ts + 11 for gotIn's): src/ai/corp 3,554, src/ai 22,047
  // Then the merge of beta 3dbb8e6 (2c-2, 2e, 2d) into ai-corp-f173-win-steal: corp/ counted 3,557 on the merged tree
  // Then + 4 (ai-corp-f173-win-steal, review R1: decideRez's tie at the lost game rezzes, corp/rez.ts): corp/ 3,561, src/ai 22,051
  // Then the merge of ai-corp-f173-win-steal (7c710668, + 121 in src/ai) onto beta after ai-runner-rd-cp-fix: corp/ 3,561, src/ai 22,102
  // Then + 1 (ai-corp-cp-fix item 3: certainWin reads the steal set through runs.ts stealSet): corp/ 3,562, src/ai 22,103
  // Then + 65 (ai-runner-rd-part5, R-193 second half: walkWorth.ts EndParts.payoff, successGain and cardSucceeded with their
  // docs; read.ts RunRow's gain/from/payoff and runOutcome's success end board; runnerAI.ts onBoard's gained board (gainedOn);
  // runs.ts successTake and successFrom; runCreditsSlide deleted; merged after cp-fix): src/ai 22,046
  // Then the merge of beta b141a73b (F173, corp-cp-fix item 3) into ai-runner-rd-part5: src/ai 22,103 + 65 = 22,168
  // Then + 32 / + 61 (ai-corp-cp-fix item 1, F195: corp/rez.ts leoUse with leoGain's restOfTurn gate and leoEnd; rezModel.ts
  // rezEndPorts, rezEndBoard, RezReading.stopper and the end board's LEO in branch): corp/ 3,594, src/ai 22,229 after the beta 9c8e051 merge
  // Then + 9 (ai-corp-cp-fix item 2, F196: winNow.ts bestScoreLine's leavesNaked drop rule and its imports): src/ai 22,238 (after the merge of beta 9c8e051, R-D Part 5)
  it('keeps src/ai/corp at or under 3,594 lines, src/ai/walk at or under 1,546 and src/ai at or under 22,238 (Stage C hand-off, ai-corp-honest-order, ai-value-time, ai-playout-lines, ai-honest-runner-view, ai-honest-corp-decision, ai-value-owners, ai-corp-rd-memory, ai-value-b1, ai-value-b2, ai-hold-reentry, ai-value-b3, ai-tag-loss-time, ai-value-b6, ai-threat-delete, ai-breaker-guard-key, ai-tag-loss-bp, ai-hold-facts, ai-hold-walk, ai-flood-bound, ai-hold-retry, ai-winnow-reach, ai-hold-stealth, ai-rez-keep, ai-runner-money, ai-run-answers, ai-hold-audit-fixes, ai-rez-set, ai-hold-inputs, ai-rez-fixes, ai-placement-wiring, ai-foaf-click-money, ai-runner-facts, ai-runner-core, ai-runner-run, ai-runner-trash-owner, ai-runner-last-credits-fix, ai-runner-prompt-view, ai-cache-keys, ai-pricing-frames, ai-runner-hidden-zones, ai-b4a-knowledge-fix, ai-tag-clock-input, ai-punisher-field, ai-deck-arrivals, ai-value-b5-retime, ai-speed-pass, ai-runner-rb-fixes, ai-runner-w0, ai-x04b-legal-answers, ai-runner-w0b, ai-x04c-net-guards, ai-runner-s-subtext, ai-runner-w1, ai-runner-w2, ai-f136-dead-purge, ai-runner-v3, ai-runner-cp1-fixes, ai-runner-cp2-v8, ai-runner-cp2-speed, ai-untangle-u1c, ai-runner-cp2-r146, ai-untangle-u1d, ai-runner-cp2-i83, ai-untangle-u1w, ai-runner-cp2-f1-traps, ai-f146-hold-speed, ai-untangle-umirror, ai-runner-rc2-part1, ai-runner-rc2-part2a, ai-untangle-u5-v1, ai-runner-rc2-part3, ai-corp-f158-redirect-rez, ai-untangle-u8-entries, ai-runner-rc2-part4b, ai-corp-f171a-stopper-cost, ai-untangle-u7b, ai-untangle-u9-f139, ai-runner-r204, ai-runner-rd-3a, ai-runner-rd-2f, ai-runner-rd-2b, ai-runner-rd-2a, ai-runner-rd-2g, ai-runner-rd-2c-2, ai-runner-rd-2e, ai-runner-rd-2d, ai-runner-rd-cp-fix, ai-corp-f173-win-steal, ai-corp-cp-fix, ai-runner-rd-part5)', () => {
    // One constant per cap, read by both checks (audit 2026-11-27 item 3: the slack check had kept an older number)
    const CORP_CAP = 3594;
    const WALK_CAP = 1546;
    const AI_CAP = 22238;
    const corp = aiFiles().filter(f => f.replace(/\\/g, '/').startsWith('corp/')).reduce((n, f) => n + lines(f), 0);
    expect(corp).toBeLessThanOrEqual(CORP_CAP);
    // The walk's own cap (R-C1 W1 commit 0, the Corp side's condition 3): a change there needs both coordinators' review
    const walk = aiFiles().filter(f => f.replace(/\\/g, '/').startsWith('walk/')).reduce((n, f) => n + lines(f), 0);
    expect(walk).toBeLessThanOrEqual(WALK_CAP);
    const all = aiFiles().reduce((n, f) => n + lines(f), 0);
    expect(all).toBeLessThanOrEqual(AI_CAP);
    // The caps are the counts (audit 2026-11-20 AI-LINE-CAP-SLACK, found row 99 c: + 24 lines once went in under a cap
    // with slack and no ledger line above). A cap more than SLACK lines over its count fails: lower it to the count and
    // add the ledger line, so the next growth is stated.
    const SLACK = 8;
    expect(CORP_CAP - corp).toBeLessThanOrEqual(SLACK);
    expect(WALK_CAP - walk).toBeLessThanOrEqual(SLACK);
    expect(AI_CAP - all).toBeLessThanOrEqual(SLACK);
  });
});
