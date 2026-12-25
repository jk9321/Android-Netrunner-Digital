/** Lists the recorded runs into known damage on a small hand, by replaying the games' moves on this tree.
 *  bun scripts/r474/scan.ts <dir of games-*.jsonl> <out> k/n */
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import '../../src/ai';
import { activePrompt, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { icePrice } from '../../src/ai/iceCosts';
import { withPricing } from '../../src/ai/pricing';
const [dir, out, kn] = process.argv.slice(2);
const [k, n] = (kn ?? '0/1').split('/').map(Number);
const deck = (name: string) => STANDARD_POOL_DECKS.find(d => d.name === name)! as never;
export const start = (g: any): any => ({ ...createInitialGameState(deckGameSetup(g.config.seed, deck(g.config.corp), deck(g.config.runner))), stops: g.startStops });
if (import.meta.main) {
  writeFileSync(out, '');
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => /games-.*jsonl$/.test(f)).sort();
  let games = 0, off = 0, threw = 0, runs = 0, small = 0;
  files.forEach((f, i) => {
    if (i % n !== k) return;
    for (const l of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
      if (!l.startsWith('{"config"')) continue;
      const g = JSON.parse(l);
      let s = start(g);
      const rows: any[] = [], seen = new Set<string>();
      games++;
      try {
        g.moves.forEach((m: any, at: number) => {
          if (m.type === 'INITIATE_RUN' && !s.activeRun && !activePrompt(s)) {
            runs++;
            const grip = s.runner.grip.length;
            if (grip <= 3) {
              small++;
              const server = s.corp.servers[m.targetServerId];
              const known = server.ice.filter((c: any) => c.isRezzed);
              const priced = withPricing({ side: 'runner' } as never, () => known.map((c: any) => ({ ice: cardDef(c).title, damage: icePrice(s, c).damage ?? 0 }))).filter((x: any) => x.damage >= 1);
              const key = `${s.turnNumber} ${m.targetServerId}`;
              if (priced.length && !seen.has(key)) {
                seen.add(key);
                const counters = server.root.some((c: any) => c.advancementCounters > 0);
                rows.push({ seed: g.config.seed, corp: g.config.corp, runner: g.config.runner, at, turn: s.turnNumber, server: m.targetServerId, grip, damage: priced.reduce((a: number, x: any) => a + x.damage, 0), ice: priced, clicks: s.runner.clicks, prize: counters ? 'counters' : m.targetServerId === 'hq' || m.targetServerId === 'rd' ? m.targetServerId : 'other', facedown: server.ice.length - known.length, score: [s.runner.score, s.corp.score] });
              }
            }
          }
          s = executeAction(s, m);
        });
      } catch { threw++; continue; }
      if ((s.winner ?? null) !== (g.winner ?? null) || s.corp.score !== g.corpPts || s.runner.score !== g.runnerPts) { off++; continue; }
      if (rows.length) appendFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    }
  });
  console.log(JSON.stringify({ games, threw, off, runs, small }));
}
