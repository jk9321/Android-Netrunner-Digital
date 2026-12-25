/**
 * A stand-in of Datastream's service on this machine, to try the bot (src/datastream/bot/) without going online: the
 * endpoints it calls, over the site's own rules engine (table.py), with our AI as the person who invites it. It troubles
 * the bot as the real one may: sign-ins that run out, "slow down", errors, lost answers and changed questions.
 *   DATASTREAM_CLI=<unpacked wheel> [PORT=8787] [HIDDEN=1] [TROUBLE=0.05] npx vite-node scripts/datastream/site.ts standard:corp:std-esa-strike-back ...
 * Each argument is a game: format, the bot's side, the person's deck; `bot:` before it makes the inviter a bot.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import type { SideCode } from '../../src/core';
import { Bridge } from '../../src/datastream/bridge';
import { ourDeck } from '../../src/datastream/bot/bot';
import { dsDeck, ourCard } from '../../src/datastream/cards';
import type { DsDeck, DsPage } from '../../src/datastream/page';

const { PORT = '8787', HIDDEN, TROUBLE = '0' } = process.env;
type Page = Omit<DsPage, 'game_id'> & { player: SideCode; over: boolean };
interface Game {
  id: string;
  format: string;
  bot: SideCode;
  fromBot: boolean;
  person: DsDeck;
  mine: DsDeck | null;
  status: 'open' | 'playing' | 'over' | 'cancelled';
  page: Page | null;
  /** The bot's own last page, shown without its question while the person thinks. */
  seen: Page | null;
  send: ((ask: object) => Promise<Page>) | null;
  opponent: Bridge | null;
  change: number;
  ended: boolean;
}
const games = new Map<string, Game>();
let changes = 1;
process.argv.slice(2).forEach((what, i) => {
  const parts = what.split(':');
  const fromBot = parts[0] === 'bot' && !!parts.shift();
  const [format, bot, deck] = parts as [string, SideCode, string];
  games.set(`g${i}`, { id: `g${i}`, format, bot, fromBot, person: dsDeck(ourDeck(deck)), mine: null, status: 'open', page: null, seen: null, send: null, opponent: null, change: changes++, ended: false });
});

const other = (s: SideCode): SideCode => (s === 'corp' ? 'runner' : 'corp');
const titled = (d: DsDeck) => ({ identity: ourCard({ card_id: d.identity })!.title, cards: Object.fromEntries(d.cards.map(c => [ourCard(c)!.title, c.count])) });

async function deal(g: Game): Promise<void> {
  const table = spawn('python3', [new URL('./table.py', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: table.stdout })[Symbol.asyncIterator]();
  g.send = async ask => {
    table.stdin.write(`${JSON.stringify(ask)}\n`);
    const { value, done } = await lines.next();
    if (done) throw new Error('the table closed');
    return JSON.parse(value as string) as Page;
  };
  const decks = { [g.bot]: g.mine!, [other(g.bot)]: g.person } as Record<SideCode, DsDeck>;
  g.opponent = new Bridge(other(g.bot), { own: g.person, opponent: g.mine });
  g.page = await g.send({ corp: titled(decks.corp), runner: titled(decks.runner), seed: `site-${g.id}` });
  g.status = 'playing';
  await personPlays(g);
}

async function personPlays(g: Game): Promise<void> {
  while (!g.page!.over && g.page!.player !== g.bot) {
    const { view, log } = g.page!;
    g.page = await g.send!({ option: (g.opponent!.answer({ game_id: g.id, view, log })?.option ?? view.prompt!.options[0]).id });
  }
  if (g.page!.over) g.status = 'over';
  if (g.page!.player === g.bot) g.seen = g.page;
  g.change = changes++;
}

const summary = (g: Game) => ({ id: g.id, status: g.status, side: g.bot, format: g.format, winner: g.page?.view.winner ?? null, win_kind: g.status === 'over' ? 'points' : null });
const pageOf = (g: Game) => {
  // A game that ends on the person's page is shown to the bot from its own side, as far as it goes
  const view = g.status === 'over' ? { ...g.seen!.view, winner: g.page!.view.winner, prompt: null } : g.seen!.view;
  return { game: summary(g), view, log: g.seen!.log };
};
const row = (g: Game) => ({ id: g.id, side: g.bot, status: g.status, your_move: g.status === 'playing' && g.page!.player === g.bot, format: g.format, end_pending: g.status === 'over' && !g.ended });
const listOf = (d: DsDeck) => ({ name: 'deck', identity: { card_id: d.identity, title: ourCard({ card_id: d.identity })!.title }, size: 0, groups: [{ type: 'all', name: 'All', count: 0, cards: d.cards.map(c => ({ ...c, title: ourCard(c)!.title })) }] });

const me = { default_format: 'casual' };
const link = { id: 'l1', format: 'casual' };
let access = 0;
let refresh = 0;
let pending = 2;
const seenAnswers = { 429: 0, 500: 0, lost: 0, 409: 0, 401: 0 };
const counts: Record<string, number> = {};
class Refusal extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

function signIn(path: string, form: URLSearchParams): [number, object] {
  if (path === '/oauth/device') return [200, { device_code: 'dev', user_code: 'WXYZ-BCDF', verification_uri: 'http://localhost/link/', verification_uri_complete: 'http://localhost/link/?code=WXYZ-BCDF', qr: ['0000', '0110', '0110', '0000'], expires_in: 600, interval: 1 }];
  if (form.get('grant_type') === 'refresh_token') {
    if (form.get('refresh_token') !== `dsr_${refresh}`) return [400, { error: 'invalid_grant' }];
  } else if (pending-- > 0) return [400, { error: 'authorization_pending' }];
  // Past the bot's early renewal by a few seconds, so that it renews often
  return [200, { access_token: `dso_${++access}`, refresh_token: `dsr_${++refresh}`, expires_in: 330, token_type: 'Bearer', scope: 'play' }];
}

async function answer(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Promise<unknown> {
  if (path === '/me/changes') {
    const since = Number(query.get('since') ?? 0);
    const items = [...games.values()].filter(g => (since ? g.change > since : g.status === 'playing')).map(row);
    return { cursor: String(changes - 1), items, your_move: items.filter(i => i.your_move).length };
  }
  if (path === '/me') {
    if (method === 'PUT') me.default_format = body.default_format as string;
    return me;
  }
  if (path === '/me/links') return { items: [link] };
  if (path === `/me/links/${link.id}`) return Object.assign(link, body);
  if (path === '/me/invites') return { items: [...games.values()].filter(g => g.status === 'open').map(g => ({ game_id: g.id, from_handle: 'someone', from_bot: g.fromBot, your_side: g.bot, tempo: 'fast', format: g.format, at: '' })) };
  const [, id, verb = ''] = /^\/games\/([^/]+)\/?(\w*)$/.exec(path) ?? [];
  const g = games.get(id) ?? (() => { throw new Refusal(404, 'not_found'); })();
  if (verb === 'accept') {
    if (g.status !== 'open' || !body.accept_tempo) throw new Refusal(409, 'not_playable');
    const deck = body.deck as { identity: string; cards: Record<string, number> };
    g.mine = { identity: deck.identity, cards: Object.entries(deck.cards).map(([card_id, count]) => ({ card_id, count })) };
    await deal(g);
  } else if (verb === 'busy') return {};
  else if (verb === 'decline') {
    g.status = 'cancelled';
    g.change = changes++;
    return {};
  } else if (verb === 'deck') return { ...listOf(g.mine!), hidden: false, opponent: { list: HIDDEN ? null : listOf(g.person) } };
  else if (verb === 'end_seen') {
    if (g.status !== 'over') throw new Refusal(409, 'not_playable');
    g.ended = true;
    if ([...games.values()].every(x => x.ended || x.status === 'cancelled')) setTimeout(done, 500);
    return {};
  } else if (verb === 'moves') {
    const prompt = g.page!.view.prompt;
    if (g.status !== 'playing' || g.page!.player !== g.bot || body.prompt_id !== prompt?.id) throw new Refusal(409, 'changed');
    if (!prompt!.options.some(o => o.id === body.option)) throw new Refusal(400, 'invalid_option');
    g.page = await g.send!({ option: body.option });
    if (body.since !== 0) throw new Refusal(400, 'bad_query');
    await personPlays(g);
  } else if (method !== 'GET' || verb) throw new Refusal(404, 'not_found');
  return pageOf(g);
}

function done(): void {
  for (const g of games.values()) console.log(`${g.id} ${g.format} bot as ${g.bot}: ${g.status}, winner ${g.page?.view.winner ?? 'none'}`);
  console.log(`calls ${JSON.stringify(counts)}; trouble made ${JSON.stringify(seenAnswers)}; sign-ins renewed ${refresh - 1} times`);
  process.exit(0);
}

const trouble = (kind: keyof typeof seenAnswers) => Math.random() < Number(TROUBLE) && !!++seenAnswers[kind];
let queue: Promise<unknown> = Promise.resolve();
createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    queue = queue.then(async () => {
      const url = new URL(req.url!, 'http://localhost');
      const text = Buffer.concat(chunks).toString();
      const reply = (status: number, json: object, headers = {}) => res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(json));
      if (url.pathname.startsWith('/oauth/')) return reply(...signIn(url.pathname, new URLSearchParams(text)));
      const what = `${req.method} ${url.pathname.replace(/\/g\d+/, '')}`;
      counts[what] = (counts[what] ?? 0) + 1;
      if (req.headers.authorization !== `Bearer dso_${access}`) return reply(401, { message: 'Unauthorized' });
      if (trouble('401')) {
        access++;
        return reply(401, { message: 'Unauthorized' });
      }
      if (trouble('429')) return reply(429, { message: 'Too Many Requests' }, { 'Retry-After': '1' });
      if (trouble('500')) return reply(503, { message: 'Service Unavailable' });
      if (url.pathname.endsWith('/moves') && trouble('409')) return reply(409, { ok: false, error: { code: 'changed', message: 'load it again' } });
      try {
        const data = await answer(req.method!, url.pathname, url.searchParams, text ? (JSON.parse(text) as Record<string, unknown>) : {});
        // The move counted, but the bot never hears of it
        if (url.pathname.endsWith('/moves') && trouble('lost')) return req.socket.destroy();
        reply(200, { ok: true, data: data as object });
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        reply(e.status, { ok: false, error: { code: e.code, message: e.message } });
      }
    });
  });
}).listen(Number(PORT), () => console.log('the stand-in site is up'));
