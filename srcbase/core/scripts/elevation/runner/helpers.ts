import { CardInstance } from '../../../types/card';
import { isSelf, hasKeyword } from '../../cardHelpers';

export { isSelf, hasKeyword };

export const onceKey = (card: CardInstance) => `once:${card.instanceId}`;
