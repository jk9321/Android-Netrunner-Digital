import { CardInstance, SideCode } from '../types/card';
import { GameState, LogEntry, LogEvent } from '../types/state';
import { cardDef } from '../cards';
import { getCardScript } from '../scripts/index';
import { openInstalled } from './helpers';
import { currentSource } from './signals';

/**
 * Adds a log line. While a card's script resolves (signals.ts withSource), a line that does not name that card gets
 * its title appended, so the log alone tells what paid out or fired. A side that may not see the card (rules 4.6.3,
 * 7.1.2) gets the line without the name; the full line stays in `state.log` for reviews.
 */
export function addLog(
  state: GameState,
  player: LogEntry['player'],
  message: string,
  cardCode?: string,
  event?: LogEvent,
  secret?: LogEntry['secret'],
): void {
  const named = nameSource(state, message, secret);
  // Frozen: states made by executeAction share log entries with the state before
  state.log.push(
    Object.freeze({
      id: `log-${state.log.length}`,
      turnNumber: state.turnNumber,
      player,
      message: named.message,
      cardCode,
      ...(event && { event }),
      ...(named.secret && { secret: named.secret }),
    }),
  );
}

/** `message` with " (Title)" put before its closing full stop. */
export function withCardName(message: string, title: string): string {
  const m = /[.!]$/.exec(message);
  return m ? `${message.slice(0, -1)} (${title})${m[0]}` : `${message} (${title})`;
}

function nameSource(state: GameState, message: string, secret: LogEntry['secret']): { message: string; secret?: LogEntry['secret'] } {
  const src = currentSource();
  if (!src) return { message, secret };
  const title = cardDef(src).title;
  if (message.includes(title)) return { message, secret };
  const corpSees = sourceSeenBy(state, src, 'corp');
  const runnerSees = sourceSeenBy(state, src, 'runner');
  if (!corpSees && !runnerSees) return { message, secret };
  const named = withCardName(message, title);
  const blind: SideCode | undefined = corpSees && runnerSees ? undefined : corpSees ? 'runner' : 'corp';
  if (!secret) return blind ? { message: named, secret: { from: blind, publicMessage: message } } : { message: named };
  // An existing secret: `secret.from` sees publicMessage, the other side sees message
  const pub = secret.publicMessage && (!blind || blind !== secret.from) ? withCardName(secret.publicMessage, title) : secret.publicMessage;
  return { message: !blind || blind === secret.from ? named : message, secret: { from: secret.from, publicMessage: pub } };
}

/** Whether `side` sees `card` face up now (the view's rules: 4.6.3, 7.1.2, 10.2.2b). */
function sourceSeenBy(state: GameState, card: CardInstance, side: SideCode): boolean {
  const def = cardDef(card);
  if (def.type_code === 'identity') return true;
  const accessed = state.activeRun?.accessed.some(a => a.id === card.instanceId) ?? false;
  if (def.side_code === 'runner') return side === 'runner' || !(state.runner.grip.includes(card) || state.runner.stack.includes(card));
  if (state.corp.rd.includes(card)) return accessed && (side === 'runner' || !!getCardScript(card.cardCode)?.revealedOnRdAccess);
  return side === 'corp' || openInstalled(card) || accessed || state.corp.scoreArea.includes(card) || state.runner.scoreArea.includes(card) || state.corp.archives.faceUp.includes(card);
}
