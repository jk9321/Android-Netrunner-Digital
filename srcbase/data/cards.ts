import { CardInstance, SideCode } from '../core/types/card';
import { ALL_CARDS } from '../core/cards';
import { FLIP_CARDS, shownImageCode } from './flipSides';

export { ALL_CARDS, CARD_SETS, getCardDefinition, cardDef } from '../core/cards';
export { FLIP_CARDS, shownCardDef, faceCardDef, faceImageCode, faceCount, shownFace } from './flipSides';

// Card art belongs to Null Signal Games and isn't shipped with the app or kept
// in git. It comes from NetrunnerDB's image host through the site Worker's R2
// cache (worker/cardArt.ts), so it still loads while NetrunnerDB is down;
// `npm run dev` and `vite preview` proxy the same path to NetrunnerDB.
export function getCardImageUrl(code: string): string {
  return `/api/art/${code}.jpg`;
}

/** The art for the side a card shows now: a flipped identity shows its flip side (data/flipSides.ts). */
export function getCardFaceImageUrl(
  card: Pick<CardInstance, 'cardCode' | 'flipped'>,
  state?: Parameters<typeof shownImageCode>[1],
): string {
  return getCardImageUrl(shownImageCode(card, state));
}

// Our own card backs (NSG's backs aren't licensed for public use)
export function getCardBackUrl(side: SideCode = 'corp'): string {
  return `/card-backs/${side}.svg`;
}

/** Every image code the game can show: each card, plus each flip side's back (<code>-<i>). */
export function allImageCodes(): string[] {
  const codes = ALL_CARDS.map(c => c.code);
  for (const [code, flip] of Object.entries(FLIP_CARDS)) flip.backs.forEach((_, i) => codes.push(`${code}-${i}`));
  return [...new Set(codes)];
}
