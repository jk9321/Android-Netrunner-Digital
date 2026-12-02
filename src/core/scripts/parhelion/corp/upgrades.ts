import { CardScript } from '../../types';
import { unfinished } from '../../steps';

// Djupstad Grid (Region): Whenever you score an agenda from the root of this server, do 1 core
// damage. Limit 1 region per server.
const djupstadGrid: CardScript = unfinished('33102');

// Mr. Hendrik (Ambush - Sysop): When the Runner accesses this upgrade while it is installed, you
// may pay 2[credit] to do 1 core damage. If the Runner has any [click] remaining, they may lose all
// their [click] to prevent this damage.
const mrHendrik: CardScript = unfinished('33103');

// Nanisivik Grid (Region): Whenever the Runner approaches this server, you may turn 1 facedown
// piece of ice in Archives faceup. If you do, resolve 1 subroutine on that ice. Limit 1 region per
// server.
const nanisivikGrid: CardScript = unfinished('33111');

// Yakov Erikovich Avdakov (Executive): Whenever a player trashes a card (including this upgrade)
// from the root of this server or protecting it, except during installation, gain 2[credit].
const yakovErikovichAvdakov: CardScript = unfinished('33126');

// ZATO City Grid (Region): Remote server only. Each piece of ice protecting this server gains "When
// the Runner encounters this ice, choose 1 subroutine on it. You may trash this ice to resolve that
// subroutine.". Limit 1 region per server.
const zATOCityGrid: CardScript = unfinished('33127');

export const parhelionCorpUpgradesScripts: Record<string, CardScript> = {
  '33102': djupstadGrid,
  '33103': mrHendrik,
  '33111': nanisivikGrid,
  '33126': yakovErikovichAvdakov,
  '33127': zATOCityGrid,
};
