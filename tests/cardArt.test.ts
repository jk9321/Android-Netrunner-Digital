import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtBucket, artKey, handleCardArt, NRDB_ART } from '../worker/cardArt';
import { allImageCodes, getCardImageUrl } from '../src/data/cards';

const SITE = 'https://android-netrunner-digital.example.workers.dev';
const get = (path: string, method = 'GET') => new Request(`${SITE}${path}`, { method });

function memoryBucket(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const bucket: ArtBucket = {
    async get(key) {
      const v = store.get(key);
      return v ? { body: new Response(v).body, httpEtag: '"r2"' } : null;
    },
    async put(key, value) {
      store.set(key, new TextDecoder().decode(value));
    },
  };
  return { bucket, store };
}

function stubNrdb(status = 200, type = 'image/jpeg') {
  const fetchMock = vi.fn(async () => new Response(status === 200 ? 'nrdb-bytes' : 'nope', { status, headers: { 'Content-Type': type, ETag: '"n1"' } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('card art cache route', () => {
  it('serves a cached image from R2 without asking NetrunnerDB', async () => {
    const fetchMock = stubNrdb();
    const { bucket } = memoryBucket({ [artKey('30001')]: 'cached' });
    const res = await handleCardArt(get('/api/art/30001.jpg'), { CARD_ART: bucket });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('cached');
    expect(res.headers.get('X-Art-Source')).toBe('r2');
    expect(res.headers.get('Cache-Control')).toContain('max-age=');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('on a miss fetches NetrunnerDB once, stores the image and serves it', async () => {
    const fetchMock = stubNrdb();
    const { bucket, store } = memoryBucket();
    const res = await handleCardArt(get('/api/art/35023-0.jpg'), { CARD_ART: bucket });
    expect(fetchMock).toHaveBeenCalledWith(`${NRDB_ART}/35023-0.jpg`);
    expect(await res.text()).toBe('nrdb-bytes');
    expect(res.headers.get('X-Art-Source')).toBe('nrdb');
    expect(store.get(artKey('35023-0'))).toBe('nrdb-bytes');
    const again = await handleCardArt(get('/api/art/35023-0.jpg'), { CARD_ART: bucket });
    expect(again.headers.get('X-Art-Source')).toBe('r2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stores nothing when NetrunnerDB fails or returns a non-image', async () => {
    for (const [status, type] of [[503, 'text/html'], [200, 'text/html'], [404, 'text/html']] as const) {
      stubNrdb(status, type);
      const { bucket, store } = memoryBucket();
      const res = await handleCardArt(get('/api/art/30002.jpg'), { CARD_ART: bucket });
      expect(res.ok).toBe(false);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(store.size).toBe(0);
    }
  });

  it('accepts only card codes, so it is not an open proxy', async () => {
    const fetchMock = stubNrdb();
    const { bucket } = memoryBucket();
    for (const path of ['/api/art/../x.jpg', '/api/art/30001.png', '/api/art/abc.jpg', '/api/art/300011.jpg', '/api/art/30001-10.jpg']) {
      expect((await handleCardArt(get(path), { CARD_ART: bucket })).status).toBe(404);
    }
    expect((await handleCardArt(get('/api/art/30001.jpg', 'POST'), { CARD_ART: bucket })).status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('redirects to NetrunnerDB when the bucket is missing or failing', async () => {
    const unbound = await handleCardArt(get('/api/art/30001.jpg'), {});
    expect(unbound.status).toBe(302);
    expect(unbound.headers.get('Location')).toBe(`${NRDB_ART}/30001.jpg`);
    const broken: ArtBucket = { get: () => Promise.reject(new Error('r2 down')), put: async () => undefined };
    expect((await handleCardArt(get('/api/art/30001.jpg'), { CARD_ART: broken })).status).toBe(302);
  });

  it('the client asks the route for every image code, flip sides included', () => {
    const codes = allImageCodes();
    expect(codes).toContain('36036-2');
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(getCardImageUrl(code)).toMatch(/^\/api\/art\/\d{5}(-\d)?\.jpg$/);
  });
});
