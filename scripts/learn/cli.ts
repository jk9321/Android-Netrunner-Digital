/**
 * Learned round 1, part 3b: the ai-learn workflow's steps (.github/workflows/ai-learn.yml).
 *
 *   npx vite-node scripts/learn/cli.ts -- plan <settings> <block> <step> <kind> <sha> <step file>
 *       plan a block's first step (pilot or screen) when its file does not exist yet
 *   npx vite-node scripts/learn/cli.ts -- part <step file> <max runners>
 *       the next part's pairs and width, as GitHub step outputs (from, to, jobs, shards, runners; done=1 when none left)
 *   npx vite-node scripts/learn/cli.ts -- merge <step file> <from> <to> <records dir>
 *       lays the shards' records (every *.json in the dir) into the step file
 *   npx vite-node scripts/learn/cli.ts -- advance <step file> <settings> <dir>
 *       when every pair is played: summarises the step (into the file and step-<k>.txt), plans the next step's file in
 *       <dir>; prints next=same | next=<step> kind=<kind> | stop=<reason> (GitHub outputs)
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { marginSettings, parseSettings, planFirst, planNext, summaryText } from './chain';
import { otherSide, roundZero, type Side } from './registry';
import { mergeRecords, nextPart, partWidth, type LearnRecord } from './jobs';
import { summariseStep } from './step';
import { readStepFile, rebaseStep, writeStepFile, type StepKind } from './stepfile';

const out = (pairs: Record<string, string | number>) => {
  const text = Object.entries(pairs).map(([k, v]) => `${k}=${String(v).replace(/\n/g, ' ')}`).join('\n') + '\n';
  process.stdout.write(text);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
};
const settingsAt = (path: string) => parseSettings(JSON.parse(readFileSync(path, 'utf8')));

const [cmd, ...args] = process.argv.slice(2).filter(a => a !== '--');
switch (cmd) {
  case 'plan': {
    const [settings, block, step, kind, sha, file] = args;
    if (existsSync(file)) {
      const f = readStepFile(file);
      if (f.block !== block || f.step !== Number(step) || f.kind !== kind) throw new Error(`${file} is ${f.block} step ${f.step} ${f.kind}, not the run's inputs`);
      if (f.sha !== sha && !nextPart(f, 1) && f.summary) {
        // a finished step dispatched again on a new SHA: no games; the summary job re-summarises it and re-plans the next
        // step with the new settings (the next file is planned on this step's SHA and moves to the run's SHA when dispatched)
        out({ planned: 0, replan: 1 });
        break;
      }
      if (f.sha !== sha) {
        // a waiting step dispatched on a new SHA by hand: moved onto it if no game was played (rebaseStep throws otherwise)
        // an SPSA step takes spsa.marginEps from the settings at the new SHA (set after the screen's margin read)
        const moved = rebaseStep(f, sha);
        if (f.kind === 'spsa') {
          const rest = { ...moved.settings };
          delete rest.marginEps;
          moved.settings = { ...rest, ...marginSettings(settingsAt(settings)) };
        }
        writeStepFile(file, moved);
        out({ planned: 0, rebased: f.sha });
        break;
      }
      out({ planned: 0 });
      break;
    }
    const planned = planFirst(settingsAt(settings), block, Number(step), kind as StepKind, sha);
    writeStepFile(file, planned);
    // each side's start: the entries where its table differs from round 0 (stderr, for the run's log)
    for (const [who, side, table] of [['tuned', planned.side, planned.tuned.published], ['opponent', otherSide(planned.side as Side), planned.opponent.published]] as const) {
      const zero = roundZero();
      const diff = Object.keys(table).filter(id => table[id] !== zero[id]);
      console.error(`plan: ${who} (${side}) base ${planned.settings.base?.[side] ?? 'round-0'}: ${diff.length} entries differ from round 0${diff.length ? ': ' + diff.map(id => `${id} ${zero[id]} -> ${table[id]}`).join(', ') : ''}`);
    }
    out({ planned: 1 });
    break;
  }
  case 'part': {
    const [file, maxRunners] = args;
    const f = readStepFile(file);
    const per = Number(f.settings.maxGamesPerProcess ?? 40);
    const part = nextPart(f, (Number(maxRunners) * 4 * per) / 2);
    if (!part) {
      out({ done: 1, from: 0, to: 0, jobs: '[0]', shards: 4, runners: 1 });
      break;
    }
    const runners = partWidth(2 * (part.to - part.from), Number(maxRunners), per);
    out({ done: 0, from: part.from, to: part.to, jobs: JSON.stringify([...Array(runners).keys()]), shards: runners * 4, runners });
    break;
  }
  case 'merge': {
    const [file, from, to, dir] = args;
    const records: LearnRecord[] = readdirSync(dir)
      .filter(n => n.endsWith('.json'))
      .flatMap(n => JSON.parse(readFileSync(join(dir, n), 'utf8')) as LearnRecord[]);
    const merged = mergeRecords(readStepFile(file), Number(from), Number(to), records);
    const last = merged.parts![merged.parts!.length - 1];
    out({ games: last.games, missing: last.missing });
    // a game with no record (a process died) stops the chain: the step's file stays as it was and the part re-runs
    if (last.missing > 0) throw new Error(`${last.missing} games of pairs ${from}-${to} have no record`);
    writeStepFile(file, merged);
    break;
  }
  case 'advance': {
    const [file, settings, dir] = args;
    const f = readStepFile(file);
    if (nextPart(f, 1)) {
      out({ next: 'same' });
      break;
    }
    const summary = summariseStep(f);
    const next = planNext(settingsAt(settings), f, summary);
    writeStepFile(file, { ...f, summary });
    writeFileSync(file.replace(/\.json$/, '.txt'), summaryText(f, summary, next));
    if ('stop' in next) out({ next: 'stop', stop: next.stop });
    else {
      writeStepFile(join(dir, `step-${next.plan.step}.json`), next.plan);
      if (next.hold) out({ next: 'stop', stop: next.hold });
      else out({ next: next.plan.step, kind: next.plan.kind });
    }
    break;
  }
  default:
    throw new Error(`learn cli: unknown command ${cmd}`);
}
