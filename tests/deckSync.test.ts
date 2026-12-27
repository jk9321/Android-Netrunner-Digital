/**
 * Saved decks in step between devices: several browsers (their own storage,
 * the page's own merge) against the real Worker code on SQLite. Each row of
 * the plan's merge table has a test, then random play checks nothing is lost.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { applyResponse, freshState, needsFullPull, nextChanges, pendingChanges } from '../src/account/merge';
import type { SyncState } from '../src/account/merge';
import { MAX_DECKS, SyncDeck, toSyncDeck } from '../src/account/protocol';
import { cleanUp, withTables } from '../worker/accounts/db';
import { MAX_MARKERS, parseSync, syncDecks } from '../worker/accounts/decks';
import { fakeD1 } from './fakeD1';

let db: ReturnType<typeof fakeD1>;
let clock = 1_000;
let made = 0;

const deck = (id: string, name = id, copies = 3): SyncDeck => ({ id, name, side: 'corp', identity: 'Weyland Consortium: Built to Last', cards: { 'Hedge Fund': copies } });

class Device {
  entries: unknown[] = [];
  state: SyncState = freshState('acc');
  full: string[] = [];
  save(d: SyncDeck) {
    const at = this.entries.findIndex(e => (e as SyncDeck).id === d.id);
    if (at < 0) this.entries = [...this.entries, d];
    else this.entries = this.entries.map((e, i) => (i === at ? d : e));
    delete this.state.deleted[d.id];
  }
  remove(id: string) {
    this.entries = this.entries.filter(e => (e as SyncDeck).id !== id);
    this.state.deleted[id] = this.state.base[id]?.rev ?? 0;
  }
  /** Sends one request; `meanwhile` happens here before the answer arrives. `lost`: the answer never does. */
  async round({ meanwhile, lost }: { meanwhile?: () => void; lost?: boolean } = {}) {
    const sent = nextChanges(this.entries, this.state, new Set(this.full));
    const request = parseSync(JSON.parse(JSON.stringify({ account: 'acc', since: needsFullPull(this.entries, this.state) ? 0 : Math.max(0, this.state.cursor), changes: sent })));
    expect(request).not.toBeNull();
    const res = await syncDecks(db, 'acc', request!, clock++);
    this.full.push(...res.full);
    meanwhile?.();
    if (lost) return;
    const merged = applyResponse(this.entries, this.state, sent, JSON.parse(JSON.stringify(res)), () => `copy-${++made}`);
    this.entries = merged.entries;
    this.state = merged.state;
  }
  async sync() {
    for (let i = 0; i < 12; i++) {
      await this.round();
      if (pendingChanges(this.entries, this.state).every(c => this.full.includes(c.id))) return;
    }
    throw new Error('never settled');
  }
  get names() {
    return this.entries.map(e => `${(e as SyncDeck).name}:${Object.values((e as SyncDeck).cards)[0]}`).sort();
  }
}

let phone: Device;
let laptop: Device;

beforeEach(async () => {
  db = fakeD1();
  made = 0;
  await withTables(db, async () => void (await db.prepare(`INSERT INTO accounts (id, created_at) VALUES ('acc', 0)`).run()));
  phone = new Device();
  laptop = new Device();
  phone.save(deck('a'));
  await phone.sync();
  await laptop.sync();
  expect(laptop.names).toEqual(['a:3']);
});

const both = async () => {
  await phone.sync();
  await laptop.sync();
  await phone.sync();
  expect(phone.names).toEqual(laptop.names);
  return phone.names;
};

describe('a device that has synced before', () => {
  it('uploads an edit made here, and downloads one made there', async () => {
    phone.save(deck('a', 'a', 2));
    expect(await both()).toEqual(['a:2']);
  });

  it('keeps both when both edited', async () => {
    phone.save(deck('a', 'a', 1));
    laptop.save(deck('a', 'a', 2));
    expect(await both()).toEqual(['a (from this device):2', 'a:1']);
  });

  it('makes no copy when both made the same edit', async () => {
    phone.save(deck('a', 'a', 2));
    laptop.save(deck('a', 'a', 2));
    expect(await both()).toEqual(['a:2']);
  });

  it('deletes everywhere, and an old device cannot bring the deck back', async () => {
    phone.remove('a');
    expect(await both()).toEqual([]);
    expect(laptop.state.base).toEqual({});
  });

  it('keeps the edited deck when it was deleted here', async () => {
    phone.save(deck('a', 'a', 2));
    laptop.remove('a');
    expect(await both()).toEqual(['a:2']);
  });

  it('keeps the edited deck when it was deleted there', async () => {
    phone.remove('a');
    laptop.save(deck('a', 'a', 2));
    expect(await both()).toEqual(['a:2']);
  });

  it('fetches a deck that is missing but was never deleted', async () => {
    phone.save(deck('b'));
    await both();
    laptop.entries = laptop.entries.filter(e => (e as SyncDeck).id !== 'a');
    expect(await both()).toEqual(['a:3', 'b:3']);
  });

  it('fetches everything after the browser was cleared', async () => {
    laptop = new Device();
    expect(await both()).toEqual(['a:3']);
  });
});

describe('the first sync on a device', () => {
  it('combines both sets, folding exact copies into one', async () => {
    laptop = new Device();
    laptop.save(deck('other-id', 'a'));
    laptop.save(deck('c'));
    laptop.save({ ...deck('d'), name: 'a', cards: { Palisade: 1 } });
    expect(await both()).toEqual(['a:1', 'a:3', 'c:3']);
    expect(laptop.entries.map(e => (e as SyncDeck).id)).toEqual(['a', 'c', 'd']);
  });

  it('keeps two copies the player made on the same device', async () => {
    phone.save(deck('a2', 'a'));
    await both();
    laptop = new Device();
    laptop.save(deck('x', 'a'));
    laptop.save(deck('y', 'a'));
    expect(await both()).toEqual(['a:3', 'a:3']);
  });
});

describe('timing', () => {
  it('sends an edit made while a request was out', async () => {
    phone.save(deck('a', 'a', 2));
    await phone.round({ meanwhile: () => phone.save(deck('a', 'a', 1)) });
    expect(phone.names).toEqual(['a:1']);
    expect(await both()).toEqual(['a:1']);
  });

  it('sends a deletion made while the deck was being uploaded', async () => {
    phone.save(deck('b'));
    await phone.round({ meanwhile: () => phone.remove('b') });
    expect(await both()).toEqual(['a:3']);
  });

  it('settles without a copy when the answer to an upload was lost', async () => {
    phone.save(deck('a', 'a', 2));
    phone.save(deck('b'));
    await phone.round({ lost: true });
    expect(await both()).toEqual(['a:2', 'b:3']);
  });

  it('settles when the answer to a deletion was lost', async () => {
    phone.remove('a');
    await phone.round({ lost: true });
    expect(await both()).toEqual([]);
  });

  it('forgets a deck made and deleted before any sync', async () => {
    phone.save(deck('b'));
    phone.remove('b');
    expect(await both()).toEqual(['a:3']);
  });
});

describe('limits and odd data', () => {
  it('leaves entries it cannot sync alone', async () => {
    phone.entries = [...phone.entries, { nope: true }, 5, { id: 'broken', name: 'x' }];
    await phone.sync();
    expect(phone.entries.slice(1)).toEqual([{ nope: true }, 5, { id: 'broken', name: 'x' }]);
  });

  it('carries a deck with a card nobody here knows', async () => {
    phone.save({ ...deck('new'), cards: { 'Card From 2030': 2 } });
    expect(await both()).toEqual(['a:3', 'new:2']);
  });

  it('refuses new decks past the limit, and keeps them here', async () => {
    for (let i = 0; i < MAX_DECKS + 4; i++) phone.save(deck(`n${i}`));
    await phone.sync();
    expect(phone.full).toHaveLength(5);
    expect(phone.entries).toHaveLength(MAX_DECKS + 5);
    await laptop.sync();
    expect(laptop.entries).toHaveLength(MAX_DECKS);
    // With a batch and more refused, an edit still goes through
    for (let i = 0; i < 60; i++) phone.entries = [deck(`over${i}`), ...phone.entries];
    phone.save(deck('a', 'a', 1));
    await phone.sync();
    await laptop.sync();
    expect(laptop.names).toContain('a:1');
  });

  it('holds the limit whatever revision a change claims, and lets deletions make room', async () => {
    const send = (changes: { id: string; base: number; deck: SyncDeck | null }[]) => syncDecks(db, 'acc', { account: 'acc', since: 0, changes }, clock++);
    const lied = await send([{ id: 'x', base: 1, deck: deck('x') }, { id: 'y', base: 0, deck: null }]);
    expect([lied.accepted, lied.unknown]).toEqual([{}, ['x', 'y']]);
    const ids = Array.from({ length: MAX_DECKS + 9 }, (_, i) => `n${i}`);
    const res = await send(ids.map(id => ({ id, base: 0, deck: deck(id) })));
    expect(res.full).toEqual(ids.slice(MAX_DECKS - 1));
    // Bringing a deleted deck back takes room as well
    const gone = await send([{ id: 'n0', base: res.accepted.n0, deck: null }, { id: 'in', base: 0, deck: deck('in') }]);
    expect(Object.keys(gone.accepted).sort()).toEqual(['in', 'n0']);
    const back = { id: 'n0', base: gone.accepted.n0, deck: deck('n0') };
    expect((await send([back])).full).toEqual(['n0']);
    await send([{ id: 'n1', base: res.accepted.n1, deck: null }]);
    expect((await send([back])).accepted).toHaveProperty('n0');
    expect(db.raw.prepare(`SELECT COUNT(*) AS n FROM decks WHERE deleted_at IS NULL`).get()).toEqual({ n: MAX_DECKS });
  });

  it('forgets the oldest deletions, and never fills up with them', async () => {
    db.raw.exec(`INSERT INTO decks (account_id, id, rev, base, deleted_at) WITH RECURSIVE i(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < ${MAX_MARKERS + 50}) SELECT 'acc', 'old' || n, 0, 0, 1 FROM i`);
    phone.remove('a');
    await phone.sync();
    expect(db.raw.prepare(`SELECT COUNT(*) AS n FROM decks`).get()).toEqual({ n: MAX_MARKERS });
    expect(await both()).toEqual([]);
    phone.save(deck('new'));
    expect(await both()).toEqual(['new:3']);
  });

  it('uploads an edited deck again when the account has forgotten it', async () => {
    db.raw.exec(`DELETE FROM decks`);
    phone.save(deck('a', 'a', 1));
    laptop.remove('a');
    expect(await both()).toEqual(['a:1']);
  });

  it('refuses malformed requests', () => {
    const ok = { account: 'acc', since: 0, changes: [{ id: 'a', base: 0, deck: deck('a') }] };
    expect(parseSync(ok)).toEqual(ok);
    expect(parseSync({ ...ok, since: -1 })).toBeNull();
    expect(parseSync({ ...ok, changes: [{ id: 'b', base: 0, deck: deck('a') }] })).toBeNull();
    expect(parseSync({ ...ok, changes: [...ok.changes, ...ok.changes] })).toBeNull();
    expect(parseSync({ ...ok, changes: [{ id: 'a', base: 0 }] })).toBeNull();
    expect(toSyncDeck({ ...deck('a'), cards: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`A long card title ${i}`, 1])) })).toBeNull();
  });

  it("erases a deleted deck's contents after 30 days and still keeps it deleted", async () => {
    phone.remove('a');
    await phone.sync();
    const body = () => (db.raw.prepare(`SELECT body FROM decks WHERE id = 'a'`).get() as { body: string | null }).body;
    await cleanUp(db, clock + 29 * 86_400_000);
    expect(body()).not.toBeNull();
    await cleanUp(db, clock + 31 * 86_400_000);
    expect(body()).toBeNull();
    expect(await both()).toEqual([]);
  });
});

/** A small repeatable random source (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

it('loses no edit and settles the same everywhere, over random play on three devices', async () => {
  for (let seed = 1; seed <= 150; seed++) {
    const rand = random(seed);
    db.raw.exec(`DELETE FROM decks; UPDATE accounts SET version = 0`);
    const devices = [new Device(), new Device(), new Device()];
    // The last thing done to each version of a deck: an edit nobody deleted or edited over on the same device must survive
    const live = new Map<string, Set<number>>();
    let n = 0;
    const act = (d: Device) => {
      const ids = d.entries.map(e => (e as SyncDeck).id);
      const pick = ids[Math.floor(rand() * ids.length)];
      const stamp = ++n;
      const over = (id: string) => {
        const was = (d.entries.find(e => (e as SyncDeck).id === id) as SyncDeck).cards['Hedge Fund'];
        live.get('all')?.delete(was);
      };
      if (!live.has('all')) live.set('all', new Set());
      if (!pick || rand() < 0.35) d.save(deck(`s${seed}-${stamp}`, 'deck', stamp));
      else if (rand() < 0.6) {
        over(pick);
        d.save(deck(pick, 'deck', stamp));
      } else {
        over(pick);
        d.remove(pick);
        return;
      }
      live.get('all')!.add(stamp);
    };
    for (let step = 0; step < 40; step++) {
      const d = devices[Math.floor(rand() * 3)];
      const roll = rand();
      if (roll < 0.55) act(d);
      else if (roll < 0.65) await d.round({ lost: true });
      else if (roll < 0.75) await d.round({ meanwhile: () => act(d) });
      else await d.round();
    }
    for (let i = 0; i < 2; i++) for (const d of devices) await d.sync();
    const stamps = (d: Device) => d.entries.map(e => (e as SyncDeck).cards['Hedge Fund']).sort((a, b) => a - b);
    expect(stamps(devices[1]), `seed ${seed}`).toEqual(stamps(devices[0]));
    expect(stamps(devices[2]), `seed ${seed}`).toEqual(stamps(devices[0]));
    expect(new Set(stamps(devices[0])).size, `seed ${seed}: a version twice`).toBe(stamps(devices[0]).length);
    for (const s of live.get('all') ?? []) expect(stamps(devices[0]), `seed ${seed}: edit ${s} lost`).toContain(s);
  }
});
