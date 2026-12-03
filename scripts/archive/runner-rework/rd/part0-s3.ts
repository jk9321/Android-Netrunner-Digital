/**
 * R-D Part 0, the S3 re-ask (r-d/part0/rulings.md item 1): R-199's four windows asked on the Runner's own path, not the
 * pins' bare walk. Measurement only (part0-lib.ts's scratch tree; no file under src/ changes). Per board:
 *   memory: a Normal Runner that has watched the whole recorded game to that point (observe at every state, as its
 *     decisions' remember does), so its memory holds what it saw;
 *   (A) at the window (recorded rez played, then the recorded moves until the Runner acts): the agent's own chooseAction,
 *     and the walk asked as walkRunAction asks it WITH that memory; again with the hqRepeat debt off
 *     (PLAN_OFF runnerDebts.hqRepeat), and with +10 credits (R-144: the last credits against the access);
 *   (B) from the start of that Runner turn: the agent's run rows (rankMainActions, the score of each server's run), its
 *     own first pick, and the turn played out by the agent against a Normal Corp (the Corp's rezzes are the AI's, not the
 *     person's): the runs it makes and whether it breaches the window's server; again with hqRepeat off;
 *   (C) 2a's terms on the window's board: the unseen agenda's steal tax (R-154), each agenda in HQ and R&D's tax (R-205),
 *     agendas the Runner knows there (engine marks), the run's breachInstead (R-207), the root (R-194's trash).
 *   npx vite-node scripts/archive/runner-rework/rd/part0-s3.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { loadTree, makeTree, r2 } from '../../../runner-rework/rd/part0-lib';
const BOARDS: [string, number, string, string][] = [
  ['report-53', 7, 'hq', 'Capacitor'],
  ['report-51', 6, 'hq', 'Grubber'],
  ['report-38', 3, 'rd', 'Semak-samun'],
  ['report-38', 11, 'hq', 'Tatu-Bola'],
];

const TREE = process.env.TROOT ?? 'node_modules/.cache/rd-part0';

async function main() {
  const t = await loadTree(makeTree(TREE));
  const { core, ai, handValues, runLine: RL, inRun, runs } = t;
  const synergy = await import(/* @vite-ignore */ `${process.cwd()}/${TREE}/src/ai/synergy.ts`);
  const wary = synergy.tuning.wary ?? true;
  const { GameRunner } = await import(/* @vite-ignore */ `${process.cwd()}/${TREE}/src/ai/playout.ts`);
  const plan0 = synergy.tuning.plan;
  const debtOff = (on: boolean) => {
    synergy.tuning.plan = plan0;
    if (on) synergy.applyPlanOff('runnerDebts.hqRepeat');
  };
  const title = (c: any) => core.cardDef(c).title;

  for (const [file, T, server, iceTitle] of BOARDS) {
    const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}.json`, 'utf8'));
    let s = core.createInitialGameState(t.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const moves = report.moves as any[];
    const watcher = ai.createAgent('runner', 'normal');
    let start: any;
    let startMemory: [string, string][] = [];
    let i = 0;
    for (; i < moves.length; i++) {
      watcher.observe(s);
      if (!start && s.turnNumber === T && s.activePlayer === 'runner' && core.actingSide(s) === 'runner' && !s.activeRun && s.pendingPrompts.length === 0) {
        start = structuredClone(s);
        startMemory = [...watcher.knownCards()];
      }
      const run = s.activeRun;
      const ice = run && run.phase === 'approach_ice' && run.icePosition !== null ? s.corp.servers[run.server]?.ice[run.icePosition] : undefined;
      if (s.turnNumber === T && run?.server === server && ice && !ice.isRezzed && title(ice) === iceTitle && core.actingSide(s) === 'corp') break;
      s = core.executeAction(s, moves[i]);
    }
    s = core.executeAction(s, moves[i++]);
    watcher.observe(s);
    while (i < moves.length && s.activeRun?.server === server && core.actingSide(s) !== 'runner') {
      s = core.executeAction(s, moves[i++]);
      watcher.observe(s);
    }
    const S = s;
    const memory: [string, string][] = [...watcher.knownCards()];
    const fresh = (mem: [string, string][]) => {
      const a = ai.createAgent('runner', 'normal');
      for (const [k, v] of mem) a.knownCards().set(k, v);
      return a;
    };
    console.log(`\n==== ${file} T${T} ${server} ${iceTitle}: Runner ${S.runner.credits} cr ${S.runner.clicks} clk; memory ${memory.length} cards (${memory.map(([, c]) => core.cardDef({ cardCode: c }).title).join(', ') || '-'})`);
    console.log(`  runs this turn before the window: ${S.runsThisTurn.map((r: any) => r.server ?? r.serverId ?? JSON.stringify(r)).join(', ') || 'none'}`);

    // (A) the window on the agent's own path
    for (const off of [false, true]) {
      debtOff(off);
      const tag = off ? 'hqRepeat off' : 'as shipped';
      try {
        const pick = fresh(memory).chooseAction(structuredClone(S));
        const B = structuredClone(S);
        const w = handValues.inDecision(B, 'runner', () => RL.runLine(B, server, inRun.inRunOptions(B, new Map(memory), wary)));
        const R = structuredClone(S);
        R.runner.credits += 10;
        const w10 = handValues.inDecision(R, 'runner', () => RL.runLine(R, server, inRun.inRunOptions(R, new Map(memory), wary)));
        console.log(`  (A ${tag}) agent picks ${pick.type}${pick.cardInstanceId ? ` ${pick.cardInstanceId}` : ''}${pick.abilityIndex !== undefined ? `#${pick.abilityIndex}` : ''}; walk with memory: ${w.refused ? `refused ${w.refused}` : `${w.reaches ? 'REACHES' : 'no breach'} worth ${r2(w.worth)}`}; +10 credits: ${w10.reaches ? 'REACHES' : 'no breach'} worth ${r2(w10.worth)}`);
      } catch (e) {
        console.log(`  (A ${tag}) failed: ${(e as Error).stack?.slice(0, 400)}`);
      }
    }
    debtOff(false);

    // (C) 2a's terms on the window's board
    try {
      const terms = handValues.inDecision(S, 'runner', () => {
        const unseen = runs.stealTax(S, server);
        const agendas = [...S.corp.hq, ...S.corp.rd].filter((c: any) => core.cardDef(c).type_code === 'agenda');
        const taxed = agendas.map((c: any) => [title(c), runs.stealTax(S, server, c)]).filter(([, x]: any) => x !== 0);
        const known = agendas.filter((c: any) => c.runnerKnows).map(title);
        return { unseen, taxed, known };
      });
      const root = S.corp.servers[server].root.map((c: any) => `${title(c)}${c.isRezzed ? '' : '(u)'}`);
      console.log(`  (C) unseen agenda's steal tax ${terms.unseen}; agendas in HQ/R&D with a tax ≠ 0: ${terms.taxed.map((x: any) => `${x[0]} ${x[1]}`).join(', ') || 'none'}; agendas the Runner knows there: ${terms.known.join(', ') || 'none'}; breachInstead ${S.activeRun?.breachInstead ?? '-'}; root ${root.join(', ') || 'empty'}`);
    } catch (e) {
      console.log(`  (C) failed: ${(e as Error).message}`);
    }

    // (B) from the start of the Runner's turn
    if (!start) {
      console.log('  (B) turn start not found');
      continue;
    }
    console.log(`  (B) turn start: ${start.runner.credits} cr ${start.runner.clicks} clk; the person's moves this turn: ${moves.filter((m: any, k: number) => k < i && m.player === 'runner' && m.type === 'INITIATE_RUN').length ? '' : ''}`);
    for (const off of [false, true]) {
      debtOff(off);
      const tag = off ? 'hqRepeat off' : 'as shipped';
      try {
        const a = fresh(startMemory);
        const rows = handValues.inDecision(start, 'runner', () => a.rankMainActions(structuredClone(start)));
        const why = rows.filter((r: any) => r.action.type === 'INITIATE_RUN' && r.score === -Infinity).map((r: any) => { const B = structuredClone(start); const w = handValues.inDecision(B, 'runner', () => RL.runLine(B, r.action.targetServerId, { memory: new Map(startMemory), wary })); return `${r.action.targetServerId}: ${w.refused ?? (w.reaches ? 'reaches' : 'no breach')} ${r2(w.worth)}`; });
        if (!off && why.length) console.log(`  (B) the walk on the -Infinity rows: ${why.join('; ')}`);
        const runRows = rows.filter((r: any) => r.action.type === 'INITIATE_RUN').map((r: any) => `${r.action.targetServerId} ${r2(r.score)}`);
        const top = rows.slice(0, 4).map((r: any) => `${r.action.type}${r.action.targetServerId ? ` ${r.action.targetServerId}` : r.action.cardInstanceId ? ` ${title(core.findCardAnywhere(start, r.action.cardInstanceId) ?? { cardCode: '' })}` : ''} ${r2(r.score)}`);
        const g = new GameRunner(structuredClone(start), { runner: fresh(startMemory), corp: ai.createAgent('corp', 'normal') });
        const ran: string[] = [];
        let breached = false;
        for (let k = 0; k < 400 && !g.state.winner && g.state.turnNumber === T && g.state.activePlayer === 'runner'; k++) {
          const before = g.state;
          if (!g.step()) break;
          const act = g.last as any;
          if (act?.type === 'INITIATE_RUN') ran.push(act.targetServerId);
          else if (act?.type === 'PLAY_OPERATION_OR_EVENT') ran.push(`play ${title(core.findCardAnywhere(before, act.cardInstanceId) ?? { cardCode: '' })}`);
          if (g.state.activeRun?.server === server && (g.state.activeRun.breached || g.state.activeRun.isSuccessful)) breached = true;
        }
        console.log(`  (B ${tag}) top rows: ${top.join(' | ')}; run rows: ${runRows.join(', ') || 'none'}`);
        console.log(`  (B ${tag}) played out: ${ran.join(' > ') || 'no run'}; breached ${server}: ${breached ? 'yes' : 'no'}; ends on ${g.state.runner.credits} cr`);
      } catch (e) {
        console.log(`  (B ${tag}) failed: ${(e as Error).stack?.slice(0, 400)}`);
      }
    }
    debtOff(false);
  }
}

main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
