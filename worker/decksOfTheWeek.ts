/**
 * Decks of the week: GET /api/decks-of-the-week returns NetrunnerDB's current
 * page of "Decklists of the Week" with each deck's cards, for the import window.
 *
 * NetrunnerDB has no API for that page, so the deck ids are read from its HTML
 * and each deck comes from the public API. The result is kept in the CARD_ART
 * bucket and re-checked about once a day, on the first request that finds it
 * due (that request still gets the saved copy at once). A published decklist's
 * cards never change, so only decks new to the list are fetched. If a check
 * fails, the saved list stays and the next try waits RETRY_MS.
 */
import { ArtBucket, CardArtEnv } from './cardArt';
import type { DecksOfTheWeek, WeekDecklist } from '../src/data/decksOfTheWeek';

export const DOTW_PAGE = 'https://netrunnerdb.com/en/decklists/dotw';
export const DECKLIST_API = 'https://netrunnerdb.com/api/2.0/public/decklist';
export const DOTW_KEY = 'decks-of-the-week/v1.json';
const CHECK_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;
/** The page lists 30; the cap keeps one check under the Worker's limit of 50 outgoing requests. */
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

async function readSaved(bucket: ArtBucket): Promise<Saved | null> {
  const hit = await bucket.get(DOTW_KEY);
  return hit?.body ? ((await new Response(hit.body).json()) as Saved) : null;
}

const write = (bucket: ArtBucket, saved: Saved) =>
  bucket.put(DOTW_KEY, new TextEncoder().encode(JSON.stringify(saved)).buffer as ArrayBuffer, { httpMetadata: { contentType: 'application/json' } });

/** Asks NetrunnerDB for the list again and saves it. Returns the decks to serve, the old ones if it failed. */
async function refresh(bucket: ArtBucket, old: WeekDecklist[]): Promise<WeekDecklist[]> {
  // Claimed first, so requests arriving meanwhile don't start a check of their own; it stands if this one fails
  await write(bucket, { nextCheck: Date.now() + RETRY_MS, decks: old });
  try {
    const ids = parseDotwPage(await (await getOk(DOTW_PAGE)).text());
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
    const decks = ids.flatMap(id => found.get(id) ?? []);
    if (decks.length === 0) return old;
    await write(bucket, { nextCheck: Date.now() + (failed ? RETRY_MS : CHECK_MS), decks });
    return decks;
  } catch (e) {
    console.error('Decks of the week:', (e as Error).message);
    return old;
  }
}

const unavailable = () => new Response('Decks of the week unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });

export async function handleDecksOfTheWeek(request: Request, env: CardArtEnv, ctx: Ctx): Promise<Response> {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const bucket = env.CARD_ART;
  // Nowhere to keep the list: NetrunnerDB would be asked on every visit, so don't
  if (!bucket) return unavailable();
  try {
    const saved = await readSaved(bucket);
    const due = !saved || Date.now() >= saved.nextCheck;
    let decks = saved?.decks ?? [];
    if (due && decks.length > 0) ctx.waitUntil(refresh(bucket, decks));
    else if (due) decks = await refresh(bucket, decks);
    if (decks.length === 0) return unavailable();
    return Response.json({ decks } satisfies DecksOfTheWeek, { headers: { 'Cache-Control': 'public, max-age=600' } });
  } catch (e) {
    console.error('Decks of the week:', (e as Error).message);
    return unavailable();
  }
}
