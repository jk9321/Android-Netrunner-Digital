/** The bot's files: its sign-in, readable by its own user alone, and one file for each game it is in, so that a restart carries on. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BridgeMemory } from '../bridge';
import type { DsDeck } from '../page';
import type { StandIn } from '../standIn';
import type { Credentials } from './api';

/** What the bot keeps of a game it is playing. Nothing of who the opponent is. */
export interface SavedGame {
  own: DsDeck;
  /** Null when they keep it hidden: `guess` stands in for it. */
  opponent: DsDeck | null;
  guess: StandIn | null;
  memory: BridgeMemory | null;
  moves: number;
  /** The questions answered without the AI, and why. */
  fallbacks: string[];
  /** The question the AI was on when this was written, and how often it has been put to it. */
  thinking: { prompt: string; tries: number } | null;
}

export class Store {
  constructor(private readonly dir: string) {
    mkdirSync(join(dir, 'games'), { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, 'finished'), { recursive: true, mode: 0o700 });
  }

  credentials(): Credentials | null {
    return this.read<Credentials>(join(this.dir, 'sign-in.json'));
  }

  saveCredentials(credentials: Credentials): void {
    this.write(join(this.dir, 'sign-in.json'), credentials);
  }

  game(id: string): SavedGame | null {
    return this.read<SavedGame>(this.file('games', id));
  }

  saveGame(id: string, game: SavedGame): void {
    this.write(this.file('games', id), game);
  }

  /** The ids of the games being played. */
  games(): string[] {
    return readdirSync(join(this.dir, 'games')).filter(f => f.endsWith('.json')).map(f => decodeURIComponent(f.slice(0, -'.json'.length)));
  }

  /** Moves a game to the finished ones, with a short report in place of what the AI remembered. */
  finish(id: string, report: object): void {
    this.write(this.file('finished', id), report);
    const playing = this.file('games', id);
    if (existsSync(playing)) unlinkSync(playing);
  }

  private file(folder: 'games' | 'finished', id: string): string {
    return join(this.dir, folder, `${encodeURIComponent(id)}.json`);
  }

  private read<T>(path: string): T | null {
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
  }

  /** On the disk whole or not at all, also when the machine stops halfway. */
  private write(path: string, value: object): void {
    const file = openSync(`${path}.new`, 'w', 0o600);
    writeFileSync(file, JSON.stringify(value));
    fsyncSync(file);
    closeSync(file);
    renameSync(`${path}.new`, path);
  }
}
