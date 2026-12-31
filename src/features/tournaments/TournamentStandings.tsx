import { useMemo } from 'react'
import { PlayerNameLink } from '@/components/PlayerNameLink'
import type { TournamentDetail } from '@/lib/queries/tournaments'
import { computeTournamentStandings } from '@/lib/swiss'

export function TournamentStandings({ tournament }: { tournament: TournamentDetail }) {
  const standings = useMemo(
    () => computeTournamentStandings(tournament.players.map((p) => p.userId), tournament.pairings),
    [tournament],
  )
  const playerById = new Map(tournament.players.map((p) => [p.userId, p]))

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-paper/40 uppercase">
              <th className="py-1 pr-2">#</th>
              <th className="py-1 pr-2">Player</th>
              <th className="py-1 pr-2 text-right">W</th>
              <th className="py-1 pr-2 text-right">D</th>
              <th className="py-1 pr-2 text-right">L</th>
              <th className="py-1 pr-2 text-right">Opp</th>
              <th className="py-1 text-right">VP</th>
            </tr>
          </thead>
          <tbody>
            {standings.map((row) => {
              const player = playerById.get(row.playerId)
              return (
                <tr key={row.playerId} className="border-t border-veil-strong">
                  <td className="py-2 pr-2 text-paper/50">{row.rank}</td>
                  <td className="py-2 pr-2 font-medium text-paper">
                    <PlayerNameLink
                      userId={row.playerId}
                      name={player?.displayName ?? 'Unknown player'}
                      avatarUrl={player?.avatarUrl ?? null}
                    />
                    {player?.dropped && <span className="ml-1.5 text-xs text-paper/40">dropped</span>}
                  </td>
                  <td className="py-2 pr-2 text-right font-semibold text-gold">{row.wins}</td>
                  <td className="py-2 pr-2 text-right text-paper/70">{row.draws}</td>
                  <td className="py-2 pr-2 text-right text-paper/70">{row.losses}</td>
                  <td className="py-2 pr-2 text-right text-paper/70">{Math.round(row.opponentWinRate * 100)}%</td>
                  <td className="py-2 text-right text-paper/70">{row.vp}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-paper/50">
        Ranked by record, then by how often your opponents won (Opp), then by total Victory Points.
      </p>
    </div>
  )
}
