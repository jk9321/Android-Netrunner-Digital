/** The Runner's guess of the agendas in HQ (hiddenPool.ts zoneAgendaOdds plus the cards it knows) beside the real count, at its first decision of every turn. */
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import '../../src/ai';
import { activePrompt, cardDef, executeAction } from '../../src/core';
import { withPricing } from '../../src/ai/pricing';
import { hqKnown, sureHqCodes, zoneAgendas } from '../../src/ai/hiddenPool';
import { getCardDefinition } from '../../src/core/cards';
import { start } from './scan';
const [dir, out, kn] = process.argv.slice(2);
const [k, n] = kn.split('/').map(Number);
writeFileSync(out, '');
const isAg = (code: string) => getCardDefinition(code).type_code === 'agenda';
(readdirSync(dir, { recursive: true }) as string[]).filter(f => /games-.*jsonl$/.test(f)).sort().forEach((f, i) => {
  if (i % n !== k) return;
  for (const l of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
    if (!l.startsWith('{"config"')) continue;
    const g = JSON.parse(l);
    let s = start(g), last = -1, row: any = null;
    const rows: any[] = [];
    try {
      for (const m of g.moves) {
        if (s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && !s.priority && s.turnNumber !== last) {
          last = s.turnNumber;
          const [z, known, sure] = withPricing({ side: 'runner' } as never, () => [zoneAgendas(s), hqKnown(s), sureHqCodes(s)] as const);
          const t = s.corp.hq.filter((c: any) => cardDef(c).type_code === 'agenda').length;
          row = { seed: g.config.seed, corp: g.config.corp, t: s.turnNumber, hq: s.corp.hq.length, unseen: known.unseen, guess: z.hq, real: t - sure.filter(isAg).length, pooled: z.pooled * known.unseen, ran: 0, rootg: z.roots, rootr: (Object.values(s.corp.servers) as any[]).flatMap(v => v.root).filter((c: any) => !c.isRezzed && !c.faceUp && cardDef(c).type_code === 'agenda').length };
          rows.push(row);
        }
        if (row && m.type === 'INITIATE_RUN' && m.targetServerId === 'hq' && s.turnNumber === row.t) row.ran = 1;
        s = executeAction(s, m);
      }
    } catch (e) { if (!rows.length) console.log(String(e).slice(0, 100)); }
    if (rows.length) appendFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  }
});
