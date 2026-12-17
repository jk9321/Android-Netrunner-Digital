import { CardInstance } from '../../../types/card';
import { isSelf, hasKeyword, ids, isInstalledRunnerCard as isInstalled } from '../../cardHelpers';

export { isSelf, hasKeyword, ids, isInstalled };

export const onceKey = (card: CardInstance) => `once:${card.instanceId}`;
