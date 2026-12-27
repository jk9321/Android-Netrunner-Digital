/** The changed boards in words: both trees' pick, and each option's score by both trees (scoreOutcome). */
import { readFileSync } from 'node:fs';
async function load(at: string): Promise<any> { const [core, ai, po, pr, port] = await Promise.all(['core', 'ai', 'ai/promptOutcome', 'ai/pricing', 'ai/handValues'].map(m => import(`../../${at}/${m}`))); return { core, ai, po, pr, port }; }
const B = await load('srcbase'), F = await load('src');
for (const f of process.argv.slice(2)) for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
  const x = JSON.parse(l), s = x.state, run = s.activeRun, sv = s.corp.servers[run.server];
  const t = (c: any) => B.core.cardDef(c).title, p = B.core.activePrompt(s);
  const name = (o: any) => { const id = String(o.id).replace('root:', ''); const c = sv.root.find((c: any) => c.instanceId === id); return c ? `${c.isRezzed ? 'rezzed ' : 'facedown '}${t(c)}${c.advancementTokens ? '+' + c.advancementTokens : ''}` : o.id; };
  const pick = (j: string) => { const id = JSON.parse(j).choice.optionId; return name({ id }); };
  const sc = (T: any) => p.options.map((o: any) => { const st = structuredClone(s); const n = T.core.executeAction(st, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: p.kind, optionId: o.id } }); const v = T.pr.asSide('runner', () => T.port.inDecision(st, 'runner', () => T.po.scoreOutcome(st, n, 'runner'))); return `${name(o)} ${v.toFixed(1)}`; }).join(', ');
  const tw = [...s.runner.rig.hardware, ...s.runner.rig.resources].filter((c: any) => t(c) === 'The Twinning').map((c: any) => c.tokens.power);
  console.log(`${x.seed} T${s.turnNumber} ${x.corp} v ${x.runner} | ${run.server} ice [${sv.ice.map((c: any) => (c.isRezzed ? t(c) : 'unrezzed')).join(', ')}] | ${s.runner.score}-${s.corp.score}, ${s.runner.credits} cr, ${s.runner.grip.length} cards, clicks ${s.runner.clicks}, HQ ${s.corp.hq.length}${tw.length ? ', Twinning ' + tw : ''}\n   ${x.key} beta ${pick(x.base)} -> fix ${pick(x.fix)}\n   beta: ${sc(B)}\n   fix:  ${sc(F)}`);
}
