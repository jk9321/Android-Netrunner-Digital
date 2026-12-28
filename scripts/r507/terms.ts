/** R-507 step 0, questions 1, 2 and 4: each trojan put on each free rezzed ice (and, for Chromatophores, each facedown ice) of recorded Runner turn starts: what its own entry, the cover, its host's price and the server's other ice move. A plain trojan (no effect on the ice) gives what any trojan gives Umbrella. Reading only. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const C: any = await import('../../src/core'); await import('../../src/ai');
const D: any = await import('../../src/data/decks'), P: any = await import('../../src/data/testDecks/standardPool');
const E: any = await import('../../src/ai/evaluate'), H: any = await import('../../src/ai/handValues'), I: any = await import('../../src/ai/iceValues'), K: any = await import('../../src/ai/iceCosts');
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), every = Number(process.env.EVERY ?? 3);
const codes = C.scriptedCardCodes().filter((c: string) => C.getCardScript(c)?.installsOnIce);
const title = (c: string) => C.getCardDefinition(c).title, plain = codes.find((c: string) => title(c) === 'Stowaway');
const deck = (id: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(Boolean).forEach((l, gi) => {
  if (gi % of !== k) return;
  const g = JSON.parse(l); let last = -1, n = 0;
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.base.moves) {
    if (s.activePlayer === 'runner' && s.turnNumber !== last && s.runner.clicks > 0 && !s.activeRun && !C.activePrompt(s)) {
      last = s.turnNumber;
      if ((gi + n++) % every === 0) H.inDecision(s, 'runner', () => {
        const rig = s.runner.rig, umb = rig.programs.some((c: any) => title(c.cardCode) === 'Umbrella');
        const host = new Set(rig.programs.map((c: any) => c.hostedOnId)), cover = E.coverageWorth(s, rig.programs);
        const sum = (z: any, v: any) => v.ice.reduce((x: number, i: any) => x + I.iceWorth(z, i, 'runner'), 0);
        for (const v of Object.values(s.corp.servers) as any[]) for (const ice of v.ice) if (!host.has(ice.instanceId)) {
          const at = { seed: g.seed, t: s.turnNumber, umb, ice: ice.isRezzed ? title(ice.cardCode) : '?', srv: v.id.replace(/-\d+/, ''), root: v.root.length };
          const put = (code: string, on = ice.instanceId) => { const c = { instanceId: 'test-1', cardCode: code, tokens: code === '30004' || code === '30017' ? { virus: 1 } : {}, isRezzed: true, advancementCounters: 0, hostedOnId: on, hostedCards: [] }; return { c, b: { ...s, runner: { ...s.runner, rig: { ...rig, programs: [...rig.programs, c] } } } }; };
          const was = I.iceWorth(s, ice, 'runner');
          if (ice.isRezzed) for (const code of codes) {
            const { c, b } = put(code), p = put(plain).b;
            const now = I.iceWorth(b, ice, 'runner');
            console.log(JSON.stringify({ ...at, card: title(code), entry: E.addRigCard(b, c, 0, 'runner'), cover: E.coverageWorth(b, b.runner.rig.programs) - cover, drop: was - now, own: I.iceWorth(p, ice, 'runner') - now, rest: sum(s, v) - was - (sum(b, v) - now), was }));
          } else {
            const { c, b } = put('35030'), board = I.standingBoard(s), most = K.iceCost(board, ice), share = I.hostShare(board, ice.instanceId);
            const pool = K.unseenIcePool(s), one = new Map<string, number>();
            for (const x of pool) if (!one.has(x.cardCode)) {
              const as = { ...ice, instanceId: `${ice.instanceId}~${x.cardCode}`, cardCode: x.cardCode, isRezzed: true };
              const on = (z: any) => I.stopOrCost(I.standingBoard(z), as);
              const bare = on(s), over = (code: string) => Math.max(0, Math.min(most, bare - on(put(code, as.instanceId).b)));
              one.set(x.cardCode, over('35030') - over(plain));
            }
            console.log(JSON.stringify({ ...at, card: 'Chromatophores', down: 1, entry: E.addRigCard(b, c, 0, 'runner'), cover: E.coverageWorth(b, b.runner.rig.programs) - cover, drop: was - I.iceWorth(b, ice, 'runner'), pool: pool.reduce((z: number, x: any) => z + one.get(x.cardCode)!, 0) / Math.max(1, pool.length), share, most }));
          }
        }
      });
    }
    try { s = C.executeAction(s, m); } catch { console.log(JSON.stringify({ err: g.seed, t: s.turnNumber })); break; }
  }
});
