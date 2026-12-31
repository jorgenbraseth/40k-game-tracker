import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '@/components/Button'
import { EmptyState, ErrorBanner, Spinner } from '@/components/Feedback'
import { TextField } from '@/components/TextField'
import { useAuth } from '@/features/auth/AuthProvider'
import {
  useCreateTournament,
  useJoinTournament,
  useTournaments,
  type TournamentSummary,
} from '@/lib/queries/tournaments'
import { tournamentStatusLabel } from './tournamentStatus'

function TournamentRow({ tournament }: { tournament: TournamentSummary }) {
  return (
    <li>
      <Link
        to={`/tournaments/${tournament.id}`}
        className="flex items-center justify-between gap-3 rounded-xl border border-veil-strong bg-veil p-4 hover:bg-veil-strong"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium text-paper">{tournament.name}</span>
          <span className="block text-xs text-paper/50">
            {tournament.playerCount} {tournament.playerCount === 1 ? 'player' : 'players'} · {tournament.pointsLimit} pts
          </span>
        </span>
        <span className="flex-shrink-0 text-xs font-medium text-gold">{tournamentStatusLabel(tournament)}</span>
      </Link>
    </li>
  )
}

export function TournamentsPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const tournaments = useTournaments(user?.id)
  const create = useCreateTournament()
  const join = useJoinTournament()
  const [newName, setNewName] = useState('')
  const [code, setCode] = useState('')

  if (tournaments.isLoading) return <Spinner label="Loading tournaments…" />
  if (tournaments.isError) {
    return <ErrorBanner message="Couldn't load tournaments." onRetry={() => tournaments.refetch()} />
  }
  if (!user) return null

  const all = tournaments.data ?? []
  const mine = all.filter((t) => t.isPlayer || t.createdBy === user.id)
  const others = all.filter((t) => !t.isPlayer && t.createdBy !== user.id)

  const onCreate = (e: React.FormEvent) => {
    e.preventDefault()
    create.mutate(newName.trim(), { onSuccess: (id) => navigate(`/tournaments/${id}`) })
  }
  const onJoin = (e: React.FormEvent) => {
    e.preventDefault()
    join.mutate(code, { onSuccess: (id) => navigate(`/tournaments/${id}`) })
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-xl font-semibold text-paper">Tournaments</h1>
        <p className="mt-1 text-sm text-paper/50">
          Players join and add their army lists. When you start the tournament, sign-up closes and the lists lock.
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <form onSubmit={onCreate} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label="Start a new tournament"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={100}
              placeholder="e.g. Winter GT"
            />
          </div>
          <Button type="submit" disabled={create.isPending || !newName.trim()}>
            {create.isPending ? 'Creating…' : 'Create'}
          </Button>
        </form>
        <form onSubmit={onJoin} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label="Join with an invite code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={6}
              autoCapitalize="characters"
              autoCorrect="off"
              placeholder="ABC123"
              error={join.isError ? join.error.message : undefined}
            />
          </div>
          <Button type="submit" variant="secondary" disabled={join.isPending || code.length < 6}>
            {join.isPending ? 'Joining…' : 'Join'}
          </Button>
        </form>
      </div>

      <section>
        <h2 className="mb-2 text-sm font-semibold tracking-wide text-paper/60 uppercase">Your tournaments</h2>
        {mine.length === 0 ? (
          <EmptyState title="No tournaments yet" description="Create one above, or join one with its invite code." />
        ) : (
          <ul className="flex flex-col gap-2">
            {mine.map((t) => (
              <TournamentRow key={t.id} tournament={t} />
            ))}
          </ul>
        )}
      </section>

      {others.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-paper/60 uppercase">Other tournaments</h2>
          <ul className="flex flex-col gap-2">
            {others.map((t) => (
              <TournamentRow key={t.id} tournament={t} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
