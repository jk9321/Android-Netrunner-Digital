/**
 * R-D 3b count before the bar (red team adversarial/2026-12-02-rd-3b/findings.md S2, coordinator ruling 22:41Z): on a
 * scratch copy of src with one passive hook in runner/walkTranslate.ts translate (no value changes while the hook is
 * unset), plays deals Normal v Normal and counts, at the Runner's real in-run prompt decisions:
 *   bypass.*   prompts at an encountered ice with an answer that passes it (6.5.8), by the held line's step on that ice
 *              (none, break, the same card's bypass, another card's bypass), and encounters where 2+ cards offered one;
 *              with whether the Runner's answer passed and whether it took a bypass the line did not name
 *   paid.*     answers that end the run and pay credits (the engine's quote, paymentQuote) that walkTranslate's `paid`
 *              reads as unpaid (the run's own or an event host's credits, gone at the run's end, 10.6.3a), by the
 *              prompt's card, and whether the line held a "credits" toll step there
 * Pools: batch, nrdb (the g1 deal lists), ident (built: the two identity decks the red team named, Bypass Orris Bypass
 * and Baz Commits Tax Evasion, each against the 11 NRDB Corp decks, seeds 5001 + 10k). Sum: 3b-count-sum.mjs.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/rd/3b-count.ts -- POOL=batch,nrdb,ident
 *   ARGS="POOL=ident DEALS=5001" npx vite-node scripts/archive/runner-rework/rd/3b-count.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2).filter(x => x !== '--');
for (const kv of [...(process.env.ARGS ?? '').split(/\s+/), ...argv].filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb,ident').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));
const G = globalThis as any;

const FROM = '    const list = answers(state, legal);\n';
const TO = `${FROM}    (globalThis as any).__RD3b?.(state, at, list);\n`;

function makeTree(dir: string): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync('src', join(root, 'src'), { recursive: true });
  const f = join(root, 'src/ai/runner/walkTranslate.ts');
  const text = readFileSync(f, 'utf8');
  if (text.split(FROM).length !== 2) throw new Error('the hook does not match once');
  writeFileSync(f, text.replace(FROM, TO));
  return root;
}

async function main() {
  const dir = makeTree(resolve(process.env.TROOT ?? 'node_modules/.cache/rd-3b-count', String(shard)));
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const core = await m('core/index.ts');
  const ai = await m('ai/index.ts');
  const playout = await m('ai/playout.ts');
  const iceMod = await m('core/engine/ice.ts');
  const decks = await m('data/decks.ts');
  const { IDENTITY_TEST_DECKS } = await m('data/testDecks/identityDecks.ts');
  const { ALL_DECKS } = await import('../../../nsg-sample-decks');
  const { NRDB_TEST_DECKS } = await import('../../../nrdb-test-decks');
  const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS];
  const title = (code?: string) => (code ? core.getCardDefinition(code)?.title ?? code : '?');

  let src = '';
  let t: Record<string, any> = {};
  const inc = (k: string, n = 1) => (t[k] = (t[k] ?? 0) + n);
  const incMap = (k: string, sub: string, n = 1) => ((t[k] ??= {}), (t[k][sub] = (t[k][sub] ?? 0) + n));
  const ex = (k: string, o: any) => (t[k] ??= []).length < 8 && t[k].push(o);
  let real: any = null;
  let seen = new Set<string>();
  let offers = new Map<string, Set<string>>(); // encounter -> the cards that offered a bypass
  let pending: any = null; // the real decision's classification, read back with the Runner's answer

  G.__RD3b = (state: any, at: any, list: any[]) => {
    if (!real || state.turnNumber !== real.turnNumber || state.runsThisTurn.length !== real.runsThisTurn.length) return;
    const pr = core.activePrompt(state);
    const rpr = core.activePrompt(real);
    if (!pr || !rpr || pr.id !== rpr.id) return;
    const run = state.activeRun;
    const ice = iceMod.encounteredIce(state);
    const key = `${state.turnNumber}|${state.runsThisTurn.length}|${pr.id}|${ice?.instanceId ?? '-'}|${run?.encounter?.resolvingIndex ?? '-'}`;
    if (seen.has(key)) return;
    seen.add(key);
    const source = 'source' in pr ? pr.source : undefined;
    const rec: any = { key };
    // Bypass offers: an answer that passes the encountered ice
    const passing = list.filter(x => x.d.passed && !x.d.ended);
    if (ice && passing.length) {
      const enc = `${state.turnNumber}|${state.runsThisTurn.length}|${ice.instanceId}`;
      const set = offers.get(enc) ?? new Set<string>();
      set.add(source?.instanceId ?? '?');
      offers.set(enc, set);
      const rigIds: string[] = at.rig ?? [];
      const step = (at.line ?? []).find((s: any) => (s.kind === 'bypass' || s.kind === 'break') && s.ice === ice.instanceId);
      const runSrc = new Set([run?.eventCode, ...(run?.runEffects ?? []).map((e: any) => e.cardCode)].filter(Boolean));
      const same = step?.kind === 'bypass' && (step.card === 'run' ? runSrc.has(source?.cardCode) : rigIds[step.card] === source?.instanceId);
      const cls = !step ? 'none' : step.kind === 'break' ? 'break' : same ? 'bypassSame' : 'bypassOther';
      incMap('bypass.prompts', cls);
      rec.bypass = { cls, passIds: passing.map((x: any) => JSON.stringify(x.a)), card: title(source?.cardCode), ice: title(ice.cardCode), stepCard: step?.kind === 'bypass' ? (step.card === 'run' ? 'run' : title(core.findCardAnywhere(state, rigIds[step.card])?.cardCode)) : null, n: passing.length };
    }
    // Paid answers the board diff reads as unpaid
    for (const x of list) {
      if (!x.d.ended || x.d.paid) continue;
      const q = core.paymentQuote(state, x.a);
      if (!q || q.amount <= 0) continue;
      const credits = (at.line ?? []).some((s: any) => s.kind === 'toll' && s.answer === 'credits');
      incMap('paid.endedUnseen', `${title(source?.cardCode)}${credits ? ' (line: credits toll)' : ''}`);
      rec.paid = { a: JSON.stringify(x.a), card: title(source?.cardCode), credits, from: q.sources.filter((s: any) => s.auto > 0).map((s: any) => s.key) };
    }
    if (rec.bypass || rec.paid) pending = rec;
  };

  const wrapRunner = (inner: any) => ({
    side: 'runner',
    chooseAction(s: any) {
      real = s;
      pending = null;
      const a = inner.chooseAction(s);
      real = null;
      if (pending) {
        const p = pending;
        pending = null;
        const chose = JSON.stringify(a);
        if (p.bypass) {
          const took = p.bypass.passIds.includes(chose);
          incMap('bypass.answer', `${p.bypass.cls}:${took ? 'passed' : 'declined'}`);
          if (p.bypass.cls !== 'bypassSame' || p.bypass.n > 1) ex('bypass.ex', { src, T: s.turnNumber, ...p.bypass, passIds: undefined, took });
        }
        if (p.paid) {
          incMap('paid.answer', chose === p.paid.a ? 'tookPaid' : 'other');
          ex('paid.ex', { src, T: s.turnNumber, ...p.paid, took: chose === p.paid.a });
        }
      }
      return a;
    },
    chooseRez: (s: any, c: any) => inner.chooseRez?.(s, c),
    chooseOffTurn: (s: any) => inner.chooseOffTurn?.(s) ?? null,
  });

  const deal = (pool: string, d: { seed: number; corpDeck: string; runnerDeck: string }) => {
    src = `${pool}:${d.seed}`;
    t = {};
    seen = new Set();
    offers = new Map();
    const at0 = performance.now();
    const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
    const g = new playout.GameRunner(core.createInitialGameState(decks.deckGameSetup(d.seed, c, r)), { corp: ai.createAgent('corp', 'normal'), runner: wrapRunner(ai.createAgent('runner', 'normal')) });
    let n = 0;
    for (; n < MAX_STEPS && !g.state.winner; n++) if (!g.step()) break;
    for (const set of offers.values()) if (set.size >= 2) inc('bypass.multiCardEncounters');
    out({ k: 'src', src, runner: d.runnerDeck, steps: n, winner: g.state.winner ?? null, turns: g.state.turnNumber, ms: Math.round(performance.now() - at0), t });
  };

  const FILES: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };
  const list: { pool: string; d: any }[] = [];
  for (const pool of POOLS) {
    if (FILES[pool]) for (const d of JSON.parse(readFileSync(FILES[pool], 'utf8'))) list.push({ pool, d });
    if (pool === 'ident') {
      const corps = NRDB_TEST_DECKS.filter(x => x.side === 'corp').map(x => x.name);
      ['Bypass, Orris, Bypass', 'Baz Commits Tax Evasion'].forEach((runnerDeck, i) => corps.forEach((corpDeck, j) => list.push({ pool, d: { seed: 5001 + 10000 * i + 10 * j, corpDeck, runnerDeck } })));
    }
  }
  const mine = list.filter(x => !DEALS.length || DEALS.includes(String(x.d.seed)));
  for (let i = 0; i < mine.length; i++) {
    if (i % shards !== shard) continue;
    try {
      deal(mine[i].pool, mine[i].d);
    } catch (e) {
      out({ k: 'err', src, e: (e as Error).stack?.slice(0, 400) });
    }
  }
}

main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
