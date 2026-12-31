interface UpdateLink {
  label: string;
  url: string;
}

interface UpdateItem {
  text: string;
  link?: UpdateLink;
}

interface UpdateEntry {
  id: string;
  date?: string;
  title: string;
  items: UpdateItem[];
}

/**
 * Recent changes shown in the "What's new" modal on the start screen.
 * Prepend new entries at the top; the first entry's `id` controls the unread badge.
 */
export const UPDATES: UpdateEntry[] = [
  {
    id: '2026-12-30-ready-made-decks',
    date: 'December 30, 2026',
    title: 'Ready-made decks to add in one click, and clearer cards on the board',
    items: [
      { text: 'Decks: The import window has a new Starter decks tab with Null Signal Games\' 28 sample decks. If you\'re new or don\'t like deckbuilding, pick one and press Add' },
      { text: 'Decks: A new Decks of the week tab lists NetrunnerDB\'s featured decks that use only cards in this game. Filter by side or search by name, then add one with a click' },
      { text: 'UI/UX: A light along the top of a card shows whether its once-per-turn ability is still available this turn, and a card\'s frame lights up when its ability triggers' },
      { text: 'UI/UX: Cards like Marjanah and Simulchip glow while something that happened this turn makes them cheaper or better' },
      { text: 'UI/UX: A small corner mark on each server shows if the Runner has run it this turn. On the Corp\'s turn, the middle of the board says if the Runner ran, stole or trashed last turn' },
      { text: 'Bug fixes: "The first time each turn" identities now count something that happened while their abilities were turned off, and A Teia also works on the Runner\'s turn' },
    ],
  },
  {
    id: '2026-12-27-sign-in',
    date: 'December 27, 2026',
    title: 'Sign in to keep your decks, and new board animations',
    items: [
      { text: 'Accounts: You can now sign in with email, Google or Discord to back up your custom decks and keep them the same on every device. It\'s optional, and everything works without it' },
      { text: 'UI/UX: The board now opens with an entrance animation, and each way to win has its own ending' },
      { text: 'UI/UX: More sounds, including run alerts and different kinds of damage, with a volume slider for sound effects' },
      { text: 'UI/UX: Delete one of your own decks straight from its row in the deck list' },
      { text: 'AI: The Corp AI now plays all-in damage decks built around Bladderwort and Phật with a plan, and is much more dangerous with them. It also keeps upgrades like Adrian Seis beside the agenda they protect' },
      { text: 'AI: The Runner AI is more careful about damage. It adds up everything you could do to it in one turn and avoids losing hand size to core damage early' },
      { text: 'AI: Both AIs now bid in Psi Games by what\'s at stake' },
      { text: 'Bug fixes: "Break all" is only offered when your breaker can finish the job, and saving a deck no longer erases one you added in another tab' },
    ],
  },
  {
    id: '2026-12-25-start-screen-ai',
    date: 'December 25, 2026',
    title: 'A new start screen and sharper AIs',
    items: [
      { text: 'UI/UX: New start screen. Pick how you want to play, then your decks, with a Corp/Runner switch. Point at a deck in the list to view, copy or edit it without selecting it' },
      { text: 'UI/UX: Deck list filters. Once a side has more than six decks, you can filter by format or faction, or show only recent, starred or your own decks' },
      { text: 'UI/UX: New animations on phones for cards, credits, damage and runs' },
      { text: 'AI: The Corp AI now builds wide with decks that reward many remote servers, such as Flood the Market decks, and gets ice on HQ sooner in those decks when it holds an agenda' },
      { text: 'AI: The Runner AI sets up first when that lets it steal from a remote the same turn, trashes your assets more readily, and plays money cards like Sure Gamble instead of clicking for 1 credit' },
      { text: 'AI: Both AIs take about a quarter less time to think over a game, and no longer play worse when you stop at every window' },
      { text: 'Bug fixes: Double events and operations played by another card (such as Humanoid Resources or Pivot) now cost their extra click, Bahia Bands\' install is no longer optional once you choose it, and breaking ice with a very long list of subroutines no longer freezes the game' },
      { text: 'Decks: The Startup ban list is updated to 26.09, so NBN: Reality Plus is legal again' },
    ],
  },
  {
    id: '2026-12-23-stronger-corp-ai',
    date: 'December 23, 2026',
    title: 'A tougher Corp AI and new run panels',
    items: [
      { text: 'AI: The Corp AI is a tougher opponent. It finds more ways to score and win in one turn, plans kills a turn ahead, keeps its kill cards while you are tagged, and stops wasting advancements on cards that gain nothing from them' },
      { text: 'AI: The Runner AI goes all out for a steal that stops you winning next turn, gets more out of trashing your cards, refills Audrey v2, uses Boomerang properly and thinks twice before running into unknown ice' },
      { text: 'AI: The Runner AI now uses Arruaceiras Crew to trash your ice' },
      { text: 'UI/UX: New run panels for both sides, with their own look and animations. Subroutines are now a checklist you tick to break, in encounters and in prompts such as Boomerang\'s' },
      { text: 'UI/UX: Double-faced identities flip in place with an animation, and the Large card size no longer shrinks cards when Auto fit is on' },
      { text: 'Bug fixes: Gachapon no longer freezes the game when your stack is low, Nuvem SA pays out whichever card trashes from R&D, and Runner cards can no longer trash a rezzed Kessleroid' },
    ],
  },
  {
    id: '2026-12-21-corp-ai-animations',
    date: 'December 21, 2026',
    title: 'A rebuilt Corp AI, faster turns and more animations',
    items: [
      { text: 'AI: The Corp AI has been rebuilt. It now installs agendas from HQ sooner, advances when it pays off, rezzes ice and upgrades at the right moment, plays terminal operations on its last click, uses Moon Pool and tag punishers on purpose, and its turns are about 20% faster' },
      { text: 'AI: The Runner AI now spots sure wins (damage when the Corp scores, flatlines) and plays around them' },
      { text: 'UI/UX: New animations for damage and tags, Psi Games, traces, sabotage, bad publicity and the Game Over finale' },
      { text: 'UI/UX: Active Lockdown cards get their own slot with play, trigger and expire animations; the run panel shows live run events; a spendable-credits tally; the full-art view flips double-faced identities; icebreakers match by every printed subtype' },
      { text: 'Bug fixes: discarding to hand size is no longer a trash (CR 1.19.3), and a Runner with maximum hand size below 0 loses' },
    ],
  },
  {
    id: '2026-12-11-new-sets-animations',
    date: 'December 11, 2026',
    title: 'Midnight Sun, Downfall, Uprising and new animations',
    items: [
      { text: 'New cards: the Midnight Sun, Downfall and Uprising sets are now available' },
      { text: 'UI/UX: New animations for identity abilities, reveals, derez flips, ice moves, counters, traces, new remote servers and more' },
    ],
  },
  {
    id: '2026-12-11-coming-soon',
    title: 'Coming soon',
    items: [
      { text: 'Further AI improvements' },
    ],
  },
  {
    id: '2026-12-07-parhelion-ai-ui',
    date: 'December 7, 2026',
    title: 'Parhelion, smarter AI and livelier animations',
    items: [
      { text: 'New cards: the Parhelion set is now available' },
      { text: 'AI: Both AIs have been trained against thousands of practice games and play stronger' },
      { text: 'UI/UX: Smoother animations for purges, mulligans, damage, breach replacements, cards removed from the game, shuffles, run ends and subroutines, plus a spotlight on each card you play' },
    ],
  },
  {
    id: '2026-11-30-runner-ai-ui',
    date: 'November 30, 2026',
    title: 'Runner AI fixes and a new look',
    items: [
      { text: 'AI: The Runner AI now plans each run ice by ice, using what it can see along the whole path, so it stops starting runs it cannot finish' },
      { text: 'AI: The Runner AI now decides what to trash or steal using the credits it will actually have once it gets in, and no longer pays tolls its own plan says are not worth it' },
      { text: 'AI: The Runner AI reads ice subroutines more carefully when it plans a run, with fixes from your bug reports (Botulus, Mycoweb, bypass cards, damage behind "unless" subroutines)' },
      { text: "AI: The Runner AI now accounts for Manegarm's toll at the approach before it runs" },
      { text: 'UI/UX: The board now looks different for each side, with a Corp theme and a Runner theme' },
      { text: 'UI/UX: Faction-themed background music, with a track for each Corp and Runner faction' },
    ],
  },
  {
    id: '2026-11-28-runner-ai-combat',
    date: 'November 28, 2026',
    title: 'Smarter Runner AI and clearer combat',
    items: [
      { text: 'The Runner AI plays smarter around hidden cards and wastes fewer runs' },
      { text: 'Runner AI fixes from your bug reports' },
      { text: 'Menu > Payments: choose which credits pay a cost' },
      { text: "Clearer encounters: see why a subroutine can't be broken, and get a warning before letting subroutines fire" },
    ],
  },
  {
    id: '2026-11-21-ui-update',
    date: 'November 21, 2026',
    title: 'UI Update',
    items: [
      { text: 'Updated UI for desktop and mobile' },
    ],
  },
  {
    id: '2026-11-20-corp-ai-rules-ui',
    date: 'November 20, 2026',
    title: 'Stronger Corp AI and rules fixes',
    items: [
      { text: 'The Corp AI plays stronger: better rez, scoring, ice placement and money decisions' },
      { text: 'Rules fixes: the run continues correctly when ice leaves the server mid-run, and programs can trash others to make room when installed by a card effect' },
      { text: 'Click board cards and servers to pick prompt and install targets' },
      { text: 'Desktop: the run panel and board prompts dock in the sidebar' },
      { text: 'Score counters in the header open each side\'s score area' },
      { text: 'Deck picker: search decks by title or identity' },
    ],
  },
  {
    id: '2026-11-main-liberation-multiplayer',
    date: 'November 16, 2026',
    title: 'Previous Updates',
    items: [
      {
        text: 'Added Online Multiplayer',
      },
      {
        text: 'Added the Liberation Cycle Sets',
      },
      {
        text: 'Removed pre-loaded decks. Previously preloaded decks can be found at',
        link: {
          label: 'https://nullsignal.games/players/getting-started-sample-decklists/',
          url: 'https://nullsignal.games/players/getting-started-sample-decklists/',
        },
      },
      {
        text: 'Removed hard AI mode for tuning',
      },
    ],
  },
];

export const LATEST_UPDATE_ID = UPDATES[0]?.id ?? '';
