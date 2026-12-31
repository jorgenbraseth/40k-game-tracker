import { Link } from 'react-router-dom'
import type { GameDetail } from '@/lib/queries/games'

/** "Round 2 of Winter GT", back to that round of the tournament. Nothing for any other game. */
export function TournamentGameLink({ tournament }: { tournament: GameDetail['tournament'] }) {
  if (!tournament) return null
  return (
    <Link
      to={`/tournaments/${tournament.id}?round=${tournament.round}`}
      className="self-center text-sm text-gold underline hover:text-paper"
    >
      Round {tournament.round} of {tournament.name}
    </Link>
  )
}
