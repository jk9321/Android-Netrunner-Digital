import { addLog } from '../../../engine/log';
import { drawForEffect, flipIdentity, loseCredits, turnFlag, TurnFlag } from '../../../engine/cardEffects';
import { CardScript } from '../../types';
import { gainCredits } from '../../effects';

// Hoshiko Shiro: Untold Protagonist (Natural): When your turn ends, if you accessed a card this
// turn, gain 2[credit] and flip this identity. Flip side: When your turn begins, draw 1 card and
// lose 1[credit]. When your turn ends, if you did not access any cards this turn, flip this
// identity.
const hoshikoShiroUntoldProtagonist: CardScript = {
  liveValue: (state, card) => `${card.flipped ? 'Mahou Shoujo' : 'Untold Protagonist'}; ${turnFlag(state, TurnFlag.cardsAccessed)} access(es) this turn`,
  triggers: {
    turn_begins: ({ state, card }, e) => {
      if (e.side !== 'runner' || !card.flipped) return;
      drawForEffect(state, 'runner', 1, 'Hoshiko Shiro');
      const lost = loseCredits(state, 'runner', 1);
      addLog(state, 'runner', `Runner lost ${lost} [credit] (Hoshiko Shiro).`);
    },
    discard_phase_ends: ({ state, card }, e) => {
      if (e.side !== 'runner') return;
      const accessed = turnFlag(state, TurnFlag.cardsAccessed) > 0;
      if (!card.flipped && accessed) {
        gainCredits(state, 'runner', 2);
        addLog(state, 'runner', 'Runner gained 2 [credit] (Hoshiko Shiro).');
        flipIdentity(state, 'runner');
      } else if (card.flipped && !accessed) flipIdentity(state, 'runner');
    },
  },
};

export const uprisingRunnerIdentitiesScripts: Record<string, CardScript> = {
  '26066': hoshikoShiroUntoldProtagonist,
};
