import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Bloop (Sentry - AP - Destroyer - Harmonic): As an additional cost to rez this ice, derez another
// piece of harmonic ice. [subroutine] Do 1 core damage. [subroutine] Trash 1 installed program.
// [subroutine] Trash 1 installed program.
const bloop: CardScript = unfinished('33098');

// Pulse (Code Gate - Harmonic): When you rez this ice during a run against this server, the Runner
// loses [click]. [subroutine] The Runner loses 1[credit] for each rezzed piece of harmonic ice.
// [subroutine] End the run unless the Runner spends [click].
const pulse: CardScript = unfinished('33099');

// Hafrún (Barrier - Code Gate): When you rez this ice during a run against this server, you may
// trash 1 card from HQ. If you do, choose 1 installed Runner card. That cardʼs abilities cannot
// break subroutines for the remainder of that run. [subroutine] End the run.
const hafrun: CardScript = unfinished('33108');

// Vampyronassa (Code Gate - AP): [subroutine] The Runner loses 2[credit]. [subroutine] Gain
// 2[credit]. [subroutine] Do 2 net damage. [subroutine] You may draw 1 or 2 cards.
const vampyronassa: CardScript = unfinished('33109');

// Klevetnik (Barrier): When you rez this ice during a run against this server, you may have the
// Runner gain 2[credit]. If you do, choose 1 installed resource. That resource loses all abilities
// until your next turn ends. [subroutine] End the run.
const klevetnik: CardScript = unfinished('33116');

// Unsmiling Tsarevna (Sentry - AP): When you rez this ice during a run against this server, you may
// have the Runner gain 2[credit]. If you do, during each encounter with this ice for the remainder
// of that run, the Runner cannot break more than 1 of its printed subroutines. [subroutine] Give
// the Runner 1 tag. [subroutine] Do 2 net damage. [subroutine] You may draw 2 cards.
const unsmilingTsarevna: CardScript = unfinished('33117');

// Anvil (Code Gate): When the Runner encounters this ice, you may trash 1 of your other installed
// cards. If you do, the Runner cannot break this iceʼs printed subroutines for the remainder of
// this encounter. [subroutine] Gain 1[credit]. The Runner loses 1[credit]. [subroutine] The Runner
// trashes 1 of their installed cards.
const anvil: CardScript = unfinished('33124');

export const parhelionCorpIceScripts: Record<string, CardScript> = {
  '33098': bloop,
  '33099': pulse,
  '33108': hafrun,
  '33109': vampyronassa,
  '33116': klevetnik,
  '33117': unsmilingTsarevna,
  '33124': anvil,
};
