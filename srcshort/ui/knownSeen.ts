/**
 * The label for the cards one side has seen in the other's hand: "known" for the cards surely still there, "seen" for
 * the ones a card that left the hand unseen could have been (knownInHandMarked). Empty when there are none.
 */
export function knownSeenLabel(known: { sure: boolean }[]): string {
  const sure = known.filter((k) => k.sure).length;
  const seen = known.length - sure;
  return [sure > 0 && `${sure} known`, seen > 0 && `${seen} seen`]
    .filter(Boolean)
    .join(" · ");
}
