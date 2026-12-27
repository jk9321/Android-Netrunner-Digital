import { isSelf, type, hasKeyword, title, ids, archivesCards, serverOf, runOnServerOf, takeFromCorpZone } from '../../cardHelpers';

export { isSelf, type, hasKeyword, title, ids, archivesCards, serverOf, runOnServerOf, takeFromCorpZone };

export const isCentral = (serverId: string) => serverId === 'hq' || serverId === 'rd' || serverId === 'archives';
