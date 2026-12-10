import { CardInstance } from '../../../types/card';
import { isSelf, keywords, ids, isInstalledRunnerCard as isInstalled } from '../../cardHelpers';

export { isSelf, keywords, ids, isInstalled };

export const onceKey = (card: CardInstance) => `once:${card.instanceId}`;
