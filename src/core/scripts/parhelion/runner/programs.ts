import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Abaasy (Icebreaker - Decoder): The first time each turn this program fully breaks a piece of ice,
// you may trash 1 card from your grip to draw 1 card. Interface → 1[credit]: Break 1 code gate
// subroutine. 2[credit]: +2 strength.
const abaasy: CardScript = unfinished('33070');

// Hush (Trojan): Install only on a piece of ice. Host ice cannot gain abilities and loses all
// abilities except its printed subroutines. [click]: Host this program on another installed piece
// of ice.
const hush: CardScript = unfinished('33071');

// Nga: When you install this program, load 3 power counters onto it. When it is empty, trash it.
// The first time each turn you make a successful run, you may remove 1 hosted power counter to
// sabotage 1. (The Corp trashes 1 card of their choice from HQ or the top of R&D.)
const nga: CardScript = unfinished('33072');

// Num (Icebreaker - Killer): Interface → 2[credit]: Break 1 sentry subroutine.
const num: CardScript = unfinished('33073');

// Tremolo (Icebreaker - Fracter): Interface → 3[credit]: Break up to 2 barrier subroutines. This
// ability costs 1[credit] less to use for each installed piece of cybernetic hardware. 2[credit]:
// +2 strength.
const tremolo: CardScript = unfinished('33080');

// Tunnel Vision (Icebreaker - AI): When your turn begins, identify your mark. (If you donʼt have a
// mark, a random central server becomes your mark for this turn.) Interface → 2[credit]: Break up
// to 2 subroutines on a piece of ice protecting your mark. 2[credit]: +2 strength.
const tunnelVision: CardScript = unfinished('33081');

// Flux Capacitor (Trojan): Install only on a piece of ice. The first time you break a subroutine
// during each encounter with host ice, you may charge 1 of your installed cards. (Add 1 power
// counter to a card that already has one.)
const fluxCapacitor: CardScript = unfinished('33087');

// Nanuq (Icebreaker - AI): When this program is uninstalled, remove it from the game. When an
// agenda is scored or stolen, remove this program from the game. Interface → 2[credit]: Break up to
// 2 subroutines. 1[credit]: +1 strength.
const nanuq: CardScript = unfinished('33088');

// Orca (Icebreaker - Killer): The first time each turn this program fully breaks a piece of ice,
// you may charge 1 of your installed cards. (Add 1 power counter to a card that already has one.)
// Interface → 2[credit]: Break any number of sentry subroutines. 2[credit]: +3 strength.
const orca: CardScript = unfinished('33089');

// K2CP Turbine: Each installed non-AI icebreaker gets +2 strength.
const k2CPTurbine: CardScript = unfinished('33090');

// World Tree (Deep Net): The first time each turn you make a successful run, you may trash 1 of
// your other installed cards to search your stack for 1 card of the same type. (Shuffle your stack
// after searching it.) Install the card you found, paying 3[credit] less.
const worldTree: CardScript = unfinished('33091');

// Matryoshka (Icebreaker - AI): When your turn begins, turn each hosted card faceup. [click]: Host
// a copy of Matryoshka from your grip faceup on this program. (It is not installed.) Interface →
// X[credit], turn 1 hosted copy of Matryoshka facedown: Break X subroutines. 1[credit]: +1
// strength. Limit 6 per deck.
const matryoshka: CardScript = unfinished('33094');

export const parhelionRunnerProgramsScripts: Record<string, CardScript> = {
  '33070': abaasy,
  '33071': hush,
  '33072': nga,
  '33073': num,
  '33080': tremolo,
  '33081': tunnelVision,
  '33087': fluxCapacitor,
  '33088': nanuq,
  '33089': orca,
  '33090': k2CPTurbine,
  '33091': worldTree,
  '33094': matryoshka,
};
