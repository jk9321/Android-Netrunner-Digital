/** The script's whole turn on recorded boards: GAMES file, Q="seed:turn,turn;..." or JOBS file with move prefixes. AGENT=today for the control. */
import { readFileSync } from 'node:fs';
import { activePrompt, executeAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { Pilot } from './pilot';
import { start, T, turns } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const show = (s: GameState, a: any): string => {
  const c = a.cardInstanceId ? T(s, a.cardInstanceId) : '';
  if (a.type === 'INSTALL_CARD') return `install ${c}${a.hostInstanceId ? '@' + T(s, a.hostInstanceId) : ''}${a.trashFirst ? ` (trash ${a.trashFirst.map((x: string) => T(s, x))})` : ''}`;
  if (a.type === 'RESOLVE_PROMPT') return `> ${(a.choice.cardInstanceIds ?? [a.choice.optionId]).map((x: string) => (x ? T(s, x) : x))}${a.choice.trashFirst?.length ? ` (trash ${a.choice.trashFirst.map((x: string) => T(s, x))})` : ''}`;
  if (a.type === 'INITIATE_RUN') return `RUN ${a.targetServerId}`;
  return `${a.type.toLowerCase()} ${c}`.trim();
};
function play(at: GameState): string {
  const p: any = process.env.AGENT === 'today' ? createAgent('runner', 'normal') : new Pilot();
  const g = new GameRunner(at, { corp: createAgent('corp', 'normal'), runner: p });
  const out: string[] = [];
  const t0 = performance.now();
  for (let n = 0; n < 400 && !g.state.winner && g.state.turnNumber === at.turnNumber && g.state.activePlayer === 'runner'; n++) {
    const b = g.state;
    if (!g.step()) break;
    const a: any = g.last;
    if (a.player === 'runner' && !['CONTINUE_RUN', 'PASS', 'BREAK_SUBROUTINE', 'BOOST_BREAKER'].includes(a.type)) out.push(show(b, a));
    else if (a.type === 'BREAK_SUBROUTINE') { const x = `break[${T(b, a.breakerInstanceId)}]`; if (out[out.length - 1] !== x) out.push(x); }
  }
  return `${g.state.winner ? `WIN ${g.state.winner} ` : ''}+${g.state.runner.score - at.runner.score} points, ${Math.round(performance.now() - t0)} ms: ${out.join(' | ')}\n   ${JSON.stringify(p.stats ?? {})}`;
}
if (process.env.JOBS) {
  const jobs = (JSON.parse(readFileSync(process.env.JOBS, 'utf8')) as any[]).filter(j => ['all', 'F', 'M'].includes(j.kind) && j.line.length > 1).slice(0, 20);
  const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  jobs.filter((_, i) => i % of === k).forEach(j => { let s: any = start(j); for (const m of j.moves) s = executeAction(s, m); console.log(`${j.id} T${j.turn} ${j.corp} [${j.line.join(' > ')}]\n   ${play(s)}`); });
} else {
  const games = readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
  for (const q of process.env.Q!.split(';')) {
    const [seed, ts] = q.split(':');
    const all = turns(games.find(g => String(g.seed) === seed));
    for (const t of ts.split(',').map(Number)) { const x = all.find(y => y.at.turnNumber === t); if (x) console.log(`#${seed} T${t} ${x.at.runner.credits}c [${x.at.runner.grip.map(c => T(x.at, c.instanceId))}]\n   ${play(x.at)}`); }
  }
}
void activePrompt;
