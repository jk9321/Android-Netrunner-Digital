/* eslint-disable @typescript-eslint/no-explicit-any */
/** Each install from the hand in a run: how the run ended. at = the ice it went on ended it (or the Runner jacked out there), later = something further in, in = access. */
import { readFileSync } from 'node:fs'; import { cardDef, createInitialGameState, executeAction, findCardAnywhere, hasKeyword } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number); const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
readFileSync(process.env.G!, 'utf8').split('\n').filter(Boolean).forEach((l, gi) => { if (gi % of !== k) return; const g = JSON.parse(l);
  for (const arm of (process.env.ARMS ?? 'base,new').split(',')) { let s: any = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; let run: any;
    g[arm].moves.forEach((m: any, i: number) => { const b = s; s = executeAction(s, m);
      if (!b.activeRun && s.activeRun) run = { id: s.activeRun.server, p: b.runner.scoreArea.length, cr: b.runner.credits, turn: b.turnNumber, at: i };
      const e = b.activeRun?.encounter?.iceId; if (run && e) run.last = e;
      if (run && b.activeRun && m.type === 'USE_ABILITY' && m.cardInstanceId === b.runner.identity.instanceId) { run.ice = e ?? 'none'; run.i = i; run.crAt = b.runner.credits; run.rezzedMid = !findCardAnywhere(g._start ?? b, e); }
      if (run?.ice && b.activeRun && m.type === 'RESOLVE_PROMPT' && m.player === 'runner' && m.choice?.cardInstanceIds?.length && !run.card) { const c: any = findCardAnywhere(b, m.choice.cardInstanceIds.at(-1)); run.card = c && cardDef(c).title; }
      if (run?.i !== undefined && b.activeRun && m.type === 'BREAK_SUBROUTINE' && e === run.ice) run.broke = (run.broke ?? 0) + 1;
      if (run && b.activeRun && !s.activeRun) { if (run.ice) { const ok = /Run successful/.test(s.log.slice(b.log.length - 40).map((x: any) => x.message).join(' ')) ; const ice: any = findCardAnywhere(b, run.ice);
        console.log(JSON.stringify({ arm, seed: g.seed, corp: g.corp, turn: run.turn, i: run.i, start: run.at, card: run.card, ice: ice && cardDef(ice).title, umb: b.runner.rig.programs.some((x: any) => x.cardCode === '34027'), trojan: true, crAt: run.crAt, broke: run.broke ?? 0, fate: s.runner.scoreArea.length > run.p ? 'steal' : run.last === run.ice && b.activeRun.encounter ? 'at' : b.activeRun.encounter ? 'later' : 'in or ended', lost: g.base.win && !g.new.win })); } run = undefined; } }); } });
