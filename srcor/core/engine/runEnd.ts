import { emitSignal } from './signals';
import { GameState } from '../types/state';
import { cardDef } from '../cards';
import { getCardScript } from '../scripts';
import { addLog } from './log';
import { trashInstalledRunnerCard } from './damage';
import { activeCards, fireTrigger } from './triggers';
import { whenSettled } from './cardEffects';
import { findCardAnywhere } from './helpers';
import { activeIceScript } from './lostAbilities';
import { pushPrompt } from './prompts';
import { closeRunWindows } from './priority';
import { clearRunFlag, EncounterFlag, encounterFlag, RunFlag, runFlagOf } from './flags';
import { currentSource, resolveFrom } from './signals';

/** The step of the engine's Shred question to the Corp (asked as the run would end); Shred's script answers it. */
export const SHRED_STEP = 'shred';
export type ShredData = { x: number };

/** Ends the active run (successful or not) and cleans up run-scoped effects. */
export function endRun(state: GameState): void {
  const run = state.activeRun;
  if (!run) return;
  for (const id of run.trashAtRunEnd) {
    const card = state.runner.rig.programs.find(c => c.instanceId === id);
    if (card) {
      trashInstalledRunnerCard(state, card, 'runner');
      addLog(state, 'runner', `${cardDef(card).title} was trashed as the run ended.`);
    }
  }
  state.activeRun = null;
  closeRunWindows(state);
  // outsideRun: a run active once this one's reactions settle is the event's own next run (Trick Shot's remote run)
  if (run.finishesEvent) whenSettled(state, { type: 'event_finished', cardId: run.finishesEvent, outsideRun: true });
  state.phase = state.activePlayer === 'corp' ? 'corp_turn' : 'runner_turn';
  if (run.accessOnly) return; // Detente: accessing outside a run
  // The encounter in progress ends with the run (Knowledge Seeker)
  const encountered = run.encounter && state.corp.servers[run.server]?.ice.find(c => c.instanceId === run.encounter!.iceId);
  if (encountered?.isRezzed) resolveFrom(state, encountered, () => activeIceScript(state, encountered)?.onEncounterEnds?.({ state, card: encountered, side: 'corp' })); // Hush (9.1.9a)
  for (const source of run.runEffects) {
    const card = findCardAnywhere(state, source.instanceId);
    if (card) resolveFrom(state, card, () => getCardScript(source.cardCode)?.onRunEnds?.({ state, card, side: 'runner' }, run));
  }
  const persistent = run.persistentIds.flatMap(id => findCardAnywhere(state, id) ?? []);
  fireTrigger(
    state,
    {
      type: 'run_ends',
      server: run.server,
      successful: run.isSuccessful,
      accessedCount: run.accessedCount,
      stoleAgenda: runFlagOf(run, RunFlag.stoleAgenda) > 0,
      // The attacked server was breached, not replaced by another server or by no breach (Info Bounty)
      breachedServer: run.breached && (run.breachInstead === undefined || run.breachInstead === run.server),
    },
    persistent
  );
}

/** Card code of Shred, whose script answers the prompt below. */
const SHRED = '35005';

/**
 * "End the run": the run ends unsuccessfully. The first time the Corp would
 * end a Shred run, they must instead trash X cards from HQ at random (X =
 * cards in the attacked server's root), or the run goes on.
 */
export function endTheRun(state: GameState): void {
  const run = state.activeRun;
  if (!run) return;
  // Banner: subroutines on this ice cannot end the run this encounter. The "cannot" wins (rules 1.2.2), so the run
  // never would end and Shred (which acts "the first time the Corp would end that run") neither asks nor is used up
  if (encounterFlag(run.encounter, EncounterFlag.cannotEndRun) > 0 && run.encounter!.resolvingIndex !== null) {
    addLog(state, 'runner', 'The subroutine cannot end the run this encounter.');
    return;
  }
  if (runFlagOf(run, RunFlag.shredArmed) > 0) {
    clearRunFlag(run, RunFlag.shredArmed);
    const x = state.corp.servers[run.server]?.root.length ?? 0;
    if (state.corp.hq.length >= x) {
      const shred = run.runEffects.find(r => r.cardCode === SHRED);
      pushPrompt(state, {
        kind: 'effect_choice',
        side: 'corp',
        message: `Shred: reveal and trash ${x} card(s) from HQ at random to end the run?`,
        options: [
          { id: 'trash', label: `Trash ${x} random card(s) from HQ and end the run` },
          { id: 'no', label: 'Let the run continue' },
        ],
        source: { cardCode: SHRED, instanceId: shred?.instanceId ?? '', step: SHRED_STEP, data: { x } satisfies ShredData },
      });
    } else {
      addLog(state, 'runner', 'Shred: the Corp cannot trash enough cards from HQ, so the run continues.');
    }
    return;
  }
  // Lucky Charm: an interrupt that may prevent a Corp card ability from ending the run
  const by = currentSource();
  const preventer = by && cardDef(by).side_code === 'corp' ? activeCards(state, 'runner').find(c => getCardScript(c.cardCode)?.preventsEndRun?.(state, c)) : undefined;
  if (preventer) {
    pushPrompt(state, {
      kind: 'effect_choice',
      side: 'runner',
      message: `${cardDef(by!).title} would end the run. Use ${cardDef(preventer).title} to prevent it?`,
      options: [
        { id: 'yes', label: `Prevent it (${cardDef(preventer).title})` },
        { id: 'no', label: 'Let the run end' },
      ],
      source: { cardCode: preventer.cardCode, instanceId: preventer.instanceId, step: PREVENT_END_RUN_STEP },
    });
    return;
  }
  runEndedByCorp(state);
}

/** The step of the engine's "prevent the run from ending?" question to the Runner; the preventing card's script answers it (Lucky Charm). */
export const PREVENT_END_RUN_STEP = 'prevent-end-run';

/** The run ends because the Corp ended it (after any prevention was declined). */
export function runEndedByCorp(state: GameState): void {
  const run = state.activeRun;
  if (!run) return;
  addLog(state, 'corp', 'The run was ended.');
  emitSignal(state, { type: 'run_end', server: run.server, kind: 'etr' });
  endRun(state);
}

/** The Runner jacks out because a card ability lets them (Project Yagi-Uda, Letheia Nisei, Flip Switch), in any phase of the run. */
export function jackOutByEffect(state: GameState, sourceTitle: string): void {
  const run = state.activeRun;
  if (!run) return;
  run.isJackedOut = true;
  addLog(state, 'runner', `Runner jacked out (${sourceTitle}). Run ended unsuccessfully.`);
  emitSignal(state, { type: 'run_end', server: run.server, kind: 'jack_out' });
  endRun(state);
}
