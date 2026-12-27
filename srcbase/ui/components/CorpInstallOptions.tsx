import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CardInstance, GameAction, GameState, cardDef, trashableFirst } from '../../core';
import { legalFor, useSeat } from '../seat';
import { TrashFirstPicker, TrashSplitSegment } from './TrashFirstPicker';
import { type BoardServerTarget, clearBoardTargets, hoverPromptServer, hoverPromptTarget, setBoardTargets } from '../promptHighlight';

/**
 * Where the selected HQ card can go: a new remote, or any server the engine
 * allows (ice on any server, upgrades in centrals, a replacement in a remote).
 */
export function CorpInstallOptions({
  state,
  card,
  onAction,
  onCancel,
}: {
  state: GameState;
  card: CardInstance;
  onAction: (action: GameAction) => void;
  /** Clears card selection and disarms board server install targets. */
  onCancel?: () => void;
}) {
  const def = cardDef(card);
  const seat = useSeat();
  const [targetOwner] = useState(() => ({}));
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  // Clear any hovered target/server when this options bar closes or card changes
  useEffect(() => () => {
    hoverPromptServer(null);
    hoverPromptTarget(null);
  }, [card.instanceId]);

  // Trash cards already there first (rules 8.5.6): ice for ice (they then don't count toward its cost), root cards for a root install
  const [replacing, setReplacing] = useState<{ cardId: string; serverId: string } | null>(null);
  const isReplacing = replacing?.cardId === card.instanceId;
  const installWithTrash = (serverId: string, trashFirst: string[]): GameAction => ({
    type: 'INSTALL_CARD',
    player: 'corp',
    cardInstanceId: card.instanceId,
    targetServerId: serverId,
    trashFirst,
  });
  const replaceable = Object.values(state.corp.servers).filter(s => {
    const cards = trashableFirst(state, card, s.id);
    return cards.length > 0 && seat.can(installWithTrash(s.id, cards.map(c => c.instanceId)));
  });
  const replaceableIds = new Set(replaceable.map(s => s.id));
  const what = def.type_code === 'ice' ? 'ice' : 'cards';
  const options = legalFor(seat, 'corp').filter(
    (a): a is Extract<GameAction, { type: 'INSTALL_CARD' }> => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId
  );
  // Servers that can only be installed into after trashing first (e.g., too expensive without trashing ice)
  const trashOnlyServers = replaceable.filter(s => !options.some(a => a.targetServerId === s.id));

  // Let clicking a valid existing server column on the board install directly there
  useEffect(() => {
    if (isReplacing) {
      clearBoardTargets(targetOwner);
      return;
    }
    const servers = new Map<string, BoardServerTarget>();
    for (const a of options) {
      const server = a.targetServerId ? state.corp.servers[a.targetServerId] : null;
      if (!server) continue;
      if (!a.faceUp || !servers.has(server.id)) {
        servers.set(server.id, {
          title: `Click to install ${def.title} in ${server.name}`,
          onClick: () => {
            hoverPromptServer(null);
            hoverPromptTarget(null);
            onActionRef.current(a);
          },
        });
      }
    }
    for (const server of trashOnlyServers) {
      if (!servers.has(server.id)) {
        servers.set(server.id, {
          title: `Click to trash ${what} and install ${def.title} in ${server.name}`,
          onClick: () => {
            hoverPromptServer(null);
            hoverPromptTarget(null);
            setReplacing({ cardId: card.instanceId, serverId: server.id });
          },
        });
      }
    }
    if (servers.size === 0) clearBoardTargets(targetOwner);
    else setBoardTargets(targetOwner, { servers });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetOwner, isReplacing, state, seat, card.instanceId]);

  useEffect(() => () => clearBoardTargets(targetOwner), [targetOwner]);

  if (isReplacing && replacing) {
    const server = state.corp.servers[replacing.serverId];
    // Outermost ice first, as on the board
    const cards = trashableFirst(state, card, server.id);
    const orderedCards = def.type_code === 'ice' ? [...cards].reverse() : cards;
    return (
      <TrashFirstPicker
        key={`${card.instanceId}-${server.id}`}
        serverId={server.id}
        iceSlots={def.type_code === 'ice'}
        corpTheme
        heading={`Install ${def.title} in ${server.name}, trashing first:`}
        cards={orderedCards}
        statusText={
          def.type_code === 'ice'
            ? trash => {
                const orig = server.ice.length;
                const cost = Math.max(0, orig - trash.length);
                return trash.length > 0 ? `Cost: ${cost}c (was ${orig}c)` : `Cost: ${orig}c`;
              }
            : undefined
        }
        confirmLabel={trash => {
          const cost = def.type_code === 'ice' ? Math.max(0, server.ice.length - trash.length) : 0;
          return `Install${cost > 0 ? ` (${cost}c)` : ''}${trash.length > 0 ? `, trash ${trash.length}` : ''}`;
        }}
        canConfirm={trash => seat.can(installWithTrash(server.id, trash))}
        onConfirm={trash => {
          hoverPromptServer(null);
          setReplacing(null);
          onAction(installWithTrash(server.id, trash));
        }}
        onCancel={() => {
          hoverPromptServer(null);
          setReplacing(null);
        }}
      />
    );
  }

  if (options.length === 0 && replaceable.length === 0) {
    const probeTarget = def.type_code === 'ice' ? 'hq' : undefined;
    const reason = seat.reason({
      type: 'INSTALL_CARD',
      player: 'corp',
      cardInstanceId: card.instanceId,
      targetServerId: probeTarget,
    });
    return (
      <span className="text-xs text-amber-300 font-corp" data-testid="corp-install-blocked-reason">
        {reason ? `Can't install ${def.title}: ${reason}` : `${def.title} cannot be installed right now.`}
      </span>
    );
  }

  const hasBoardServers = options.some(a => !!a.targetServerId) || trashOnlyServers.length > 0;
  const trashTitle = (serverName: string) =>
    def.type_code === 'ice'
      ? `Trash ice protecting ${serverName} first; trashed ice doesn't count toward the install cost`
      : `Trash cards in the root of ${serverName} first`;

  return (
    <div className="flex items-center gap-1.5 flex-wrap font-corp" data-testid="install-options">
      <div className="w-full flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <span className="text-xs text-amber-300 font-semibold">Install {def.title}:</span>
        {onCancel && (
          <button
            type="button"
            onClick={() => {
              hoverPromptServer(null);
              hoverPromptTarget(null);
              onCancel();
            }}
            data-testid="cancel-install-selection"
            title="Deselect card (Esc)"
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] border border-sky-300/20 bg-white/[0.04] hover:bg-white/[0.1] text-[11px] font-medium text-slate-300 hover:text-white transition-colors"
          >
            <X className="w-3 h-3" /> Cancel
          </button>
        )}
        {hasBoardServers && (
          <span className="w-full text-[11px] text-slate-400" data-testid="board-target-hint">
            Click a highlighted server on the board, or pick below
          </span>
        )}
      </div>
      {options.map(a => {
        const server = a.targetServerId ? state.corp.servers[a.targetServerId] : null;
        const iceCost = def.type_code === 'ice' && server ? server.ice.length : 0;
        const replaced =
          server && ['agenda', 'asset'].includes(def.type_code)
            ? server.root.find(c => ['agenda', 'asset'].includes(cardDef(c).type_code))
            : undefined;
        const canTrashSplit = !!server && !a.faceUp && replaceableIds.has(server.id);

        const handleMouseEnter = () => {
          if (server) {
            hoverPromptServer(server.id);
          }
          if (replaced) {
            hoverPromptTarget({ id: replaced.instanceId, label: 'replace' });
          }
        };

        const handleMouseLeave = () => {
          hoverPromptServer(null);
          if (replaced) {
            hoverPromptTarget(null);
          }
        };

        const handleClick = () => {
          hoverPromptServer(null);
          if (replaced) {
            hoverPromptTarget(null);
          }
          onAction(a);
        };

        const mainBtn = (
          <button
            key={`${a.targetServerId ?? 'new'}${a.faceUp ? '-faceup' : ''}`}
            onClick={handleClick}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            data-testid={`install-${a.targetServerId ?? 'new'}${a.faceUp ? '-faceup' : ''}`}
            title={replaced ? `Trashes ${cardDef(replaced).title} to make room` : undefined}
            className={`px-3 py-1.5 bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-slate-950 text-xs font-semibold border border-amber-300/80 transition-all flex items-center gap-1 shadow active:translate-y-[1px] ${
              canTrashSplit ? 'rounded-l-[7px]' : 'rounded-[7px]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" /> {server ? server.name : 'New remote'}
            {iceCost > 0 && ` (${iceCost}c)`}
            {replaced && ' (replace)'}
            {a.faceUp && ' (faceup)'}
          </button>
        );

        if (!canTrashSplit || !server) return mainBtn;

        return (
          <div key={`${a.targetServerId ?? 'new'}${a.faceUp ? '-faceup' : ''}`} className="inline-flex items-stretch">
            {mainBtn}
            <TrashSplitSegment
              corpTheme
              title={trashTitle(server.name)}
              onClick={() => {
                hoverPromptServer(null);
                hoverPromptTarget(null);
                setReplacing({ cardId: card.instanceId, serverId: server.id });
              }}
              onMouseEnter={() => hoverPromptServer(server.id)}
              onMouseLeave={() => hoverPromptServer(null)}
              testId={`install-replace-${server.id}`}
              className="border-amber-300/80"
            />
          </div>
        );
      })}
      {trashOnlyServers.map(server => {
        const iceCost = def.type_code === 'ice' ? server.ice.length : 0;
        return (
          <div key={`trash-only-${server.id}`} className="inline-flex items-stretch">
            <button
              disabled
              title={`Cannot install normally — trash ${what} first`}
              className="px-3 py-1.5 bg-gradient-to-b from-amber-400 to-amber-500 opacity-40 cursor-not-allowed text-slate-950 text-xs font-semibold rounded-l-[7px] border border-amber-300/80 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> {server.name}
              {iceCost > 0 && ` (${iceCost}c)`}
            </button>
            <TrashSplitSegment
              corpTheme
              title={trashTitle(server.name)}
              onClick={() => {
                hoverPromptServer(null);
                setReplacing({ cardId: card.instanceId, serverId: server.id });
              }}
              onMouseEnter={() => hoverPromptServer(server.id)}
              onMouseLeave={() => hoverPromptServer(null)}
              testId={`install-replace-${server.id}`}
              className="border-amber-300/80"
            />
          </div>
        );
      })}
    </div>
  );
}
