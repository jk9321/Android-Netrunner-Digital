# The Datastream bot

Our AI as a player on datastream.cone.be: `src/datastream/bot/` signs in, takes invites and plays through the bridge (`src/datastream/bridge.ts`). It is a program of its own (Node 22); the web app imports none of it.

- `main.ts`: `run`, `sign-in <app id>`, `token`. Settings: `config.json` in its data folder replaces parts of `DEFAULT_CONFIG` (`bot.ts`): decks by format and side, how many games at once.
- `bot.ts`: one look at a time. Declines bots, time travel, games played on from another, and formats with cards we lack (Casual, their default). Answers `busy` past `maxGames`. Finishes every game; never concedes or claims time.
- `api.ts`: requests, pace, renewing the sign-in. A refresh token works once, so the new one is on disk before anything else happens. Never run two copies on one data folder.
- `store.ts`: the data folder. The sign-in is readable by the bot's user alone; each game has a file, so a restart carries on. A question the program died on twice is answered without the AI. Who the opponent is, is kept nowhere.
- `../standIn.ts`: a guess at a decklist the opponent keeps hidden: our lists for their faction blended, those that hold the cards already shown counting more.

Pace: about 90 calls an hour when nothing moves (the site asks bots for under 120), one move a second at most.

## Try it without the site

`scripts/datastream/site.ts` serves the same endpoints from their own rules engine on this machine, with our AI as the inviter and made-up trouble (`TROUBLE=0.01`). Point the bot at it with `BOT_API=http://127.0.0.1:8787`.

## Packages (`scripts/datastream/package/`)

- `bundle.sh <out.mjs>`: the program as one file.
- `Start bot.cmd` with that `bot.mjs` beside it: Windows, fetches Node the first time. An `app-id.txt` beside it saves typing the app id.
- `install.sh`: Ubuntu or Debian, from the public repo's branch (`BRANCH`), as a service; it installs the `netrunner-bot` command (`sign-in`, `update`, `log`, `start`, `stop`).

The app id is public but stays out of the repo; tokens never leave the data folder.
