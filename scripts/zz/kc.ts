/* eslint-disable */
import { readFileSync } from 'node:fs';
import '../../srcbase/ai'; import * as C from '../../srcbase/core'; import { deckGameSetup } from '../../srcbase/data/decks'; import { STANDARD_POOL_DECKS } from '../../srcbase/data/testDecks/standardPool';
import { asSide } from '../../srcbase/ai/pricing'; import { inDecision } from '../../srcbase/ai/handValues'; import { runLine } from '../../srcbase/ai/runner/runLine';
import '../../srckept/ai'; import { asSide as asSideN } from '../../srckept/ai/pricing'; import { inDecision as inDN } from '../../srckept/ai/handValues'; import { runLine as runLineN } from '../../srckept/ai/runner/runLine';
const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const [k, n] = [Number(process.argv[2]), Number(process.argv[3])];
const pw = (s: any) => s.runner.rig.programs.filter((c: any) => ['33027', '33018'].includes(c.cardCode)).reduce((a: number, c: any) => a + (c.tokens?.power ?? 0), 0);
readFileSync('/tmp/s10/pair.jsonl', 'utf8').split('\n').filter(Boolean).forEach((l, li) => { if (li % n !== k) return;
  const g = JSON.parse(l); let s: any = { ...C.createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  let run: any = null;
  const fin = () => { if (run) console.log(JSON.stringify(run)); run = null; };
  for (const m of g.base.moves) {
    const enc = s.activeRun?.encounter?.iceId;
    if (run && run.useAt !== undefined && m.type === 'JACK_OUT') run.jack = true;
    if (s.activeRun && m.type === 'USE_ABILITY' && m.side !== 'corp') { const c: any = C.findCardAnywhere(s, m.cardInstanceId); if (c && ['26090', '26085'].includes(c.cardCode) && enc && run) { run.useAt = enc; run.before = pw(s); run.card = c.cardCode; } }
    const was = s; s = C.executeAction(s, m);
    if (run?.useAt && run.spent === undefined && s.activeRun?.encounter?.iceId !== run.useAt) run.spent = run.before - pw(was);
    if (!was.activeRun && s.activeRun) { run = { seed: g.seed, turn: s.turn ?? s.turnNumber, srv: s.activeRun.server };
      const kept = [...was.runner.rig.programs, ...was.runner.rig.hardware].some((c: any) => ['26090', '26085'].includes(c.cardCode));
      if (kept && pw(was) > 0 && was.corp.servers[s.activeRun.server]?.ice.some((i: any) => i.isRezzed)) { const f = (a: any, d: any, r: any) => a('runner', () => d(was, 'runner', () => { const x: any = r(was, s.activeRun.server, {}); return x.refused ? [0, 'refused'] : [x.worth, x.end?.kind ?? '', x.line.map((z: any) => z.kind).join(' ')]; }));
        try { run.old = f(asSide, inDecision, runLine); run.new = f(asSideN, inDN, runLineN); } catch (e: any) { run.err = String(e).slice(0, 80); } } }
    if (was.activeRun && !s.activeRun) { if (run) run.steal = s.runner.scoreArea?.length !== undefined ? s.runner.scoreArea.length : null; fin(); }
  } });
