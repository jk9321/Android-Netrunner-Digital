/**
 * Card art cache: GET /api/art/<code>.jpg serves NetrunnerDB's large card
 * image from the R2 bucket bound as CARD_ART (netrunner-card-art), so art
 * keeps loading when NetrunnerDB is down. On a miss (a card nobody has
 * looked at yet, e.g. a new set) it fetches the image from NetrunnerDB once,
 * stores it and returns it; after that NetrunnerDB is never asked again for
 * that card. scripts/card-art-cache.ts warms the bucket and re-checks it
 * against NetrunnerDB when a new set goes in (RULE-SET-ART-CACHE).
 *
 * Only card codes are accepted (12345.jpg, or 12345-0.jpg for a flip side),
 * so the route can't be used to fetch anything else. Without the binding, or
 * if R2 fails, the browser is redirected to NetrunnerDB as before; if neither
 * has the image the client shows its text-only card.
 */

/** The slice of the Workers R2 API this route uses. */
export interface ArtBucket {
  get(key: string): Promise<{ body: ReadableStream | null; httpEtag?: string } | null>;
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
}

export interface CardArtEnv {
  CARD_ART?: ArtBucket;
}

interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
}

const ART_PATH = /^\/api\/art\/(\d{5}(?:-\d)?)\.jpg$/;
export const NRDB_ART = 'https://card-images.netrunnerdb.com/v2/large';
/** Art almost never changes; a re-check after a new set rewrites the bucket, browsers pick it up within a week. */
const CACHE_CONTROL = 'public, max-age=604800, stale-while-revalidate=86400';

export const isArtPath = (pathname: string) => pathname.startsWith('/api/art/');
export const artKey = (code: string) => `large/${code}.jpg`;

function image(body: BodyInit | null, source: string, etag?: string): Response {
  const headers: Record<string, string> = { 'Content-Type': 'image/jpeg', 'Cache-Control': CACHE_CONTROL, 'X-Art-Source': source };
  if (etag) headers.ETag = etag;
  return new Response(body, { headers });
}

export async function handleCardArt(request: Request, env: CardArtEnv, ctx?: Ctx): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const match = ART_PATH.exec(new URL(request.url).pathname);
  if (!match) return new Response('Not found', { status: 404 });
  const code = match[1];
  const nrdbUrl = `${NRDB_ART}/${code}.jpg`;
  const bucket = env.CARD_ART;
  if (!bucket) return Response.redirect(nrdbUrl, 302);

  try {
    const hit = await bucket.get(artKey(code));
    if (hit?.body) return image(hit.body, 'r2', hit.httpEtag);
  } catch {
    return Response.redirect(nrdbUrl, 302);
  }

  let res: Response;
  try {
    res = await fetch(nrdbUrl);
  } catch {
    return new Response('Card art unavailable', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  const type = res.headers.get('Content-Type') ?? '';
  if (!res.ok || !type.startsWith('image/')) {
    return new Response('Card art unavailable', { status: res.status === 404 ? 404 : 502, headers: { 'Cache-Control': 'no-store' } });
  }
  const bytes = await res.arrayBuffer();
  const stored = bucket
    .put(artKey(code), bytes, { httpMetadata: { contentType: 'image/jpeg' }, customMetadata: { nrdbEtag: res.headers.get('ETag') ?? '' } })
    .catch(() => undefined);
  if (ctx) ctx.waitUntil(stored);
  else await stored;
  return image(bytes, 'nrdb');
}
