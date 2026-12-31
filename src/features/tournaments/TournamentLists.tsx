import { useState } from 'react'
import { Button } from '@/components/Button'
import { ConfirmSheet } from '@/components/ConfirmSheet'
import { PlayerNameLink } from '@/components/PlayerNameLink'
import { isSafeExternalUrl } from '@/lib/isSafeExternalUrl'
import { useFactions, useForceDispositions } from '@/lib/queries/referenceData'
import {
  useReinstateTournamentPlayer,
  useWithdrawTournamentPlayer,
  type TournamentDetail,
  type TournamentPlayer,
} from '@/lib/queries/tournaments'

function PlayerCard({
  player,
  tournament,
  userId,
}: {
  player: TournamentPlayer
  tournament: TournamentDetail
  userId: string
}) {
  const factions = useFactions()
  const dispositions = useForceDispositions()
  const withdraw = useWithdrawTournamentPlayer(tournament.id)
  const reinstate = useReinstateTournamentPlayer(tournament.id)
  const [expanded, setExpanded] = useState(false)
  const [dropOpen, setDropOpen] = useState(false)
  const list = tournament.lists.find((l) => l.userId === player.userId)
  const isOrganizer = tournament.createdBy === userId
  const isMe = player.userId === userId
  const isRunning = tournament.status === 'running'

  return (
    <li className="rounded-xl border border-veil-strong bg-veil px-4 py-3 text-sm">
      <p className="font-medium text-paper">
        <PlayerNameLink userId={player.userId} name={player.displayName} avatarUrl={player.avatarUrl} />
        {player.dropped && <span className="ml-1.5 text-xs text-paper/40">dropped</span>}
      </p>
      {list && (
        <p className="mt-1 text-paper/70">
          {factions.data?.find((f) => f.id === list.factionId)?.name} ·{' '}
          {dispositions.data?.find((d) => d.id === list.forceDispositionId)?.name}
          {list.armyName && ` · ${list.armyName}`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 text-xs text-paper/60">
        {list?.listText && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="min-h-11 underline hover:text-paper"
          >
            {expanded ? 'Hide list' : 'Show list'}
          </button>
        )}
        {isSafeExternalUrl(list?.listUrl) && (
          <a
            href={list?.listUrl ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center underline hover:text-paper"
          >
            Open list link ↗
          </a>
        )}
        {isRunning && !player.dropped && (isOrganizer || isMe) && (
          <button
            type="button"
            onClick={() => setDropOpen(true)}
            className="min-h-11 text-paper/40 underline hover:text-danger"
          >
            {isMe ? 'Drop out' : 'Drop player'}
          </button>
        )}
        {isRunning && player.dropped && isOrganizer && (
          <Button
            type="button"
            variant="ghost"
            className="text-xs"
            disabled={reinstate.isPending}
            onClick={() => reinstate.mutate(player.userId)}
          >
            Put back in
          </Button>
        )}
      </div>
      {expanded && list?.listText && (
        <pre className="mt-1 max-h-96 overflow-auto rounded-lg bg-veil-strong p-3 font-mono text-xs whitespace-pre-wrap text-paper/80">
          {list.listText}
        </pre>
      )}
      <ConfirmSheet
        open={dropOpen}
        onClose={() => setDropOpen(false)}
        onConfirm={() => withdraw.mutate(player.userId, { onSettled: () => setDropOpen(false) })}
        title={isMe ? 'Drop out of the tournament?' : `Drop ${player.displayName}?`}
        message="They won't be paired in later rounds. Results so far still count, and a game in the current round still needs a result. Only the organizer can undo this."
        confirmLabel={isMe ? 'Drop out' : 'Drop'}
        pending={withdraw.isPending}
      />
    </li>
  )
}

/** The locked field: every player with the list they're playing. */
export function TournamentLists({ tournament, userId }: { tournament: TournamentDetail; userId: string }) {
  return (
    <ul className="flex flex-col gap-2">
      {tournament.players.map((p) => (
        <PlayerCard key={p.userId} player={p} tournament={tournament} userId={userId} />
      ))}
    </ul>
  )
}
