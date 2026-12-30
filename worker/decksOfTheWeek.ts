/**
 * Decks of the week: GET /api/decks-of-the-week?page=N returns one page (1 to
 * DOTW_PAGES, newest first) of NetrunnerDB's "Decklists of the Week" with each
 * deck's cards, for the import window.
 *
 * NetrunnerDB has no API for that list, so the deck ids are read from its HTML
 * and each deck comes from the public API. A published decklist's cards never
 * change, so each page is read once and kept in the CARD_ART bucket. Only the
 * first page is read again: NetrunnerDB tends to pick a deck on Monday, so on
 * Tuesday, then daily until the new one is there. New decks go on top of the
 * saved first page and none drop off it, so the older pages stay true. The
 * first request that finds a check due starts it and still gets the saved copy
 * at once. If a check fails, the saved page stays and the next try waits RETRY_MS.
 */
import { ArtBucket, CardArtEnv } from './cardArt';
import { DOTW_PAGES, DOTW_URL, type DecksOfTheWeek, type WeekDecklist } from '../src/data/decksOfTheWeekProtocol';

export const DECKLIST_API = 'https://netrunnerdb.com/api/2.0/public/decklist';
export const dotwKey = (page: number) => `decks-of-the-week/page-${page}.json`;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Tuesday noon UTC: morning in the Americas, with Monday over everywhere. */
const CHECK_DAY = 2;
const CHECK_HOUR = 12;
/** Never: an older page, once complete. */
const DONE = Number.MAX_SAFE_INTEGER;
const RETRY_MS = 15 * 60 * 1000;
/** A page lists 30; the cap keeps one check under the Worker's limit of 50 outgoing requests. */
const MAX_DECKS = 30;
const PARALLEL = 4;
const FETCH_TIMEOUT_MS = 10_000;

interface Saved {
  /** When NetrunnerDB is asked again (ms). */
  nextCheck: number;
  decks: WeekDecklist[];
}

interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
}

export const isDecksOfTheWeekPath = (pathname: string) => pathname === '/api/decks-of-the-week';

/** The decklist ids on the page, in its order. */
export function parseDotwPage(html: string): string[] {
  const ids = [...html.matchAll(/\/decklist\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\//g)].map(m => m[1]);
  return [...new Set(ids)].slice(0, MAX_DECKS);
}

/** The first Tuesday check after `now`. */
export function nextTuesday(now: number): number {
  const at = new Date(now);
  at.setUTCHours(CHECK_HOUR, 0, 0, 0);
  at.setUTCDate(at.getUTCDate() + ((CHECK_DAY - at.getUTCDay() + 7) % 7));
  return at.getTime() > now ? at.getTime() : at.getTime() + 7 * DAY_MS;
}

async function getOk(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}

async function fetchDecklist(id: string): Promise<WeekDecklist> {
  const body = (await (await getOk(`${DECKLIST_API}/${id}`)).json()) as {
    data?: { name: string; user_name?: string; date_creation?: string; cards: Record<string, number> }[];
  };
  const deck = body.data?.[0];
  if (!deck?.cards) throw new Error(`NetrunnerDB has no decklist ${id}`);
  return { id, name: deck.name, author: deck.user_name ?? '', date: deck.date_creation?.slice(0, 10) ?? '', cards: deck.cards };
}

async function readSaved(bucket: ArtBucket, page: number): Promise<Saved | null> {
  const hit = await bucket.get(dotwKey(page));
  return hit?.body ? ((await new Response(hit.body).json()) as Saved) : null;
}

const write = (bucket: ArtBucket, page: number, saved: Saved) =>
  bucket.put(dotwKey(page), new TextEncoder().encode(JSON.stringify(saved)).buffer as ArrayBuffer, { httpMetadata: { contentType: 'application/json' } });

/** Asks NetrunnerDB for the page again and saves it. Returns the decks to serve, the old ones if it failed. */
async function refresh(bucket: ArtBucket, page: number, old: WeekDecklist[]): Promise<WeekDecklist[]> {
  // Claimed first, so requests arriving meanwhile don't start a check of their own; it stands if this one fails
  await write(bucket, page, { nextCheck: Date.now() + RETRY_MS, decks: old });
  try {
    const ids = parseDotwPage(await (await getOk(`${DOTW_URL}/${page}`)).text());
    if (ids.length === 0) throw new Error('no decklists found on the page (has it been redesigned?)');
    const found = new Map(old.map(d => [d.id, d]));
    const wanted = ids.filter(id => !found.has(id));
    let failed = 0;
    let next = 0;
    const fetchNext = async () => {
      while (next < wanted.length) {
        const id = wanted[next++];
        try {
          found.set(id, await fetchDecklist(id));
        } catch (e) {
          failed++;
          console.error('Decks of the week:', (e as Error).message);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, fetchNext));
    const decks = [...ids.flatMap(id => found.get(id) ?? []), ...old.filter(d => !ids.includes(d.id))];
    if (decks.length === 0) return old;
    const now = Date.now();
    // Nothing new since last week: the pick is late, so look again tomorrow
    const late = old.length > 0 && wanted.length === 0;
    const nextCheck = failed ? now + RETRY_MS : page > 1 ? DONE : late ? now + DAY_MS : nextTuesday(now);
    await write(bucket, page, { nextCheck, decks });
    return decks;
  } catch (e) {
    console.error('Decks of the week:', (e as Error).message);
    return old;
  }
}

const unavailable = () => new Response('Decks of the week unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });

export async function handleDecksOfTheWeek(request: Request, env: CardArtEnv, ctx: Ctx): Promise<Response> {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const page = Number(new URL(request.url).searchParams.get('page') ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > DOTW_PAGES) return new Response('Not found', { status: 404 });
  const bucket = env.CARD_ART;
  // Nowhere to keep the list: NetrunnerDB would be asked on every visit, so don't
  if (!bucket) return unavailable();
  try {
    const saved = await readSaved(bucket, page);
    const due = !saved || Date.now() >= saved.nextCheck;
    let decks = saved?.decks ?? [];
    if (due && decks.length > 0) ctx.waitUntil(refresh(bucket, page, decks));
    else if (due) decks = await refresh(bucket, page, decks);
    if (decks.length === 0) return unavailable();
    return Response.json({ decks } satisfies DecksOfTheWeek, { headers: { 'Cache-Control': 'public, max-age=600' } });
  } catch (e) {
    console.error('Decks of the week:', (e as Error).message);
    return unavailable();
  }
}
