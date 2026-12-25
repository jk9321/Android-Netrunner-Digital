/**
 * The bot as a program (docs/datastream-bot.md):
 *   bot sign-in <app id>   sign in with a code allowed on the site
 *   bot token              sign in with a token made on the site, typed or piped in
 *   bot run                play, until stopped
 * BOT_DIR is where it keeps its files; a config.json there replaces parts of DEFAULT_CONFIG.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';
import { Api, signIn, SignedOut, sleep } from './api';
import { Bot, DEFAULT_CONFIG, ourDeck, type BotConfig } from './bot';
import { Store } from './store';

const { BOT_DIR = './bot-data', BOT_API = 'https://api.datastream.cone.be/v1' } = process.env;
const say = (line: string) => console.log(line);
/** The longest wait after errors in a row, and how long one step may keep the program from anything else. */
const MAX_BACKOFF_MS = 5 * 60_000;
/** Between looks for a new sign-in, once the old one is over. */
const SIGNED_OUT_MS = 60_000;
const HANGS_AFTER_MS = 5 * 60_000;

function config(): BotConfig {
  const file = join(BOT_DIR, 'config.json');
  const merged = { ...DEFAULT_CONFIG, ...(existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as Partial<BotConfig>)) };
  for (const sides of Object.values(merged.decks)) for (const id of [...sides.corp, ...sides.runner]) ourDeck(id);
  return merged;
}

/** Ends the program when a move takes far too long; started again, it answers that question without the AI. */
function watchdog(): void {
  const beat = new Int32Array(new SharedArrayBuffer(4));
  setInterval(() => Atomics.add(beat, 0, 1), 1000).unref();
  const source = `const { workerData: beat } = require('node:worker_threads');
    let last = -1, since = Date.now();
    setInterval(() => {
      const now = Atomics.load(beat, 0);
      if (now !== last) { last = now; since = Date.now(); }
      else if (Date.now() - since > ${HANGS_AFTER_MS}) { process.kill(process.pid, 'SIGKILL'); }
    }, 1000);`;
  new Worker(source, { eval: true, workerData: beat }).unref();
}

async function run(store: Store): Promise<void> {
  const bot = new Bot(new Api({ base: BOT_API, gapMs: 500 }, store), store, config(), say, sleep);
  watchdog();
  say('the bot is running');
  for (let failures = 0; ; ) {
    try {
      const wait = await bot.round();
      failures = 0;
      await sleep(wait);
    } catch (e) {
      if (e instanceof SignedOut) {
        say(`signed out: ${e.message}. Sign the bot in again; it waits until then`);
        await sleep(SIGNED_OUT_MS);
        continue;
      }
      failures++;
      say(`trouble (${failures}): ${e instanceof Error ? e.message : String(e)}`);
      await sleep(Math.min(MAX_BACKOFF_MS, 10_000 * 2 ** failures));
    }
  }
}

async function readToken(): Promise<string> {
  if (process.stdin.isTTY) process.stderr.write('Paste the token and press Enter: ');
  for await (const line of createInterface({ input: process.stdin })) return line.trim();
  return '';
}

const [command, argument] = process.argv.slice(2);
const store = new Store(BOT_DIR);
if (command === 'run') await run(store);
else if (command === 'sign-in' && argument) {
  store.saveCredentials(await signIn(BOT_API, argument, say));
  say('Signed in.');
} else if (command === 'token') {
  const token = await readToken();
  if (!token.startsWith('dst_')) throw new Error('that is not a token: they start with dst_');
  store.saveCredentials({ kind: 'token', token });
  say('Token saved.');
} else {
  say('usage: bot run | bot sign-in <app id> | bot token');
  process.exitCode = 1;
}
