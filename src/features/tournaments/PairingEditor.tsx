import { useState } from 'react'
import { Button } from '@/components/Button'
import { useStartTournamentRound, type TournamentDetail } from '@/lib/queries/tournaments'
import { proposePairings } from '@/lib/swiss'

/**
 * The next round before it's announced: seats in table order, two per table. In 'swiss' mode it
 * opens filled in by proposePairings; in 'manual' mode it opens empty. Either way the organizer
 * can change any seat -- picking someone already seated swaps the two, so nobody can end up
 * paired twice or left out.
 */
export function PairingEditor({ tournament, onStarted }: { tournament: TournamentDetail; onStarted: () => void }) {
  const round = tournament.currentRound + 1
  const active = tournament.players.filter((p) => !p.dropped)
  const startRound = useStartTournamentRound(tournament.id)
  const [seats, setSeats] = useState<Array<string | null>>(() =>
    tournament.pairingMode === 'swiss'
      ? proposePairings(
          active.map((p) => p.userId),
          tournament.pairings,
        ).flatMap((p) => (p.player2Id ? [p.player1Id, p.player2Id] : [p.player1Id]))
      : active.map(() => null),
  )

  const setSeat = (index: number, playerId: string) =>
    setSeats((current) => {
      const next = [...current]
      const from = current.indexOf(playerId)
      if (from !== -1) next[from] = current[index]
      next[index] = playerId
      return next
    })

  const havePlayed = (a: string | null, b: string | null) =>
    a !== null &&
    b !== null &&
    tournament.pairings.some(
      (p) => (p.player1Id === a && p.player2Id === b) || (p.player1Id === b && p.player2Id === a),
    )

  const tables = Array.from({ length: Math.ceil(seats.length / 2) }, (_, i) => i * 2)
  const complete = seats.every((s) => s !== null)

  const onConfirm = () =>
    startRound.mutate(
      {
        round,
        pairings: tables.map((i) => ({ player1Id: seats[i] as string, player2Id: seats[i + 1] ?? null })),
      },
      { onSuccess: onStarted },
    )

  const seatPicker = (index: number, label: string) => (
    <select
      aria-label={label}
      value={seats[index] ?? ''}
      onChange={(e) => setSeat(index, e.target.value)}
      className="min-h-11 w-full min-w-0 rounded-lg border border-veil-strong bg-veil px-2 py-2 text-sm text-paper focus:border-gold focus:outline-none"
    >
      {seats[index] === null && <option value="">Pick player</option>}
      {active.map((p) => (
        <option key={p.userId} value={p.userId}>
          {p.displayName}
        </option>
      ))}
    </select>
  )

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-paper/60">
        {tournament.pairingMode === 'manual'
          ? 'Pick who plays whom.'
          : round === 1
            ? 'Drawn at random. Change a player to swap them with another.'
            : 'Matched by record. Change a player to swap them with another.'}
      </p>
      <ol className="flex flex-col gap-3">
        {tables.map((i) => {
          const table = i / 2 + 1
          const isBye = i + 1 >= seats.length
          return (
            <li key={i}>
              <p className="mb-1 text-xs text-paper/50">
                {isBye ? 'Bye (counts as a win)' : `Table ${table}`}
                {havePlayed(seats[i], seats[i + 1] ?? null) && <span className="text-gold"> · already played</span>}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {seatPicker(i, isBye ? 'Bye' : `Table ${table}, player 1`)}
                {!isBye && seatPicker(i + 1, `Table ${table}, player 2`)}
              </div>
            </li>
          )
        })}
      </ol>
      <Button type="button" fullWidth disabled={!complete || startRound.isPending} onClick={onConfirm}>
        {startRound.isPending ? 'Starting…' : `Start round ${round}`}
      </Button>
    </div>
  )
}
