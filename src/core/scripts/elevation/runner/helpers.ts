import { CardInstance } from '../../../types/card';
import { isSelf, keywords } from '../../cardHelpers';

export { isSelf, keywords };

export const onceKey = (card: CardInstance) => `once:${card.instanceId}`;
