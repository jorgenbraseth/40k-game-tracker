import { LadderPicker } from '@/components/LadderPicker'
import { useLadders } from '@/lib/queries/ladders'
import { useSetTournamentLadders, type TournamentDetail } from '@/lib/queries/tournaments'
import { Panel } from './Panel'

/** The organizer's pick of which ladders the tournament's games count on. Changeable at any time:
 * games already played are added or taken off to match. Hidden if they aren't in any ladder. */
export function TournamentLadders({ tournament, userId }: { tournament: TournamentDetail; userId: string }) {
  const ladders = useLadders(userId)
  const setLadders = useSetTournamentLadders(tournament.id)
  const selected = tournament.ladders.map((l) => l.id)
  const options = (ladders.data ?? []).filter((l) => (l.isMember && !l.archivedAt) || selected.includes(l.id))
  if (options.length === 0) return null

  return (
    <Panel title="Count games on a ladder">
      <LadderPicker
        ladderIds={selected}
        ladderOptions={options}
        disabled={setLadders.isPending}
        onChange={(next) => setLadders.mutate(next)}
      />
      <p className="mt-2 text-xs text-paper/50">
        A game counts when both players are in the ladder. This includes games already played.
      </p>
      {tournament.ladders
        .filter((l) => l.nonMembers.length > 0)
        .map((l) => (
          <p key={l.id} className="mt-1 text-xs text-gold">
            Not in {l.name}: {l.nonMembers.join(', ')}
          </p>
        ))}
    </Panel>
  )
}
