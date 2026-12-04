/**
 * L-02 item 35's lockstep (brief netrunner-ai/runner-rework/briefs/rd-l02-35-payout.md rev 0 with the coordinator's rulings,
 * Bar 1). Measurement only; nothing in src. A copy of scripts/runner-rework/rd-part5/lockstep.ts with its tag redone (same
 * four trees: play and parent BASE's src, tip and bare this checkout's, the tip with the tag patch). The tip counts:
 *   'profiled'  the owner priced a profiled Runner card by its payouts (cardValues.ts runnerCardValue: Telework Contract,
 *               Open Market, on the board, in the tag clock and in the grip).
 * Corp class: 'corpReply' (a fire while the Corp answered). Moved Corp picks are listed (kind 'corpMove').
 * Bar 1 (ruled 2026-12-04 04:07Z): 0 first differences, either side, tagged or not (play identical by RULE-SPLIT-STRUCTURE);
 * any moved pick is a stop and goes to the coordinator with its board. `impure` 0; copy check 0; time within +3% each side.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/rd-l02-35/lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rd-l02-35/lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/runner-rework/rd2c/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { GameAction, GameState } from "../../../src/core";
import { ALL_DECKS } from "../../nsg-sample-decks";
import { NRDB_TEST_DECKS } from "../../nrdb-test-decks";
import { loadTree, type Tree } from "../facts-trees";
import { dealsOf, readArgs } from "../../untangle/trees";

readArgs();
const BASE = process.env.BASE ?? "";
if (!/^[0-9a-f]{40}$/.test(BASE))
  throw new Error("BASE=<full sha> is required");
const [shard, shards] = (process.env.SHARD ?? "0/1").split("/").map(Number);
const root = resolve(
  process.env.TROOT ?? "node_modules/.cache/rdl02-lockstep",
  String(shard),
);
const POOLS = (process.env.POOL ?? "batch,nrdb,human").split(",");
const DEALS = (process.env.DEALS ?? "").split(",").filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const HUMAN_DIR = process.env.HUMAN_DIR ?? "tests/fixtures/human-games";
// Issue #82's own game (kept out of human-games so other threads' human-file counts don't move mid-round)
const EXTRA_HUMAN = (
  process.env.EXTRA_HUMAN ??
  "tests/fixtures/bug-report-82-maintenance-access.json"
)
  .split(",")
  .filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = "corp" | "runner";
type How = "act" | "window";
type TreeName = "play" | "parent" | "tip" | "bare";
type Asker = "parent" | "tip" | "bare";

/** A pick as text, a prompt's card list sorted (the same cards in another order are the same answer). */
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

/** umirror-count.ts snapshot/copyFields: plain data cloned, class instances by their fields, functions skipped. */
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
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst)
      to[k] = v !== null && typeof v === "object" ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === "object")
      Object.assign(to[k], structuredClone(v));
  }
  return to;
}

/** GameRunner.step's window: the side not taking its turn holds priority, no prompt open. */
const isWindow = (s: GameState): boolean =>
  s.pendingPrompts.length === 0 &&
  !!s.priority &&
  s.priority.holder !== s.activePlayer;
/** The tip's fires (globalThis.__RD2C): counted only while `on` (the tip's own answer). */
type Fires = {
  on: boolean;
  inner: boolean;
  fire: Record<string, number>;
};
const G = globalThis as any;
G.__RD2C = { on: false, inner: false, fire: {} } satisfies Fires;
G.__MEMOMISS = 0;
const R = (): Fires => G.__RD2C;
const fire = (tag: string) => {
  const r = R();
  if (r.on && !r.inner) r.fire[tag] = (r.fire[tag] ?? 0) + 1;
};
G.__rd2cFire = fire;
/** Every tree but play: memo misses (valueModel.ts memo's work()), read per answer. */
const MEMO_PATCH: [string, string, string] = [
  "ai/valueModel.ts",
  "  const value = work();",
  "  (globalThis as any).__MEMOMISS++;\n  const value = work();",
];
const g = "(globalThis as any)";
/** The tip only (each must match once; a mismatch stops the run). */
const TAG_PATCHES: [file: string, at: string, to: string][] = [
  // The owner priced a profiled Runner card by its payouts (L-02 item 35)
  [
    "ai/cardValues.ts",
    "  if (state && profile) {\n    if (hosted === undefined)",
    `  if (state && profile) {\n    ${g}.__rd2cFire('profiled');\n    if (hosted === undefined)`,
  ],
];
const patch = (dir: string, list: [string, string, string][]) => {
  for (const [f, at, to] of list) {
    const path = join(dir, "src", f);
    const text = readFileSync(path, "utf8");
    if (text.split(at).length !== 2)
      throw new Error(
        `a patch does not match once in ${dir}/${f}: ${at.slice(0, 70)}`,
      );
    writeFileSync(path, text.replace(at, to));
  }
};
/** What a moved 'other' pick is about: the active prompt's card and step, or the action's type. */
const aboutOf = (core: any, s: GameState, pick: string): string => {
  const p = core.activePrompt(s);
  if (p && "source" in p) return `${p.source.cardCode}:${p.source.step ?? ""}`;
  // an access_trash split by where the card sits (an installed card, or a card accessed in R&D/HQ/Archives) and the parent's
  // answer (the tip's is the other): the 2a trace of deal 1053 (Manegarm trashed from R&D at its installed worth)
  if (p?.kind === "access_trash") {
    const card = core.findCardAnywhere(s, p.cardInstanceId);
    const where =
      card && s.activeRun
        ? ["hq", "rd", "archives"].includes(s.activeRun.server) &&
          !Object.values(s.corp.servers).some((v: any) =>
            v.root?.some((x: any) => x?.instanceId === card.instanceId),
          )
          ? s.activeRun.server
          : "installed"
        : "?";
    return `access_trash:${where}:parent-${/"trash":true/.test(pick) ? "trash" : "keep"}`;
  }
  if (p) return p.kind;
  try {
    return JSON.parse(pick)?.type ?? "?";
  } catch {
    return "?";
  }
};

/** cMain, cWin, cOther (Corp); rMain, rRun, rWin (Runner). */
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (how === "window") return side === "corp" ? "cWin" : "rWin";
  if (side === "corp")
    return !s.activeRun &&
      s.activePlayer === "corp" &&
      !core.activePrompt(s) &&
      !s.turnStep
      ? "cMain"
      : "cOther";
  return s.activeRun ? "rRun" : "rMain";
}

function trees(): Record<TreeName, string> {
  rmSync(root, { recursive: true, force: true });
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: "ignore" });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: "ignore" });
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
    tip: join(root, "tip"),
    bare: join(root, "bare"),
  };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  cpSync(process.env.TIP_SRC ?? "src", join(dirs.tip, "src"), {
    recursive: true,
  });
  cpSync(process.env.TIP_SRC ?? "src", join(dirs.bare, "src"), {
    recursive: true,
  });
  patch(dirs.parent, [MEMO_PATCH]);
  patch(dirs.bare, [MEMO_PATCH]);
  patch(dirs.tip, [MEMO_PATCH, ...TAG_PATCHES]);
  return dirs;
}

async function main() {
  const dirs = trees();
  const T: Record<string, Tree & { po: any }> = {};
  for (const n of ["play", "parent", "tip", "bare"] as const) {
    const t = await loadTree(n, dirs[n]);
    // The same module (loadTree imported it by this path): rezCandidates for the window's candidates
    T[n] = {
      ...t,
      po: await import(/* @vite-ignore */ join(dirs[n], "src/ai/playout.ts")),
    };
  }
  // Red team L1 (findings 2026-12-04-rd-l02-35): the value sweep's readers, parent and tip (the same module instances
  // loadTree imported, by path)
  const V: Record<"parent" | "tip", any> = {} as any;
  for (const n of ["parent", "tip"] as const) {
    const m = (f: string) => import(/* @vite-ignore */ join(dirs[n], "src/ai", f));
    const [ev, hv, vm, pr] = [await m("evaluate.ts"), await m("handValues.ts"), await m("valueModel.ts"), await m("pricing.ts")];
    V[n] = { runnerRigValue: ev.runnerRigValue, tagLossPerTurn: ev.tagLossPerTurn, heldWorth: hv.heldWorth, frame: hv.inDecision, cardRate: vm.cardRate, asSide: pr.asSide };
  }
  const PROFILED = new Set(["30027", "35022"]);

  const sources: {
    pool: string;
    seed: number;
    corpDeck?: string;
    runnerDeck?: string;
    file?: string;
  }[] = [];
  for (const { pool, d } of dealsOf(
    POOLS.filter((p) => p !== "human"),
    DEALS,
  ))
    sources.push({
      pool,
      seed: d.seed,
      corpDeck: d.corpDeck,
      runnerDeck: d.runnerDeck,
    });
  if (POOLS.includes("human"))
    for (const f of readdirSync(HUMAN_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort()) {
      const seed = Number(f.replace(/\D+/g, "")) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed)))
        sources.push({ pool: "human", seed, file: join(HUMAN_DIR, f) });
    }
  if (POOLS.includes("human"))
    for (const f of EXTRA_HUMAN)
      if (!DEALS.length || DEALS.includes(f))
        sources.push({ pool: "human", seed: 82, file: f });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({
    kind: "start",
    shard,
    shards,
    base: BASE,
    sources: mine.length,
    rss: Math.round(process.memoryUsage().rss / 1e6),
    loadS: Math.round((Date.now() - started) / 1000),
  });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({
        kind: "cut",
        pool: source.pool,
        seed: source.seed,
        file: source.file,
      });
      continue;
    }
    try {
      type Dec = {
        n: number;
        parentMs: number;
        bareMs: number;
        parentMax: number;
        bareMax: number;
        parentMiss: number;
        bareMiss: number;
      };
      const dec: Record<string, Dec> = {};
      const diffs: Record<string, unknown>[] = [];
      const diffBy: Record<string, number> = {};
      const otherBy: Record<string, number> = {};
      let nDiff = 0;
      const classBoards: Record<string, number> = {};
      const fires: Record<string, number> = {};
      const impureAt: Record<string, unknown>[] = [];
      let impure = 0;
      let classTurn = -1;
      let copyDiff = 0;
      // L1: boards with either profiled card in the rig, grip or stack (the class count), values checked, values unequal
      const sweep = { boards: { rig: 0, grip: 0, stack: 0 }, checked: 0, unequal: 0, at: [] as Record<string, unknown>[] };
      let step = 0;
      let late = false;
      const core = T.parent.core;

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (
        n: Asker,
        s: GameState,
        side: Side,
        how: How,
        fields: Fields,
      ): { pick: string; ms: number; miss: number; fired?: string[] } => {
        const t = T[n];
        t.clear();
        // The tip's fires during this answer only
        Object.assign(R(), {
          on: n === "tip",
          inner: false,
          fire: {},
        });
        G.__MEMOMISS = 0;
        const agent = copyFields(fields, t.createAgent(side, "normal"));
        const s2 = structuredClone(s);
        const t0 = performance.now();
        let a: GameAction | null;
        if (how === "window") {
          const w = s2.priority!;
          const asked = t.core.wantsStop(s2, side, w);
          a = null;
          if (
            asked &&
            side === "corp" &&
            (w.step === "approach_ice" || w.step === "approach_server")
          )
            a = agent.chooseRez?.(s2, t.po.rezCandidates(s2, w.step)) ?? null;
          else if (asked && side === "runner" && w.step === "corp_action")
            a = agent.chooseOffTurn?.(s2) ?? null;
          a ??= { type: "PASS", player: side } as GameAction;
        } else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        const miss = G.__MEMOMISS as number;
        R().on = false;
        if (n !== "tip") return { pick: pickKey(a), ms, miss };
        return {
          pick: pickKey(a),
          ms,
          miss,
          fired: Object.keys(R().fire).sort(),
        };
      };

      const swept = new WeakSet<object>();
      /** L1: today's (parent) and the tip's values on a board holding Telework Contract or Open Market, required ===. */
      const sweepBoard = (s: GameState, k: string) => {
        if (swept.has(s)) return;
        swept.add(s);
        const r = s.runner;
        const where = {
          rig: [...r.rig.resources, ...r.rig.hardware, ...r.rig.programs].some((c) => PROFILED.has(c.cardCode)),
          grip: r.grip.some((c) => PROFILED.has(c.cardCode)),
          stack: r.stack.some((c) => PROFILED.has(c.cardCode)),
        };
        if (!where.rig && !where.grip && !where.stack) return;
        for (const w of ["rig", "grip", "stack"] as const) if (where[w]) sweep.boards[w]++;
        const read = (n: "parent" | "tip") => {
          const v = V[n];
          T[n].clear();
          const b = structuredClone(s);
          const inR = <X>(fn: () => X): X => v.asSide("runner", () => v.frame(b, "runner", fn));
          const inC = <X>(fn: () => X): X => v.asSide("corp", () => v.frame(b, "corp", fn));
          const vals: Record<string, number> = {
            rig: inR(() => v.runnerRigValue(b)),
            tagCorp: inC(() => v.tagLossPerTurn(b, "corp")),
            tagRunner: inR(() => v.tagLossPerTurn(b, "runner")),
            rateLater: inR(() => v.cardRate(b, "runner", "later")),
            rateNow: inR(() => v.cardRate(b, "runner", "now")),
          };
          for (const c of b.runner.grip) if (PROFILED.has(c.cardCode)) vals[`held:${c.instanceId}`] = inR(() => v.heldWorth(b, c, "runner"));
          return vals;
        };
        const a = read("parent");
        const t = read("tip");
        sweep.checked++;
        const off = Object.keys(a).filter((x) => !Object.is(a[x], t[x]));
        if (off.length) {
          sweep.unequal++;
          if (sweep.at.length < KEEP) sweep.at.push({ step, T: s.turnNumber, k, where, off: Object.fromEntries(off.map((x) => [x, [a[x], t[x]]])) });
        }
      };

      const decision = (
        s: GameState,
        side: Side,
        how: How,
        fields: Fields,
        real?: string,
      ) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        sweepBoard(s, k);
        const turnKey = s.turnNumber * 2 + (s.activePlayer === "corp" ? 0 : 1);
        const orders: Asker[][] = [
          ["parent", "tip", "bare"],
          ["bare", "parent", "tip"],
          ["tip", "bare", "parent"],
          ["parent", "bare", "tip"],
          ["tip", "parent", "bare"],
          ["bare", "tip", "parent"],
        ];
        const res = {} as Record<
          Asker,
          { pick: string; ms: number; miss: number; fired?: string[] }
        >;
        for (const n of orders[(source.seed * 31 + step * 131) % 6])
          res[n] = ask(n, s, side, how, fields);
        const fired = res.tip.fired ?? [];
        for (const f of fired)
          fires[`${side}:${f}`] = (fires[`${side}:${f}`] ?? 0) + 1;
        if (res.bare.pick !== res.tip.pick) {
          impure++;
          if (impureAt.length < KEEP)
            impureAt.push({
              step,
              T: s.turnNumber,
              k,
              fired,
              bare: res.bare.pick.slice(0, 200),
              tip: res.tip.pick.slice(0, 200),
            });
        }
        // The board's class: the tip's fires (Runner); a fire, by what it read (Corp)
        const cls =
          side === "runner"
            ? fired.join("+")
            : fired.length
              ? "corpReply"
              : "";
        if (cls) {
          classBoards[`${side}:${cls}`] =
            (classBoards[`${side}:${cls}`] ?? 0) + 1;
          classTurn = turnKey;
        }
        const D = (dec[k] ??= {
          n: 0,
          parentMs: 0,
          bareMs: 0,
          parentMax: 0,
          bareMax: 0,
          parentMiss: 0,
          bareMiss: 0,
        });
        D.n++;
        D.parentMs += res.parent.ms;
        D.bareMs += res.bare.ms;
        D.parentMax = Math.max(D.parentMax, res.parent.ms);
        D.bareMax = Math.max(D.bareMax, res.bare.ms);
        D.parentMiss += res.parent.miss;
        D.bareMiss += res.bare.miss;
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real)))
          copyDiff++;
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        // P1: every moved Corp pick, with what the Nov 5 failure would show (a money operation kept against a money run event)
        if (side === "corp") {
          const hqMoney = s.corp.hq
            .filter((c: any) => core.cardDef(c).type_code === "operation" && /gain/i.test(core.cardDef(c).text ?? ""))
            .map((c: any) => core.cardDef(c).title);
          const held = [...s.runner.grip, ...s.runner.rig.resources]
            .map((c: any) => c.cardCode)
            .filter((x: string) => ["35014", "35017", "30018"].includes(x));
          out({ kind: "corpMove", pool: source.pool, seed: source.seed, step, T: s.turnNumber, k, cls, corpCredits: s.corp.credits, runnerCredits: s.runner.credits, hqMoney, runnerMoneyRuns: held, parent: res.parent.pick.slice(0, 240), tip: res.tip.pick.slice(0, 240) });
        }
        const tag = `${k}:${cls || (classTurn === turnKey ? "sameTurn" : "other")}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
        otherBy[about] = (otherBy[about] ?? 0) + 1;
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({
            step,
            T: s.turnNumber,
            k,
            cls,
            fired,
            clicks: s.runner.clicks,
            run: run ? `${run.server}/${run.phase}` : null,
            window: s.priority?.step,
            parent: res.parent.pick.slice(0, 200),
            tip: res.tip.pick.slice(0, 200),
          });
        }
      };

      let turns = 0;
      let winner: string | null = null;
      if (source.pool !== "human") {
        const play = T.play;
        play.clear();
        const c = DECK_POOL.find(
          (x) => x.side === "corp" && x.name === source.corpDeck,
        );
        const r = DECK_POOL.find(
          (x) => x.side === "runner" && x.name === source.runnerDeck,
        );
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
        const agents: Record<Side, any> = {
          corp: play.createAgent("corp", "normal"),
          runner: play.createAgent("runner", "normal"),
        };
        const g = new play.GameRunner(
          play.core.createInitialGameState(
            play.decks.deckGameSetup(source.seed, c, r),
          ),
          agents,
        );
        let asked: {
          s: GameState;
          side: Side;
          fields: Fields;
          real: string;
        }[] = [];
        for (const side of ["corp", "runner"] as const) {
          const ag = agents[side];
          const f = ag.chooseAction.bind(ag);
          ag.chooseAction = (s: GameState) => {
            const at = { s: structuredClone(s), side, fields: snapshot(ag) };
            const a = f(s);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
        }
        for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
          const s: GameState = g.state;
          // A window: both trees answer it whole (stop or not, then the pick), before the play tree moves on
          if (isWindow(s)) {
            const side = s.priority!.holder as Side;
            decision(
              structuredClone(s),
              side,
              "window",
              snapshot(agents[side]),
            );
          }
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) decision(x.s, x.side, "act", x.fields, x.real);
          if (!more || late) break;
        }
        turns = g.state.turnNumber;
        winner = g.state.winner ?? null;
      } else {
        const report = JSON.parse(readFileSync(source.file!, "utf8"));
        let s: GameState = core.createInitialGameState(
          T.parent.decks.deckGameSetup(
            report.config.seed,
            report.config.corpDeck,
            report.config.runnerDeck,
          ),
        );
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === "state") s = report.state;
        T.parent.clear();
        const live: Record<Side, any> = {
          corp: T.parent.createAgent("corp", "normal"),
          runner: T.parent.createAgent("runner", "normal"),
        };
        for (const move of (report.moves ?? []) as GameAction[]) {
          if (late || step >= MAX_STEPS) break;
          const side = core.actingSide(s) as Side | null;
          if (side && !s.winner)
            decision(
              s,
              side,
              isWindow(s) ? "window" : "act",
              snapshot(live[side]),
            );
          s = core.executeAction(s, move);
          step++;
        }
        turns = s.turnNumber;
        winner = s.winner ?? null;
      }
      const r1 = (x: number) => Math.round(x);
      out({
        kind: "deal",
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        steps: step,
        T: turns,
        winner,
        late,
        dec: Object.fromEntries(
          Object.entries(dec).map(([k, v]) => [
            k,
            {
              n: v.n,
              parentMs: r1(v.parentMs),
              bareMs: r1(v.bareMs),
              parentMax: r1(v.parentMax),
              bareMax: r1(v.bareMax),
              parentMiss: v.parentMiss,
              bareMiss: v.bareMiss,
            },
          ]),
        ),
        nDiff,
        diffBy,
        diffs,
        otherBy,
        classBoards,
        fires,
        copyDiff,
        impure,
        impureAt,
        sweep,
      });
    } catch (e) {
      out({
        kind: "error",
        pool: source.pool,
        seed: source.seed,
        file: source.file,
        error: String((e as Error)?.stack ?? e).slice(0, 600),
      });
    }
  }
  out({ kind: "end", shard, minutes: Math.round(elapsed() * 10) / 10 });
}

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
