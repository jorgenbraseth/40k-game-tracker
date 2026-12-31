import type { TournamentSummary } from '@/lib/queries/tournaments'

export function tournamentStatusLabel(t: Pick<TournamentSummary, 'status' | 'currentRound' | 'plannedRounds'>): string {
  if (t.status === 'signup') return 'Sign-up open'
  if (t.status === 'finished') return 'Finished'
  return t.currentRound === 0 ? 'Started' : `Round ${t.currentRound} of ${t.plannedRounds}`
}
