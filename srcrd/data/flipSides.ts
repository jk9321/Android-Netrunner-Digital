import { CardDefinition, CardInstance } from '../core/types/card';
import { GameState } from '../core/types/state';
import { getCardDefinition } from '../core/cards';

/**
 * Double-sided identities. NetrunnerDB's card data has one title and one text for
 * both sides: the text holds the flip side after "Flip side:" (or "Side 1:", "Side 2:"...
 * for Méliès U, whose three copies have different backs). The back titles are printed
 * only on the cards, so they live here. NetrunnerDB serves back i's art as <code>-<i>.jpg.
 * tests/cardImages.test.ts checks this table against every card whose text flips its identity.
 */
interface FlipCard {
  /** Back titles in NetrunnerDB's image order (<code>-0, <code>-1, ...). */
  backs: readonly string[];
  /** Keywords on the back (when they differ from the front's). */
  backKeywords?: string;
  /** Flavor lines: the front's has one unless false; each back takes the next line. */
  frontFlavor: boolean;
}

export const FLIP_CARDS: Readonly<Record<string, FlipCard>> = {
  '26066': { backs: ['Hoshiko Shiro: Mahou Shoujo'], backKeywords: 'Digital', frontFlavor: true },
  '26120': { backs: ['Earth Station: Ascending to Orbit'], frontFlavor: true },
  '35023': { backs: ['Dewi Subrotoputri: Shadow Guide'], frontFlavor: true },
  '35057': { backs: ['Nebula Talent Management: Gemilang Arena'], frontFlavor: true },
  // Side 1 = HQ, side 2 = R&D, side 3 = Archives (state.corp.secrets.meliesServer)
  '36036': { backs: ['Méliès U: Tenure Floors', 'Méliès U: Subsurface Labs', 'Méliès U: Disposal Grounds'], backKeywords: 'Department', frontFlavor: false },
};

const MELIES_BACK = { hq: 0, rd: 1, archives: 2 } as const;

type FaceState = { corp: Pick<GameState['corp'], 'secrets'> };

/** Which back a flipped card shows (Méliès U: the copy the Corp set; 1.5.2b). */
function backIndex(card: Pick<CardInstance, 'cardCode'>, state?: FaceState | null): number {
  if (card.cardCode === '36036') return MELIES_BACK[state?.corp.secrets?.meliesServer ?? 'hq'];
  return 0;
}

/** The card's text split into its front and its backs. */
export function splitFaces(text: string): string[] {
  return text.split(/\n(?:Flip side|Side \d):\s*/);
}

/**
 * The card as printed on one face: 0 is the front, i + 1 is back i (NetrunnerDB image order).
 * Cards without a flip side have only face 0.
 */
export function faceCardDef(code: string, face: number): CardDefinition {
  const def = getCardDefinition(code);
  const flip = FLIP_CARDS[code];
  if (!flip) return def;
  const texts = splitFaces(def.text ?? '');
  const flavors = (def.flavor ?? '').split('\n');
  if (face <= 0) return { ...def, text: texts[0], flavor: flip.frontFlavor ? flavors[0] : undefined };
  const i = Math.min(face, flip.backs.length) - 1;
  const title = flip.backs[i];
  return {
    ...def,
    title,
    stripped_title: title.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    text: texts[i + 1] ?? texts[texts.length - 1],
    flavor: flavors[i + (flip.frontFlavor ? 1 : 0)] || undefined,
    keywords: flip.backKeywords ?? def.keywords,
  };
}

/** The art code for one face (see faceCardDef): <code> for the front, <code>-<i> for back i. */
export function faceImageCode(code: string, face: number): string {
  const flip = FLIP_CARDS[code];
  return flip && face > 0 ? `${code}-${Math.min(face, flip.backs.length) - 1}` : code;
}

/** Number of faces a card has (1 for an ordinary card). */
export function faceCount(code: string): number {
  return 1 + (FLIP_CARDS[code]?.backs.length ?? 0);
}

/** The face a card shows now (faceCardDef numbering). */
export function shownFace(card: Pick<CardInstance, 'cardCode' | 'flipped'>, state?: FaceState | null): number {
  return card.flipped && FLIP_CARDS[card.cardCode] ? backIndex(card, state) + 1 : 0;
}

/** The card as printed on the side that is up: title, text, flavor and keywords. */
export function shownCardDef(card: Pick<CardInstance, 'cardCode' | 'flipped'>, state?: FaceState | null): CardDefinition {
  return faceCardDef(card.cardCode, shownFace(card, state));
}

/** The art for the side a card shows now (getCardImageUrl's code, with -<back> when flipped). */
export function shownImageCode(card: Pick<CardInstance, 'cardCode' | 'flipped'>, state?: FaceState | null): string {
  return faceImageCode(card.cardCode, shownFace(card, state));
}
