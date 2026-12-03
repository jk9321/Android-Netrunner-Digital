/**
 * F139 step 0, arm (b): the named boards replayed (brief netrunner-ai/untangle/briefs/f139-stake-cliff.md rev 1 "Replay
 * g1:1001 and NRDB 400 T12 under the arm"). Local, single deals, measurement only; nothing in src.
 * The game is played by BASE (so both trees read the same boards). At every Corp main board of turns T (a range), as the
 * deciding Corp reads it: the old mainRemote and the owner (scoringRemote), every server's serverStake and its ice's
 * summed worth (viewer corp) in parent and arm, and each tree's pick (the playing agent's fields copied).
 * STATE=<file> reads one saved board instead (a state JSON, e.g. a hunt's states/n400-T13-k3.json), with fresh agents.
 *
 *   npx vite-node scripts/archive/untangle/f139-replay.ts -- BASE=<sha> ARM=<sha> POOL=batch SEED=1001 T=3-13
 *   npx vite-node scripts/archive/untangle/f139-replay.ts -- BASE=<sha> ARM=<sha> POOL=nrdb SEED=400 T=11-16
 *   npx vite-node scripts/archive/untangle/f139-replay.ts -- BASE=<sha> ARM=<sha> STATE=<file>
 * NRDB seeds outside the g1 record pick decks as the hunts do (corp seed % n, runner (7 seed + 3) % n).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GameState } from "../../../src/core";
import { ALL_DECKS } from "../../nsg-sample-decks";
import { NRDB_TEST_DECKS } from "../../nrdb-test-decks";
import { loadTree, type Tree } from "../../runner-rework/facts-trees";
import { corpMain, readArgs } from "../../untangle/trees";

readArgs();
const BASE = process.env.BASE ?? "";
const ARM = process.env.ARM ?? "";
if (!/^[0-9a-f]{40}$/.test(BASE) || !/^[0-9a-f]{40}$/.test(ARM))
  throw new Error("BASE=<full sha> and ARM=<full sha> are required");
const root = resolve(process.env.TROOT ?? "node_modules/.cache/f139-replay");
const [T0, T1] = (process.env.T ?? "1-99").split("-").map(Number);
const r2 = (x: number) => Math.round(x * 100) / 100;

async function main() {
  rmSync(root, { recursive: true, force: true });
  const dirs: Record<string, string> = {
    play: join(root, "play"),
    parent: join(root, "parent"),
    arm: join(root, "arm"),
  };
  for (const [n, d] of Object.entries(dirs)) {
    mkdirSync(d, { recursive: true });
    execSync(`git archive ${n === "arm" ? ARM : BASE} src | tar -x -C ${d}`);
  }
  const T: Record<string, Tree> = {};
  const X: Record<string, any> = {};
  for (const [n, d] of Object.entries(dirs)) {
    T[n] = await loadTree(n, d);
    X[n] = {
      board: await import(/* @vite-ignore */ join(d, "src/ai/board.ts")),
      lines: await import(/* @vite-ignore */ join(d, "src/ai/corp/lines.ts")),
      tp: await import(/* @vite-ignore */ join(d, "src/ai/turnPlanner.ts")),
    };
  }
  const core = T.play.core;
  const title = (c: any) =>
    core.cardDef(c).title +
    (c.isRezzed ? "*" : "") +
    (c.advancementCounters ? `+${c.advancementCounters}` : "");
  const named = (s: GameState, a: any) => {
    if (!a) return "null";
    const card = [
      ...s.corp.hq,
      ...Object.values(s.corp.servers).flatMap((v) => [...v.root, ...v.ice]),
    ].find((c) => c.instanceId === a.cardInstanceId);
    return `${a.type}${card ? ` ${core.cardDef(card).title}` : ""}${a.asNewRemote ? "@new" : a.targetServerId ? `@${a.targetServerId}` : ""}`;
  };
  const read = (n: string, s: GameState) => {
    const t = T[n];
    t.clear();
    const view = X[n].tp.corpDecisionView(s);
    return t.pricing.asSide("corp", () =>
      t.handValues.inDecision(view, "corp", () => ({
        main:
          n === "parent" ? (X.parent.board.mainRemote(view)?.id ?? "-") : "-",
        owner: X[n].lines.scoringRemote(view)?.id ?? "-",
        servers: Object.fromEntries(
          Object.values(view.corp.servers).map((v: any) => [
            v.id,
            [
              r2(t.iceValues.serverStake(view, v)),
              r2(
                v.ice.reduce(
                  (x: number, c: any) =>
                    x + t.iceValues.iceWorth(view, c, "corp"),
                  0,
                ),
              ),
            ],
          ]),
        ),
      })),
    );
  };
  const pick = (n: string, s: GameState, from: any) => {
    const t = T[n];
    t.clear();
    const agent = t.createAgent("corp", "normal");
    if (from)
      for (const k of Object.keys(from))
        if (
          typeof from[k] !== "function" &&
          (from[k] === null ||
            typeof from[k] !== "object" ||
            Array.isArray(from[k]) ||
            Object.getPrototypeOf(from[k]) === Object.prototype)
        )
          agent[k] = structuredClone(from[k]);
    return named(s, agent.chooseAction(structuredClone(s)));
  };
  const show = (s: GameState, from: any) => {
    const p = read("parent", s);
    const a = read("arm", s);
    console.log(
      `T${s.turnNumber} corp ${s.corp.clicks} clicks ${s.corp.credits}c score ${s.corp.score}-${s.runner.score} | hq ${s.corp.hq.map(title).join(", ")}`,
    );
    console.log(`  mainRemote (old) ${p.main} | scoringRemote ${p.owner}`);
    for (const v of Object.values(s.corp.servers)) {
      const [ps, pw] = p.servers[v.id];
      const [as, aw] = a.servers[v.id];
      const moved = ps !== as || pw !== aw ? "  <- moves" : "";
      console.log(
        `  ${v.id.padEnd(9)} [${v.ice.map(title).join(", ")} / ${v.root.map(title).join(", ")}] stake ${ps} -> ${as}, ice worth ${pw} -> ${aw}${moved}`,
      );
    }
    const pp = pick("parent", s, from);
    const ap = pick("arm", s, from);
    console.log(
      `  pick: parent ${pp} | arm ${ap}${pp === ap ? "" : "  <- differs"}`,
    );
  };

  if (process.env.STATE) {
    show(JSON.parse(readFileSync(process.env.STATE, "utf8")), null);
    return;
  }
  const seed = Number(process.env.SEED);
  const pool = process.env.POOL === "nrdb" ? NRDB_TEST_DECKS : ALL_DECKS;
  const rec = JSON.parse(
    readFileSync(
      `scripts/untangle/deals-${process.env.POOL === "nrdb" ? "46377390531" : "46375938025"}.json`,
      "utf8",
    ),
  ).find((d: any) => d.seed === seed);
  const sides = (side: string) => pool.filter((d: any) => d.side === side);
  const c = rec
    ? pool.find((d: any) => d.side === "corp" && d.name === rec.corpDeck)
    : sides("corp")[seed % sides("corp").length];
  const r = rec
    ? pool.find((d: any) => d.side === "runner" && d.name === rec.runnerDeck)
    : sides("runner")[(seed * 7 + 3) % sides("runner").length];
  console.log(
    `deal ${process.env.POOL} ${seed}: ${c!.name} vs ${r!.name} (base ${BASE.slice(0, 8)}, arm ${ARM.slice(0, 8)})`,
  );
  const play = T.play;
  const agents: any = {
    corp: play.createAgent("corp", "normal"),
    runner: play.createAgent("runner", "normal"),
  };
  const g = new play.GameRunner(
    core.createInitialGameState(play.decks.deckGameSetup(seed, c, r)),
    agents,
  );
  const act = agents.corp.chooseAction.bind(agents.corp);
  agents.corp.chooseAction = (s: GameState) => {
    if (s.turnNumber >= T0 && s.turnNumber <= T1 && corpMain(core, s)) {
      const from: any = {};
      for (const k of Object.keys(agents.corp)) {
        const v = agents.corp[k];
        if (
          typeof v !== "function" &&
          (v === null ||
            typeof v !== "object" ||
            Array.isArray(v) ||
            Object.getPrototypeOf(v) === Object.prototype)
        )
          from[k] = structuredClone(v);
      }
      const a = act(s);
      show(s, from);
      console.log(`  played ${named(s, a)}`);
      return a;
    }
    return act(s);
  };
  for (let i = 0; i < 6000 && !g.state.winner && g.state.turnNumber <= T1; i++)
    if (!g.step()) break;
  console.log(`end T${g.state.turnNumber} winner ${g.state.winner ?? "-"}`);
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
