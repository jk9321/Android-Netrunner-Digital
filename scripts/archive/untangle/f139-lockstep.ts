/**
 * F139 step 0, arm (b) (brief netrunner-ai/untangle/briefs/f139-stake-cliff.md, rev 1 rulings "New step 0"; red team
 * adversarial/2026-12-02-f139). Measurement only; nothing in src.
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree), no patches:
 *   play    BASE's src from git: plays the game (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again (beta f34b8de or later);
 *   arm     ARM's src from git (branch ai-untangle-f139-arm-b, never merged): board.ts scoringRemote the one owner of
 *           the scoring remote (corp/lines.ts re-exports it), serverStake's planned stake on it when its root holds no
 *           agenda (empty or upgrades only), found reading the same owner.
 * At every top-level decision of either side (chooseAction, the Corp's chooseRez, the Runner's chooseOffTurn) parent and
 * arm are asked on a copy of the board with the playing agent's own fields copied, in a seeded order. A pick that differs
 * is a moved pick, by side, kind and the picks' classes (a Corp install described by card type and destination: a new
 * remote, a central, or a remote by what its root holds: empty, upgrade, agenda, asset, trap).
 * On every Corp main-phase board (after the asks, untimed), as the deciding Corp reads it (its view, its frame):
 *   owner   the old valuation owner (parent board.ts mainRemote) against placement's (parent corp/lines.ts
 *           scoringRemote): differ, and why (the tie broken by an agenda or advanced root, or by the remote number);
 *           whether the tie order decides at all (two or more remotes share the most ice); the owner's root kind;
 *   stake   each remote's serverStake, parent against arm, where they differ;
 *   cliff   the count's census (u9-count.ts on ai-untangle-u9-count): each iced remote holding a non-agenda card, its
 *           ice's summed worth (viewer corp) as is and with the root emptied, in both trees; a jump over 5 is a cliff.
 * POOL=human: the human-game files replayed move by move; at every move of either side with no prompt open, both trees
 * are asked with fresh agents (no playing agent to copy), and Corp main boards get the census.
 *
 *   ARGS="BASE=<sha> ARM=<sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/f139-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/f139-lockstep.ts -- BASE=<full sha> ARM=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/archive/untangle/f139-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GameAction, GameState } from "../../../src/core";
import { ALL_DECKS } from "../../nsg-sample-decks";
import { NRDB_TEST_DECKS } from "../../nrdb-test-decks";
import { loadTree, type Tree } from "../../runner-rework/facts-trees";
import { corpMain, dealsOf, readArgs } from "../../untangle/trees";

readArgs();
const BASE = process.env.BASE ?? "";
const ARM = process.env.ARM ?? "";
if (!/^[0-9a-f]{40}$/.test(BASE) || !/^[0-9a-f]{40}$/.test(ARM))
  throw new Error("BASE=<full sha> and ARM=<full sha> are required");
const [shard, shards] = (process.env.SHARD ?? "0/1").split("/").map(Number);
const root = resolve(
  process.env.TROOT ?? "node_modules/.cache/f139-lockstep",
  String(shard),
);
const POOLS = (process.env.POOL ?? "batch,nrdb,human").split(",");
const DEALS = (process.env.DEALS ?? "").split(",").filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 30);
const CLIFF = Number(process.env.CLIFF ?? 5);
const HUMAN_DIR = process.env.HUMAN_DIR ?? "tests/fixtures/human-games";
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
type Asker = "parent" | "arm";
const ASKERS: Asker[] = ["parent", "arm"];
const r2 = (x: number) => Math.round(x * 100) / 100;

const pickKey = (a: unknown): string => {
  if (!a || typeof a !== "object") return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === "RESOLVE_PROMPT" && Array.isArray(x.choice?.cardInstanceIds))
    return JSON.stringify({
      ...x,
      choice: {
        ...x.choice,
        cardInstanceIds: [...x.choice.cardInstanceIds].sort(),
      },
    });
  return JSON.stringify(x);
};

type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === "function") continue;
    if (v === null || typeof v !== "object") f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype)
      f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
function copyFields(f: Fields | null, to: any) {
  for (const { k, inst, v } of f ?? []) {
    if (!inst)
      to[k] = v !== null && typeof v === "object" ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === "object")
      Object.assign(to[k], structuredClone(v));
  }
  return to;
}
const allCards = (s: GameState) =>
  Object.values(s.corp.servers).flatMap((v) => [...v.ice, ...v.root]);
type Entry = "act" | "rez" | "off";
type Asked = {
  side: "corp" | "runner";
  entry: Entry;
  s: GameState;
  fields: Fields | null;
  rezIds: string[] | null;
  real: string;
};

function trees(): Record<"play" | Asker, string> {
  rmSync(root, { recursive: true, force: true });
  for (const sha of [BASE, ARM])
    for (let tries = 0; ; tries++) {
      try {
        execSync(`git cat-file -e ${sha}^{commit}`, { stdio: "ignore" });
        break;
      } catch {
        try {
          execSync(`git fetch --depth 1 origin ${sha}`, { stdio: "ignore" });
        } catch (e) {
          if (tries >= 8) throw e;
          Atomics.wait(
            new Int32Array(new SharedArrayBuffer(4)),
            0,
            0,
            1000 + 700 * (shard % 4),
          );
        }
      }
    }
  const dirs = {
    play: join(root, "play"),
    parent: join(root, "parent"),
    arm: join(root, "arm"),
  };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  execSync(`git archive ${ARM} src | tar -x -C ${dirs.arm}`);
  return dirs;
}

type Extra = { board: any; lines: any; tp: any };

async function main() {
  const dirs = trees();
  const sw: Record<
    string,
    { s: { on: boolean; failures: string[] }; d: { failures: string[] } }
  > = {};
  const X: Record<string, Extra> = {};
  const load = async (n: string, dir: string) => {
    const t = await loadTree(n, dir);
    const { swallowed } = await import(
      /* @vite-ignore */ join(dir, "src/ai/stepCounts.ts")
    );
    const { dealTripwire } = await import(
      /* @vite-ignore */ join(dir, "src/core/engine/helpers.ts")
    );
    X[n] = {
      board: await import(/* @vite-ignore */ join(dir, "src/ai/board.ts")),
      lines: await import(/* @vite-ignore */ join(dir, "src/ai/corp/lines.ts")),
      tp: await import(/* @vite-ignore */ join(dir, "src/ai/turnPlanner.ts")),
    };
    swallowed.on = true;
    sw[n] = { s: swallowed, d: dealTripwire };
    return t;
  };
  const swN = (n: string) => sw[n].s.failures.length + sw[n].d.failures.length;
  const T: Record<string, Tree> = {};
  for (const n of ["play", ...ASKERS] as const) T[n] = await load(n, dirs[n]);
  const core = T.play.core;
  const typeOf = (c: any) => core.cardDef(c).type_code as string;
  const isTrap = (c: any) => !!T.parent.runs.isTrap?.(c.cardCode);
  /** What a remote's root holds: empty, upgrade (upgrades only), agenda, trap, asset (asset or trap wins over upgrade). */
  const rootKind = (v: any): string => {
    if (!v.root.length) return "empty";
    if (v.root.some((c: any) => typeOf(c) === "agenda")) return "agenda";
    if (v.root.some((c: any) => typeOf(c) === "asset" && isTrap(c)))
      return "trap";
    if (v.root.some((c: any) => typeOf(c) === "asset")) return "asset";
    if (v.root.every((c: any) => typeOf(c) === "upgrade")) return "upgrade";
    return "other";
  };
  /** A pick's class (S5 named reads): a Corp install by card type and destination; anything else by its type. */
  const classOf = (s: GameState, pick: string): string => {
    const a = JSON.parse(pick);
    if (!a) return "null";
    if (a.type !== "INSTALL_CARD" || a.player !== "corp") return a.type;
    const card = s.corp.hq.find((c) => c.instanceId === a.cardInstanceId);
    if (!card) return "INSTALL:notHq";
    const server =
      a.asNewRemote || !a.targetServerId
        ? null
        : s.corp.servers[a.targetServerId];
    const dest = !server
      ? "new"
      : !server.isRemote
        ? "central"
        : `${server.ice.length ? "iced" : "bare"}-${rootKind(server)}`;
    const ct = typeOf(card);
    // F154's path: an asset into an iced empty remote with no agenda in HQ
    const noHqAgenda =
      ct === "asset" &&
      dest === "iced-empty" &&
      !s.corp.hq.some((c) => typeOf(c) === "agenda")
        ? ":noHqAgenda"
        : "";
    return `${ct}>${dest}${noHqAgenda}`;
  };

  /** The census of a Corp main board (untimed): owners, stakes and the cliff, as the deciding Corp reads it. */
  const census = (s: GameState) => {
    const read = (
      n: Asker,
      b: GameState,
      fn: (view: GameState, t: Tree, x: Extra) => any,
    ) => {
      const t = T[n];
      t.clear();
      const view = X[n].tp.corpDecisionView(b);
      return t.pricing.asSide("corp", () =>
        t.handValues.inDecision(view, "corp", () => fn(view, t, X[n])),
      );
    };
    const res: any = {};
    // Owners (parent tree): the valuation's old mainRemote against placement's scoringRemote
    read("parent", s, (view) => {
      const old = X.parent.board.mainRemote(view)?.id ?? null;
      const own = X.parent.lines.scoringRemote(view)?.id ?? null;
      const eligible = Object.values(view.corp.servers).filter(
        (v: any) =>
          v.isRemote &&
          v.ice.length > 0 &&
          !v.root.some((c: any) => typeOf(c) === "asset"),
      ) as any[];
      const top = Math.max(0, ...eligible.map((v) => v.ice.length));
      const tied = eligible.filter((v) => v.ice.length === top).length;
      const ownV = own ? view.corp.servers[own] : null;
      const held = (v: any) =>
        v.root.some(
          (c: any) =>
            typeOf(c) === "agenda" || (c.advancementCounters ?? 0) > 0,
        );
      res.owner = {
        old,
        own,
        tied,
        ownKind: ownV ? rootKind(ownV) : null,
        why:
          old === own
            ? null
            : ownV && held(ownV) && !held(view.corp.servers[old!])
              ? "agendaTie"
              : "numTie",
      };
    });
    // Stakes: every remote, parent against arm
    const stakes = (n: Asker) =>
      read(n, s, (view, t) =>
        Object.fromEntries(
          Object.values(view.corp.servers)
            .filter((v: any) => v.isRemote)
            .map((v: any) => [v.id, t.iceValues.serverStake(view, v)]),
        ),
      );
    const sp = stakes("parent");
    const sa = stakes("arm");
    res.stake = Object.keys(sp)
      .filter((id) => Math.abs((sp[id] ?? 0) - (sa[id] ?? 0)) > 1e-6)
      .map((id) => ({
        id,
        kind: rootKind(s.corp.servers[id]),
        ice: s.corp.servers[id].ice.length,
        p: r2(sp[id]),
        a: r2(sa[id]),
      }));
    // The cliff: each iced remote holding a non-agenda card, its ice's worth as is and emptied, both trees
    res.cliff = Object.values(s.corp.servers)
      .filter(
        (v: any) =>
          v.isRemote &&
          v.ice.length > 0 &&
          v.root.length > 0 &&
          !v.root.some((c: any) => typeOf(c) === "agenda"),
      )
      .map((v: any) => {
        const emptied: GameState = {
          ...s,
          corp: {
            ...s.corp,
            servers: { ...s.corp.servers, [v.id]: { ...v, root: [] } },
          },
        };
        const worth = (n: Asker, b: GameState) =>
          read(n, b, (view, t) =>
            view.corp.servers[v.id].ice.reduce(
              (x: number, c: any) => x + t.iceValues.iceWorth(view, c, "corp"),
              0,
            ),
          );
        const p = [worth("parent", s), worth("parent", emptied)];
        const a = [worth("arm", s), worth("arm", emptied)];
        return {
          id: v.id,
          kind: rootKind(v),
          ice: v.ice.length,
          p: p.map(r2),
          a: a.map(r2),
          pj: r2(p[1] - p[0]),
          aj: r2(a[1] - a[0]),
        };
      });
    return res;
  };

  const mine: {
    pool: string;
    seed: string | number;
    deal?: any;
    file?: string;
  }[] = [];
  for (const pool of POOLS.filter((p) => p !== "human"))
    for (const { d } of dealsOf([pool], DEALS))
      mine.push({ pool, seed: d.seed, deal: d });
  if (POOLS.includes("human"))
    for (const f of readdirSync(HUMAN_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort())
      if (!DEALS.length || DEALS.includes(f))
        mine.push({ pool: "human", seed: f, file: join(HUMAN_DIR, f) });
  const mineHere = mine.filter((_, k) => k % shards === shard);
  out({
    kind: "start",
    shard,
    shards,
    base: BASE,
    arm: ARM,
    sources: mineHere.length,
    rss: Math.round(process.memoryUsage().rss / 1e6),
    loadS: Math.round((Date.now() - started) / 1000),
  });

  for (const src of mineHere) {
    const { pool, seed } = src;
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: "cut", pool, seed });
      continue;
    }
    try {
      const dec: Record<string, { n: number; ms: Record<Asker, number> }> = {};
      const diffs: Record<string, unknown>[] = [];
      const moved: Record<string, number> = {};
      const picks: Record<Asker, Record<string, number>> = {
        parent: {},
        arm: {},
      };
      const first: Record<string, Record<string, unknown> | null> = {
        runner: null,
        corp: null,
      };
      const swallowedBy: Record<string, number> = {};
      // Census tallies: boards, owner differences, ties deciding, owner kinds, stake moves, cliffs
      const cen = {
        boards: 0,
        ownerDiff: 0,
        agendaTie: 0,
        numTie: 0,
        tieDecides: 0,
        ownKind: {} as Record<string, number>,
        stakeBoards: 0,
        stakeBy: {} as Record<string, number>,
        cliffRemotes: 0,
        cliffP: 0,
        cliffA: 0,
        cliffBoardsP: 0,
        cliffBoardsA: 0,
        cliffByKind: {} as Record<string, [number, number, number]>,
        jumpP: 0,
        jumpA: 0,
        maxP: 0,
        maxA: 0,
        errs: 0,
      };
      const cenEx: Record<string, unknown>[] = [];
      let copyDiff = 0;
      let step = 0;
      let late = false;
      const inc = (o: Record<string, number>, k: string, n = 1) =>
        (o[k] = (o[k] ?? 0) + n);

      const ask = (n: Asker, x: Asked): { pick: string; ms: number } => {
        const t = T[n];
        t.clear();
        const agent = copyFields(x.fields, t.createAgent(x.side, "normal"));
        const s2 = structuredClone(x.s);
        const before = swN(n);
        const t0 = performance.now();
        let a: GameAction | null;
        if (x.entry === "rez")
          a = agent.chooseRez
            ? agent.chooseRez(
                s2,
                x
                  .rezIds!.map(
                    (id) => allCards(s2).find((y) => y.instanceId === id)!,
                  )
                  .filter(Boolean),
              )
            : null;
        else if (x.entry === "off")
          a = agent.chooseOffTurn ? agent.chooseOffTurn(s2) : null;
        else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        if (swN(n) > before)
          swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - before;
        return { pick: pickKey(a), ms };
      };

      const decision = (x: Asked) => {
        if (late || (Date.now() - started) / 60000 > MAX_MIN) {
          late = true;
          return;
        }
        const s = x.s;
        const isMain =
          x.entry === "act" && x.side === "corp" && corpMain(core, s);
        const kind =
          x.entry !== "act"
            ? x.entry
            : core.activePrompt(s)
              ? "prompt"
              : isMain
                ? "main"
                : x.side === "runner" &&
                    !s.activeRun &&
                    s.activePlayer === "runner"
                  ? "main"
                  : "other";
        const k = `${x.side}:${kind}`;
        const h =
          (typeof seed === "number"
            ? seed
            : [...seed].reduce(
                (v, ch) => (v * 31 + ch.charCodeAt(0)) % 1e6,
                7,
              )) *
            31 +
          step * 131;
        const order: Asker[] = h % 2 ? ["parent", "arm"] : ["arm", "parent"];
        const res = {} as Record<Asker, { pick: string; ms: number }>;
        for (const n of order) res[n] = ask(n, x);
        const D = (dec[k] ??= { n: 0, ms: { parent: 0, arm: 0 } });
        D.n++;
        for (const n of ASKERS) D.ms[n] += res[n].ms;
        if (x.real && res.parent.pick !== pickKey(JSON.parse(x.real)))
          copyDiff++;
        if (isMain)
          for (const n of ASKERS) inc(picks[n], classOf(s, res[n].pick));
        if (res.parent.pick !== res.arm.pick) {
          const pc = classOf(s, res.parent.pick);
          const ac = classOf(s, res.arm.pick);
          inc(moved, `${k}|${pc} > ${ac}`);
          const row = {
            step,
            T: s.turnNumber,
            k,
            parent: pc,
            arm: ac,
            raw: [res.parent.pick.slice(0, 200), res.arm.pick.slice(0, 200)],
          };
          first[x.side] ??= row;
          if (diffs.length < KEEP) diffs.push(row);
        }
        if (isMain) {
          try {
            const c = census(s);
            cen.boards++;
            if (c.owner.old !== c.owner.own) {
              cen.ownerDiff++;
              (cen as any)[c.owner.why]++;
            }
            if (c.owner.tied > 1) cen.tieDecides++;
            inc(cen.ownKind, String(c.owner.ownKind));
            if (c.stake.length) cen.stakeBoards++;
            for (const st of c.stake)
              inc(cen.stakeBy, `${st.kind}:${st.a > st.p ? "up" : "down"}`);
            let bp = false;
            let ba = false;
            for (const cl of c.cliff) {
              cen.cliffRemotes++;
              const K = (cen.cliffByKind[cl.kind] ??= [0, 0, 0]);
              K[0]++;
              if (cl.pj > CLIFF) {
                cen.cliffP++;
                K[1]++;
                bp = true;
                cen.jumpP += cl.pj;
                cen.maxP = Math.max(cen.maxP, cl.pj);
              }
              if (cl.aj > CLIFF) {
                cen.cliffA++;
                K[2]++;
                ba = true;
                cen.jumpA += cl.aj;
                cen.maxA = Math.max(cen.maxA, cl.aj);
              }
            }
            if (bp) cen.cliffBoardsP++;
            if (ba) cen.cliffBoardsA++;
            const moves = c.stake.length || c.owner.old !== c.owner.own;
            if (
              moves
                ? cenEx.filter((e) => e.moves).length < 4
                : cenEx.filter((e) => !e.moves).length < 2 &&
                  c.cliff.some((cl: any) => cl.aj > CLIFF)
            )
              cenEx.push({ moves: !!moves, step, T: s.turnNumber, ...c });
          } catch (e) {
            if (cen.errs++ < 3)
              out({
                kind: "censusError",
                pool,
                seed,
                step,
                error: String((e as Error)?.stack ?? e).slice(0, 400),
              });
          }
        }
      };

      if (pool !== "human") {
        const play = T.play;
        play.clear();
        const d = src.deal;
        const c = DECK_POOL.find(
          (x) => x.side === "corp" && x.name === d.corpDeck,
        );
        const r = DECK_POOL.find(
          (x) => x.side === "runner" && x.name === d.runnerDeck,
        );
        if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
        const agents: Record<"corp" | "runner", any> = {
          corp: play.createAgent("corp", "normal"),
          runner: play.createAgent("runner", "normal"),
        };
        const g = new play.GameRunner(
          play.core.createInitialGameState(
            play.decks.deckGameSetup(d.seed, c, r),
          ),
          agents,
        );
        let asked: Asked[] = [];
        for (const side of ["corp", "runner"] as const) {
          const ag = agents[side];
          const act = ag.chooseAction.bind(ag);
          ag.chooseAction = (s: GameState) => {
            const at = {
              side,
              entry: "act" as Entry,
              s: structuredClone(s),
              fields: snapshot(ag),
              rezIds: null,
            };
            const a = act(s);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
          if (side === "corp" && ag.chooseRez) {
            const rez = ag.chooseRez.bind(ag);
            ag.chooseRez = (s: GameState, cards: any[]) => {
              const at = {
                side,
                entry: "rez" as Entry,
                s: structuredClone(s),
                fields: snapshot(ag),
                rezIds: cards.map((y: any) => y.instanceId),
              };
              const a = rez(s, cards);
              asked.push({ ...at, real: JSON.stringify(a ?? null) });
              return a;
            };
          }
          if (side === "runner" && ag.chooseOffTurn) {
            const off = ag.chooseOffTurn.bind(ag);
            ag.chooseOffTurn = (s: GameState) => {
              const at = {
                side,
                entry: "off" as Entry,
                s: structuredClone(s),
                fields: snapshot(ag),
                rezIds: null,
              };
              const a = off(s);
              asked.push({ ...at, real: JSON.stringify(a ?? null) });
              return a;
            };
          }
        }
        const t0 = Date.now();
        for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) decision(x);
          if (!more) break;
        }
        out({
          kind: "deal",
          pool,
          seed,
          steps: step,
          T: g.state.turnNumber,
          winner: g.state.winner ?? null,
          late,
          wallS: Math.round((Date.now() - t0) / 1000),
          dec: rounded(dec),
          moved,
          picks,
          first,
          diffs,
          cen: roundCen(cen),
          cenEx,
          copyDiff,
          swallowedBy,
          swallowedPlay: swN("play"),
        });
      } else {
        const report = JSON.parse(readFileSync(src.file!, "utf8"));
        if (!report.moves?.length) {
          out({ kind: "deal", pool, seed, skipped: "no moves" });
          continue;
        }
        let s: GameState = core.createInitialGameState(
          T.play.decks.deckGameSetup(
            report.config.seed,
            report.config.corpDeck,
            report.config.runnerDeck,
          ),
        );
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === "state") s = structuredClone(report.state);
        let bad = 0;
        const t0 = Date.now();
        for (const move of report.moves as GameAction[]) {
          const side = (move as any).player as "corp" | "runner";
          if (
            (side === "corp" || side === "runner") &&
            !core.activePrompt(s) &&
            !s.winner
          )
            decision({
              side,
              entry: "act",
              s: structuredClone(s),
              fields: null,
              rezIds: null,
              real: "",
            });
          try {
            s = core.executeAction(s, move);
          } catch {
            bad++;
            break;
          }
          step++;
        }
        out({
          kind: "deal",
          pool,
          seed,
          steps: step,
          T: s.turnNumber,
          winner: s.winner ?? null,
          late,
          wallS: Math.round((Date.now() - t0) / 1000),
          dec: rounded(dec),
          moved,
          picks,
          first,
          diffs,
          cen: roundCen(cen),
          cenEx,
          replayBroke: bad,
          swallowedBy,
        });
      }
    } catch (e) {
      out({
        kind: "error",
        pool,
        seed,
        error: String((e as Error)?.stack ?? e).slice(0, 600),
      });
    }
  }
  out({
    kind: "end",
    shard,
    minutes: Math.round((Date.now() - started) / 6000) / 10,
  });
}

const rounded = (
  dec: Record<string, { n: number; ms: Record<Asker, number> }>,
) =>
  Object.fromEntries(
    Object.entries(dec).map(([k, v]) => [
      k,
      {
        n: v.n,
        ms: Object.fromEntries(
          Object.entries(v.ms).map(([a, m]) => [a, Math.round(m)]),
        ),
      },
    ]),
  );
const roundCen = (c: any) => ({
  ...c,
  jumpP: r2(c.jumpP),
  jumpA: r2(c.jumpA),
  maxP: r2(c.maxP),
  maxA: r2(c.maxA),
});

main().then(
  () => process.exit(0),
  (e) => {
    out({
      kind: "fatal",
      error: String((e as Error)?.stack ?? e).slice(0, 800),
    });
    process.exit(1);
  },
);
