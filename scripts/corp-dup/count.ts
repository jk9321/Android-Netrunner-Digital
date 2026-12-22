/**
 * Corp spare unique copies (count-only, never merges; R-416's Corp half with the sample-gap report's candidate A): the
 * Standard deals played plainly. Per game: Corp installs of a unique card while a same-name copy stays installed (copy
 * rezzed or not), rezzes of a unique card while a same-name copy is rezzed (the rez trashes it, rule 10.1.1), and Corp
 * removal choices from HQ (hand-size discard, effect_cards over HQ) that keep a spare copy (a unique card with a
 * same-name copy installed) while a live non-agenda card goes. Spin Doctor on its own line.
 *   ai-script script=corp-dup/count split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activePrompt, cardDef, createInitialGameState } from '../../src/core';
import type { CardInstance, GameState } from '../../src/core';
import { actingSide } from '../../src/core/engine/priority';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { aiCacheClears } from '../cache-clears';

const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const all = JSON.parse(readFileSync(new URL('../r399/std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const out = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const installed = (s: GameState): CardInstance[] => Object.values(s.corp.servers).flatMap(sv => [...sv.root, ...sv.ice]);
const title = (c: CardInstance) => cardDef(c).title;
const copies = (s: GameState, c: CardInstance) => installed(s).filter(o => o.instanceId !== c.instanceId && title(o) === title(c));
const unique = (c: CardInstance) => !!cardDef(c).uniqueness;
const serverOf = (s: GameState, c: CardInstance) => Object.values(s.corp.servers).find(sv => sv.root.some(x => x.instanceId === c.instanceId) || sv.ice.some(x => x.instanceId === c.instanceId));
/** Where `copy` sits against `c`'s server: same, another remote, or a central. */
function where(s: GameState, c: CardInstance, copy: CardInstance, sAfter: GameState = s): string {
  const a = serverOf(sAfter, c), b = serverOf(s, copy) ?? serverOf(sAfter, copy);
  if (!a || !b) return 'unknown';
  return a.id === b.id ? 'same' : b.isRemote ? 'otherRemote' : 'central';
}
/** The copy could be trashed by the Runner next turn: a root card with a trash cost the Runner's credits cover. */
const trashable = (s: GameState, c: CardInstance) => serverOf(s, c)?.root.some(x => x.instanceId === c.instanceId) && cardDef(c).trash_cost != null && (cardDef(c).trash_cost ?? 99) <= s.runner.credits;

all.forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const c of Object.values(aiCacheClears)) c();
  const cur = { seed: d[0], corp: d[1], runner: d[2] };
  const s0 = createInitialGameState(deckGameSetup(d[0], deckNamed(d[1]) as never, deckNamed(d[2]) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const t0 = Date.now();
  const r = { installs: 0, uniqueInstalls: 0, installDupRezzed: 0, installDupUnrezzed: 0, rezzes: 0, rezDup: 0, removals: 0, spareCands: 0, spareKept: 0, spinInstallDup: 0, spinRezDup: 0, spinSpareKept: 0 };
  let n = 0;
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const s = gr.state;
    const p = activePrompt(s) as any;
    const corpRemoval = actingSide(s) === 'corp' && p && p.side === 'corp' && (p.kind === 'discard' || (p.kind === 'effect_cards' && p.candidateIds?.every((id: string) => s.corp.hq.some(c => c.instanceId === id))));
    if (!gr.step()) break;
    const a = gr.last as any;
    const after = gr.state;
    if (a?.player === 'corp' && a.type === 'INSTALL_CARD') {
      r.installs++;
      const c = installed(after).find(x => x.instanceId === a.cardInstanceId);
      if (c && unique(c)) {
        r.uniqueInstalls++;
        const left = copies(after, c);
        if (left.length) {
          const rez = left.some(o => o.isRezzed);
          if (rez) r.installDupRezzed++; else r.installDupUnrezzed++;
          if (title(c) === 'Spin Doctor') r.spinInstallDup++;
          appendFileSync(out, JSON.stringify({ kind: 'installDup', ...cur, turn: s.turnNumber, card: title(c), copyRezzed: rez, where: left.map(o => where(s, c, o, after)) }) + '\n');
        }
      }
    }
    if (a?.player === 'corp' && a.type === 'REZ_CARD') {
      r.rezzes++;
      const c = installed(s).find(x => x.instanceId === a.cardInstanceId);
      if (c && unique(c) && copies(s, c).some(o => o.isRezzed)) {
        r.rezDup++;
        if (title(c) === 'Spin Doctor') r.spinRezDup++;
        const run = s.activeRun as any;
        const runSv = run ? s.corp.servers[run.serverId ?? run.server ?? run.targetServerId] : undefined;
        const at = serverOf(s, c);
        appendFileSync(out, JSON.stringify({ kind: 'rezDup', ...cur, turn: s.turnNumber, card: title(c), where: copies(s, c).filter(o => o.isRezzed).map(o => where(s, c, o)), inRun: !!run, runOnThisServer: !!run && runSv?.id === at?.id, agendaInRunServer: !!runSv?.root.some(x => cardDef(x).type_code === 'agenda') }) + '\n');
      }
    }
    if (corpRemoval) {
      const chosen: string[] = a?.choice?.cardInstanceIds ?? [];
      const gone = chosen.filter(id => !after.corp.hq.some(c => c.instanceId === id));
      if (gone.length) {
        r.removals++;
        const cands = (p.kind === 'discard' ? s.corp.hq.map((c: CardInstance) => c.instanceId) : p.candidateIds).map((id: string) => s.corp.hq.find(c => c.instanceId === id)!).filter(Boolean) as CardInstance[];
        const spare = (c: CardInstance) => unique(c) && copies(s, c).length > 0;
        if (cands.some(spare)) r.spareCands++;
        const kept = cands.filter(c => spare(c) && !gone.includes(c.instanceId));
        const goneLive = cands.filter(c => gone.includes(c.instanceId) && !spare(c) && cardDef(c).type_code !== 'agenda');
        if (kept.length && goneLive.length) {
          r.spareKept++;
          if (kept.some(c => title(c) === 'Spin Doctor')) r.spinSpareKept++;
          appendFileSync(out, JSON.stringify({ kind: 'spareKept', ...cur, turn: s.turnNumber, prompt: p.kind, src: p.source?.cardCode, kept: kept.map(c => ({ card: title(c), first: copies(s, c).some(o => o.isRezzed) ? 'rezzed' : 'unrezzed', trashable: copies(s, c).some(o => trashable(s, o)) })), goneLive: goneLive.map(title), hq: s.corp.hq.map(title) }) + '\n');
        }
      }
    }
  }
  const s = gr.state;
  appendFileSync(out, JSON.stringify({ kind: 'game', ...cur, winner: s.winner ?? null, turns: s.turnNumber, ...r, ms: Date.now() - t0 }) + '\n');
});
