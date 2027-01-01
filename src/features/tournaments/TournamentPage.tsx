import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ConfirmSheet } from '@/components/ConfirmSheet'
import { ErrorBanner, Spinner } from '@/components/Feedback'
import { useAuth } from '@/features/auth/AuthProvider'
import { clsx } from '@/lib/clsx'
import {
  PAIRING_MODE_LABELS,
  useDeleteTournament,
  useSetTournamentFinished,
  useTournament,
} from '@/lib/queries/tournaments'
import { TournamentLadders } from './TournamentLadders'
import { TournamentLists } from './TournamentLists'
import { TournamentRounds } from './TournamentRounds'
import { TournamentSignup } from './TournamentSignup'
import { TournamentStandings } from './TournamentStandings'
import { tournamentStatusLabel } from './tournamentStatus'

const VIEWS = [
  { key: 'rounds', label: 'Rounds' },
  { key: 'standings', label: 'Standings' },
  { key: 'lists', label: 'Players & lists' },
] as const

/** One tournament. Before the start it's the sign-up page; after it, three views picked by ?view=
 * (rounds while it's being played, standings once it's finished, unless the URL says otherwise). */
export function TournamentPage() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { data: tournament, isLoading, isError, refetch } = useTournament(id, user?.id)
  const deleteTournament = useDeleteTournament(id ?? '')
  const setFinished = useSetTournamentFinished(id ?? '')
  const [deleteOpen, setDeleteOpen] = useState(false)

  if (isLoading) return <Spinner label="Loading tournament…" />
  if (!tournament) {
    return isError ? <ErrorBanner message="Couldn't load this tournament." onRetry={() => refetch()} /> : null
  }
  if (!user) return null

  const isOrganizer = tournament.createdBy === user.id
  const requested = VIEWS.find((v) => v.key === searchParams.get('view'))?.key
  const view =
    requested ?? (tournament.status === 'finished' && !searchParams.has('round') ? 'standings' : 'rounds')

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link to="/tournaments" className="text-xs text-paper/50 underline hover:text-paper">
          All tournaments
        </Link>
        <h1 className="mt-1 text-xl font-semibold break-words text-paper">{tournament.name}</h1>
        <p className="mt-1 text-sm font-medium text-gold">{tournamentStatusLabel(tournament)}</p>
        <p className="mt-0.5 text-xs text-paper/50">
          {tournament.pointsLimit} pts · {tournament.plannedRounds} {tournament.plannedRounds === 1 ? 'round' : 'rounds'}{' '}
          · Pairings: {PAIRING_MODE_LABELS[tournament.pairingMode]}
          {tournament.organizerName && ` · Run by ${tournament.organizerName}`}
        </p>
        {tournament.ladders.length > 0 && (
          <p className="mt-0.5 text-xs text-paper/50">
            Games count on {tournament.ladders.map((l) => l.name).join(', ')}
          </p>
        )}
      </div>

      {tournament.status === 'signup' ? (
        <TournamentSignup tournament={tournament} userId={user.id} />
      ) : (
        <>
          <nav aria-label="Tournament views" className="flex border-b border-veil-strong">
            {VIEWS.map((v) => (
              <Link
                key={v.key}
                to={`?view=${v.key}`}
                aria-current={v.key === view ? 'page' : undefined}
                className={clsx(
                  '-mb-px flex min-h-11 items-center border-b-2 px-3 text-sm font-medium',
                  v.key === view ? 'border-gold text-paper' : 'border-transparent text-paper/50 hover:text-paper',
                )}
              >
                {v.label}
              </Link>
            ))}
          </nav>
          {view === 'rounds' && <TournamentRounds tournament={tournament} userId={user.id} />}
          {view === 'standings' && <TournamentStandings tournament={tournament} />}
          {view === 'lists' && <TournamentLists tournament={tournament} userId={user.id} />}
          {isOrganizer && view === 'rounds' && <TournamentLadders tournament={tournament} userId={user.id} />}
        </>
      )}

      {isOrganizer && (
        <div className="flex flex-wrap gap-x-4 border-t border-veil-strong pt-2 text-xs text-paper/40">
          {tournament.status === 'finished' && (
            <button
              type="button"
              disabled={setFinished.isPending}
              onClick={() => setFinished.mutate(false)}
              className="min-h-11 underline hover:text-paper"
            >
              Reopen to correct a result
            </button>
          )}
          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="min-h-11 underline hover:text-danger"
          >
            Delete tournament
          </button>
        </div>
      )}
      <ConfirmSheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => deleteTournament.mutate(undefined, { onSuccess: () => navigate('/tournaments') })}
        title="Delete this tournament?"
        message="Players, army lists, pairings and standings are removed for everyone. Games played in it stay in people's history. This can't be undone."
        confirmLabel="Delete tournament"
        pending={deleteTournament.isPending}
      />
    </div>
  )
}
