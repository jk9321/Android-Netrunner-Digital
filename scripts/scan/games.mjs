/**
 * The misplay scanner's game reader (scan.mjs ranks, replay.ts replays): every game of the given learn step files and
 * ai-batch deals.json, each with its end-state and alarm signals and the command that replays it. Paths are read from
 * the working tree when they exist, else from `ref` with `git show`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { READING } from './rules.mjs';

/**
 * @param {{ learn?: string[]; deals?: string[]; ref?: string }} opts
 * @returns {object[]} games: { source, file, sha?, step?, pair?, arm?, run?, corp, runner, seed, seconds, end?, signals, replay }
 */
export function readGames({ learn = [], deals = [], ref = 'origin/ai-batch-results' }) {
  const gitText = path => execFileSync('git', ['show', `${ref}:${path}`], { encoding: 'utf8', maxBuffer: 1 << 30 });
  const gitList = dir =>
    execFileSync('git', ['ls-tree', '--name-only', `${ref}:${dir}`], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const readJson = path => JSON.parse(existsSync(path) ? readFileSync(path, 'utf8') : gitText(path));
  /** A step file, or every step-<k>.json of a block directory (on disk or at the ref). */
  function stepPaths(p) {
    if (p.endsWith('.json')) return [p];
    const names = existsSync(p) && statSync(p).isDirectory() ? readdirSync(p) : gitList(p);
    return names.filter(n => /^step-\d+\.json$/.test(n)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5))).map(n => join(p, n));
  }

  /** One game: where it came from, how to replay it, and its signals ({ kind, turn?, side?, detail? }). */
  const games = [];

  for (const block of learn) {
    for (const path of stepPaths(block)) {
      const file = readJson(path);
      for (const pair of file.pairs) {
        for (const arm of ['plus', 'minus']) {
          const a = pair[arm];
          // a step file in flight lists every pair; the ones its parts haven't played yet hold result null
          if (!a || (a.result === null && !a.end && !a.capped && !a.crashed)) continue;
          const end = a.end;
          const signals = [];
          // 'cap' is the in-process time cap (stepfile.ts ArmResult.end), the same game as `capped`
          if (a.capped || end?.reason === 'cap') signals.push({ kind: 'time capped', turn: end?.turns, detail: end ? `score ${end.corp}-${end.runner}` : undefined });
          if (a.crashed) signals.push({ kind: 'crashed', detail: a.crashed.slice(0, 80) });
          if (end) {
            if (end.reason === 'corp decked') signals.push({ kind: 'Corp decked', side: 'corp', turn: end.turns, detail: `score ${end.corp}-${end.runner}` });
            if (end.reason === 'unfinished') signals.push({ kind: 'unfinished at the step limit', turn: end.turns, detail: `score ${end.corp}-${end.runner}` });
            if (end.reason === 'runner points' && end.turns <= READING.fastLossTurn) signals.push({ kind: 'fast Corp loss', side: 'corp', turn: end.turns, detail: `score ${end.corp}-${end.runner}` });
          }
          // the lean learn record's alarms (scan field, once the harness keeps them)
          for (const al of a.scan?.alarms ?? []) signals.push({ kind: al[0], turn: al[1], side: al[2], detail: al[3] });
          games.push({
            source: 'learn',
            file: path,
            sha: file.sha,
            step: file.step,
            pair: pair.index,
            arm,
            corp: pair.deal.corp,
            runner: pair.deal.runner,
            seed: pair.deal.seed,
            seconds: a.seconds,
            end,
            signals,
            replay: `git checkout ${file.sha} && LEARN_STEP=${path.split('/').pop()} LEARN_PAIRS=${pair.index}-${pair.index + 1} SHARD=${arm === 'plus' ? 0 : 1}/2 npx vite-node scripts/corp-losses.ts -- 1 normal`,
          });
        }
      }
    }
  }

  for (const path of deals) {
    const run = path.split('/').pop().split('.')[0];
    const deals = readJson(path);
    for (const d of deals) {
      const signals = (d.alarms ?? []).map(a => ({ kind: a.kind, turn: a.turn, side: a.side, detail: a.detail }));
      if (d.capped) signals.push({ kind: 'time capped' });
      if (d.crashed) signals.push({ kind: 'crashed', detail: String(d.crashed).slice(0, 80) });
      games.push({
        source: 'batch',
        file: path,
        run,
        corp: d.corpDeck,
        runner: d.runnerDeck,
        seed: d.seed,
        seconds: d.secs,
        winner: d.winner,
        signals,
        replay: `SEED=${d.seed} npx vite-node scripts/corp-losses.ts -- <games> normal (with run ${run}'s ref, DECKS and NRDB settings; results/${run}.txt line 1)`,
      });
    }
  }
  return games;
}

/** Sets each learn game's `bothArms`: the signal kinds its deal's other arm shows too (less likely the SPSA perturbation). */
export function markBothArms(games) {
  const arms = new Map();
  for (const g of games) if (g.source === 'learn') {
    const key = `${g.file}#${g.pair}`;
    (arms.get(key) ?? arms.set(key, []).get(key)).push(g);
  }
  for (const g of games) {
    const other = g.source === 'learn' ? arms.get(`${g.file}#${g.pair}`).find(o => o !== g) : null;
    g.bothArms = other ? [...new Set(g.signals.map(s => s.kind))].filter(k => other.signals.some(s => s.kind === k)) : [];
  }
  return games;
}

/**
 * The replay pass's suspects: for each kind in order, up to `n` games with that signal, both-arms games first, then the
 * shortest (cheapest to replay), taken round robin over Corp decks so no deck fills a kind; a game is taken once.
 */
export function pickSuspects(games, kinds, n) {
  const out = [];
  const taken = new Set();
  for (const kind of kinds) {
    const byDeck = new Map();
    const hits = games
      .filter(g => g.signals.some(s => s.kind === kind))
      .sort((a, b) => Number(b.bothArms?.includes(kind)) - Number(a.bothArms?.includes(kind)) || a.seconds - b.seconds);
    for (const g of hits) (byDeck.get(g.corp) ?? byDeck.set(g.corp, []).get(g.corp)).push(g);
    const queues = [...byDeck.values()];
    for (let i = 0, got = 0; got < n && queues.some(q => q.length); i++) {
      const g = queues[i % queues.length].shift();
      if (!g) continue;
      const key = `${g.file}#${g.pair}#${g.arm}`;
      if (taken.has(key)) continue;
      taken.add(key);
      out.push({ ...g, why: kind });
      got++;
    }
  }
  return out;
}
