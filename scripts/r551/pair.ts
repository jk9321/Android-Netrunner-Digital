/**
 * R-551's second test (r-d/r551/ruling-2.md): the same rule on the other Runner lists that hold the card. Groups of lists v the
 * open Corp lists, played by srcor (beta) on both sides and again with srcr's Runner. Measurement only, never merges.
 * A deal COUNTS (sel=1) by its opening board alone, read before either arm's first Runner play: turn 1, a full grip, and such a
 * card in it that beta's four plays leave out. Of the other deals every `rest`-th is played too (sel=0), for the total.
 * sets=<group>:<deals per Corp>,...; a group's lists take turns. A held-back group is a total only: its rows name no list.
 *   look=1: the classes only, no games.
 *   ARGS="from=84000000 rest=5 sets=hate:190,held:128,umbrella:96" SHARD=0/256 bun scripts/r551/pair.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '84000000')), rest = Number(arg('rest', '5')), max = Number(arg('max', '1000000'));
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool, value, diag, cards] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/valueModel', 'ai/diagnostics', 'ai/cards'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool, value, diag, cards };
}
const beta = await load('srcor'), next = await load('srcr');
const { core } = beta;
const pool = beta.pool.STANDARD_POOL_DECKS as any[], back = (d: any) => beta.pool.STANDARD_HELD_BACK.includes(d.id);
const GROUPS: Record<string, string[]> = { hate: ['std-i-love-hate'], held: ['std-khusyum', 'std-up-in-arms'], umbrella: ['std-umbrella-supremacy'] };
const corps = pool.filter(d => d.side === 'corp' && !back(d));
const fresh = () => { for (const T of [beta, next]) T.value.clearBuildTargets(); };
interface Deal { seed: number; group: string; runner: any; corp: any }
const sets = arg('sets', 'hate:1,held:1,umbrella:1').split(',').map(x => ({ group: x.split(':')[0], per: Number(x.split(':')[1]) }));
/** The groups' deals mixed in proportion, so that a part cut short takes the same share of each. */
const deals: Deal[] = sets
  .flatMap(({ group, per }, g) => Array.from({ length: per * corps.length }, (_, j) => {
    const lists = GROUPS[group].map(id => pool.find(d => d.id === id));
    return { at: (j + 0.5) / (per * corps.length), seed: from + g * 100000 + j, group, runner: lists[Math.floor(j / corps.length) % lists.length], corp: corps[j % corps.length] };
  }))
  .sort((a, b) => a.at - b.at || a.seed - b.seed);
if (deals.some(d => !d.runner)) throw new Error('a list is missing from the pool');
const start = ({ seed, corp, runner }: Deal) => ({ ...core.createInitialGameState(beta.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } });
const agent = (T: any, s: 'corp' | 'runner') => T.ai.createAgent(s, 'normal');
const perClick = (c: any) => next.cards.CARDS[c.cardCode]?.drawsPerClick === true;
let four: any[] | null = null;
beta.diag.installDiagnostics().onCandidates = (s: string, _v: number[], a: any[]) => { if (s === 'runner') four ??= a; };

/** The deal's class off its opening board: beta plays to the Runner's first main decision, then is asked on it. */
function counts(deal: Deal): boolean {
  fresh();
  const g = new beta.playout.GameRunner(start(deal), { corp: agent(beta, 'corp'), runner: agent(beta, 'runner') });
  const ready = (s: any) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !core.activePrompt(s) && core.actingSide(s) === 'runner' && core.getLegalActions(s, 'runner').some((a: any) => a.type === 'GAIN_CREDIT');
  for (let k = 0; k < 400 && !g.state.winner && !ready(g.state); k++) if (!g.step()) return false;
  const s = g.state;
  if (s.winner || s.runner.grip.length < s.runner.handSizeLimit || !s.runner.grip.some(perClick)) return false;
  four = null;
  const ids = new Set(s.runner.grip.filter(perClick).map((c: any) => c.instanceId));
  g.step();
  return !!four && !(four as any[]).some(a => a.type === 'PLAY_OPERATION_OR_EVENT' && ids.has(a.cardInstanceId));
}

function play(build: boolean, deal: Deal) {
  fresh();
  const g = new beta.playout.GameRunner(start(deal), { corp: agent(beta, 'corp'), runner: agent(build ? next : beta, 'runner') });
  const moves: string[] = [], ms = { corp: 0, runner: 0 }, by: Record<string, number> = {};
  let first = 0, slow = 0;
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state, t0 = performance.now();
    if (!g.step()) break;
    const took = performance.now() - t0, last: any = g.last;
    ms[last.player as 'corp' | 'runner'] += took;
    if (took > 10000) slow++;
    moves.push(JSON.stringify(last));
    if (last.player === 'runner' && last.type === 'PLAY_OPERATION_OR_EVENT') {
      const c = b.runner.grip.find((x: any) => x.instanceId === last.cardInstanceId);
      if (c && perClick(c)) { by[b.runner.clicks] = (by[b.runner.clicks] ?? 0) + 1; if (b.turnNumber === 1 && b.runner.clicks >= 4) first = 1; }
    }
  }
  const s = g.state;
  return { moves, out: { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, done: s.winner ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, first, by, cms: Math.round(ms.corp), rms: Math.round(ms.runner), slow } };
}

let seen = 0;
for (let i = shard; i < deals.length && seen < max; i += shards, seen++) {
  const deal = deals[i], row = { seed: deal.seed, set: deal.group, vs: deal.corp.id };
  try {
    const t0 = performance.now(), sel = counts(deal) ? 1 : 0, pre = Math.round(performance.now() - t0);
    if (arg('look', '') === '1' || (!sel && Math.floor(i / shards) % rest)) { console.log(JSON.stringify({ ...row, sel, pre })); continue; }
    const buildFirst = Math.floor(i / shards) % 2 === 1;
    const a = play(buildFirst, deal), z = play(!buildFirst, deal);
    const base = buildFirst ? z : a, rule = buildFirst ? a : z;
    console.log(JSON.stringify({ ...row, sel, pre, same: base.moves.join('|') === rule.moves.join('|') ? 1 : 0, base: base.out, rule: rule.out }));
  } catch (e) {
    console.log(JSON.stringify({ ...row, err: String(e).slice(0, 200) }));
  }
}
