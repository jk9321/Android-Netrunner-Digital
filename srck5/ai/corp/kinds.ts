import { CardInstance, GameState, ServerState, cardDef } from '../../core';

/** Card kinds and the Corp's remotes, as the Corp's plan files read them. */
export const typeOf = (c: CardInstance): string => cardDef(c).type_code;
export const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
export const isIce = (c: CardInstance) => typeOf(c) === 'ice';
export const remotes = (s: GameState): ServerState[] => Object.values(s.corp.servers).filter(v => v.isRemote);
