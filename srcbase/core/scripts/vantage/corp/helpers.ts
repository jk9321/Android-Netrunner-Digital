import { CardInstance } from '../../../types/card';
import { isSelf, type, hasKeyword, title, ids, archivesCards, serverOf, runOnServerOf, takeFromCorpZone } from '../../cardHelpers';

export { isSelf, type, hasKeyword, title, ids, archivesCards, serverOf, runOnServerOf, takeFromCorpZone };

export const onceKey = (card: CardInstance, n = 0) => `once:${card.instanceId}:${n}`;

export const isCentral = (serverId: string) => serverId === 'hq' || serverId === 'rd' || serverId === 'archives';
