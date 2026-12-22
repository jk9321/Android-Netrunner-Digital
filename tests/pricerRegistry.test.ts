import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * RULE-ONE-OWNER's gate for new pricers: every top-level function, const or class in src/ai whose body reads a learned
 * number (`P(K.<id>)`) or a measured table below is named in the registry (`docs/ai-priced-quantities.md`) or
 * `docs/code-map.md` as a backticked name, or is on NOT_REGISTERED with its reason. A failure lists, for each number the
 * new function reads, the registered functions that already read it and where the registry names them: read one of
 * those, or name the new function in its row (as an owner, a copy or a reader) with why it differs.
 */

/** Measured tables (self-play or human counts). A new measured table joins this list. */
const MEASURED_TABLES = ['PACE', 'ICE_PASS', 'ARCHIVES_CHOSEN_SHARE', 'BARE_REMOTE_AGENDA_SHARE', 'MEASURED_TURNS_LEFT', 'PAYOUT_RISK'];

/**
 * Functions that read such a number and are named in neither doc, keyed `file:name` (path under src/ai, no .ts), each
 * with why it is not a separate price. Shrink only: an entry the test no longer finds (renamed, gone, registered, or no
 * longer reading a number) fails until it is removed. A new pricer goes in the registry, not here.
 */
const NOT_REGISTERED: Record<string, string> = {
  // A learned number's own accessor or a helper inside its owner (params.ts names each entry's owner).
  'counterValues:paidOutRate': 'accessor of K.payoutWait (params owner PAYOUT_RISK; V10)',
  'effectValues:virusWait': 'accessor of K.payoutClickWait x K.virusWait (params owner VIRUS_WAIT; V10)',
  'effectValues:ownIce': 'which unrezzed ice the Corp can rez now (K.rezNowShare), an input of runSuccess (C3), not a price',
  'effectValues:placedOneWorth': "helper of placedCounterWorth, params owner of K.bluffShare/K.bluffFloor (an advance on an unknown asset)",
  'evaluate:tagClock': "the tag clock inside V7's tag price (params owner of K.tagClock*: Tag loss)",
  'handValues:heldFromPlayed': "V3's held-card input (params owners of K.soonNow/soonLater/handFloor: SOON, HAND_FLOOR)",
  'iceValues:protectsAt': "V5 iceWorth's unguarded-server share (K.iceUnguarded), the not-installed form of protectsIn",
  'iceValues:guardShare': "V5 iceWorth's unguarded-server share (params owner of K.iceUnguarded), protectsIn's share step",
  'iceValues:iceTypeOdds': 'ice types the Runner expects to meet (params owner of K.deckPrior, DECK_PRIOR); read by V22 breakerTypeWorth',
  'subroutineCosts:install': "accessor of K.subInstall, a SUB_ROWS row of the per-ice price (icePrice)",
  'iceCosts:weakIce': 'accessor of K.weakIce (params owner WEAK_ICE)',
  'synergy:buildOwn': "a card's synergy profile (params owner of K.synergy*: synergy.ts)",
  'synergy:keepBonus': "a card's synergy keep bonus (params owner of K.synergyLive: synergy.ts)",
  'valueModel:handFilter': 'accessor of K.handFilter (params owner handFilter)',
  'runner/walkWorth:labelPrice': "the walk's price of an effect it cannot carry, by SUB_RULES (K.subUnknown; params owner icePrice/subroutineCost)",
  'cardPlans:tagReady': 'params owner of K.tagReadyInHand/K.tagReadyNone (F181): can the Corp tag soon',
  'cardPlans:net': "a card plan's worth less its cost and a click (K.click, V2); a step of CARD_PLANS",
  // Card entries: one card's own formula, reading the shared numbers as inputs (card-specific by design). Not by name:
  // tests/cardAttribution.test.ts checks each card's price against the generic owners of the mechanics it declares.
  'cardPlans:CARD_PLANS': "Runner card plans: per-card formulas",
  'cards/downfall:DOWNFALL': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/elevation:ELEVATION': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/liberation:LIBERATION': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/midnightSun:MIDNIGHT_SUN': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/parhelion:PARHELION': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/systemGateway:SYSTEM_GATEWAY': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/vantagePoint:VANTAGE_POINT': 'the set\'s card entries: per-card formulas (priced against the generic owners in cardAttribution.test.ts)',
  'cards/elevation:azimatCredit': "Azimat's entry",
  'cards/elevation:sideHustleCredit': "Side Hustle's entry",
  'cards/elevation:gioanPower': "Gioan's entry",
  'cards/elevation:ingatanAgenda': "Ingatan's entry (its K.ice is V5's listed copy)",
  'cards/elevation:offTheBooksAgenda': "Off the Books' entry",
  'cards/elevation:nextBigThingAgenda': "The Next Big Thing's entry",
  'cards/elevation:proprionegationAgenda': "Proprionegation's entry",
  'cards/elevation:devadattaPower': "Devadatta's entry",
  'effectValues:pettyCashReplay': "Petty Cash's replay wait (K.payoutWait, V10)",
  'cards/systemGateway:redTeamCredit': "Red Team's entry",
  'cards/systemGateway:pennyshaverCredit': "Pennyshaver's entry",
  'cards/systemGateway:leechVirus': "Leech's entry",
};

const AI = new URL('../src/ai/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, new URL('..', import.meta.url)), 'utf8');
/** params.ts and pricing.ts define the learned numbers and their frame; they are not readers. */
const SKIP = new Set(['params.ts', 'pricing.ts']);
const DECL = /^(?:export )?(?:default )?(?:abstract )?(?:async )?(?:function\*? (\w+)|(?:const|let) (\w+)\b|class (\w+))/;
const NUMBER = new RegExp(`P\\(K\\.(\\w+)\\)|\\b(${MEASURED_TABLES.join('|')})\\b(?:\\.(\\w+))?`, 'g');
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");

interface Reader { key: string; name: string; numbers: string[] }

/** Every top-level declaration in src/ai that reads a learned or measured number, with the numbers it reads. */
function readers(): Reader[] {
  const files = (readdirSync(AI, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/')).filter(f => f.endsWith('.ts') && !SKIP.has(f));
  return files.flatMap(file => {
    const lines = readFileSync(new URL(file, AI), 'utf8').split('\n');
    const decls = lines.flatMap((line, at) => {
      const m = DECL.exec(line);
      return m ? [{ name: m[1] ?? m[2] ?? m[3], at }] : [];
    });
    return decls.flatMap(({ name, at }) => {
      if (MEASURED_TABLES.includes(name)) return [];
      let end = at + 1; // the declaration runs to the next line that starts at column 0 (not a closing bracket)
      while (end < lines.length && !/^[^\s})\]]/.test(lines[end])) end++;
      const numbers = [...new Set([...strip(lines.slice(at, end).join('\n')).matchAll(NUMBER)].map(m => (m[1] ? `K.${m[1]}` : m[3] ? `${m[2]}.${m[3]}` : m[2])))];
      return numbers.length ? [{ key: `${file.replace(/\.ts$/, '')}:${name}`, name, numbers }] : [];
    });
  });
}

/** Backticked names in the two docs (the span's first identifier), each with its first registry line. */
function registered(): Map<string, string> {
  const named = new Map<string, string>();
  for (const doc of ['docs/ai-priced-quantities.md', 'docs/code-map.md']) {
    let heading = '';
    read(doc).split('\n').forEach((line, i) => {
      if (line.startsWith('#')) heading = line.replace(/^#+ /, '');
      // the row a name sits in: a bold lead ("- **C3, ...:**"), a table row's first cell, else the section heading
      const row = /^- \*\*([^*:]+)/.exec(line)?.[1] ?? /^\| ([^|]+) \|/.exec(line)?.[1] ?? heading;
      const where = `${doc}:${i + 1} "${row.trim().slice(0, 60)}"`;
      // first mention, unless a later one sits in a numbered quantity row (V1-V27, concept rows C1-C7)
      for (const m of line.matchAll(/`([A-Za-z_]\w*)[^`\n]*`/g)) if (!named.has(m[1]) || (/^[VC]\d/.test(row) && !/"[VC]\d/.test(named.get(m[1])!))) named.set(m[1], where);
    });
  }
  return named;
}

/** params.ts's owner text for each learned entry. */
const paramOwners = (): Map<string, string> =>
  new Map([...read('src/ai/params.ts').matchAll(/id: "(\w+)"[\s\S]*?owner: "([^"]*)"/g)].map(m => [`K.${m[1]}`, m[2]]));

describe('AI pricer registry gate (RULE-ONE-OWNER, F272)', () => {
  const all = readers();
  const named = registered();

  it('names every src/ai function that reads a learned or measured number in the registry', () => {
    const owners = paramOwners();
    const fresh = all.filter(r => !named.has(r.name) && !(r.key in NOT_REGISTERED));
    const advice = fresh.map(r => {
      const lines = r.numbers.map(n => {
        const same = all.filter(o => o !== r && named.has(o.name) && o.numbers.includes(n)).slice(0, 6);
        const owner = owners.get(n) ? ` (params.ts owner: ${owners.get(n)})` : '';
        return `    ${n}${owner}: ${same.length ? same.map(o => `${o.name} [${named.get(o.name)}]`).join(', ') : 'no registered reader yet'}`;
      });
      return `  src/ai/${r.key} reads ${r.numbers.join(', ')}. Registered readers of the same numbers to check first:\n${lines.join('\n')}`;
    });
    expect(
      fresh.map(r => r.key),
      `A function in src/ai reads a learned or measured number but the registry does not name it (RULE-ONE-OWNER).\n` +
        `Read an existing owner below instead, or name this function in its row of docs/ai-priced-quantities.md (owner, copy or reader, and why it differs; the concept rows C1-C7 cover odds, run chance, steal price, turns until, next turn's money).\n` +
        advice.join('\n'),
    ).toEqual([]);
  });

  it('keeps NOT_REGISTERED to entries that still read a number and are still unregistered (shrink only)', () => {
    const live = new Set(all.filter(r => !named.has(r.name)).map(r => r.key));
    expect(Object.keys(NOT_REGISTERED).filter(key => !live.has(key)), 'remove these entries from NOT_REGISTERED').toEqual([]);
  });

  it('finds every measured table it scans for, and their readers', () => {
    const src = (readdirSync(AI, { recursive: true }) as string[]).filter(f => f.endsWith('.ts')).map(f => readFileSync(new URL(f, AI), 'utf8')).join('\n');
    expect(MEASURED_TABLES.filter(t => !new RegExp(`^(?:export )?const ${t}\\b`, 'm').test(src)), 'a measured table was renamed or removed: update MEASURED_TABLES').toEqual([]);
    expect(all.length).toBeGreaterThan(100);
  });
});
