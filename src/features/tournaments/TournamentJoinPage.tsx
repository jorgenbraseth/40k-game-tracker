import { useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ErrorBanner, Spinner } from '@/components/Feedback'
import { useJoinTournament } from '@/lib/queries/tournaments'

/** Landing target for a shared invite link (/tournaments/join/:code) -- same join-on-arrival as
 * LadderJoinPage, but lands on the tournament itself, since the next thing to do is add a list. */
export function TournamentJoinPage() {
  const { code } = useParams<{ code: string }>()
  const navigate = useNavigate()
  const join = useJoinTournament()
  const attemptedCode = useRef<string | null>(null)

  useEffect(() => {
    if (!code || attemptedCode.current === code) return
    attemptedCode.current = code
    join.mutate(code, { onSuccess: (id) => navigate(`/tournaments/${id}`, { replace: true }) })
    // Same reasoning as LadderJoinPage: only a different code should ever join again.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  if (join.isError) return <ErrorBanner message={join.error.message || "That invite link doesn't work."} />
  return <Spinner label="Joining tournament…" />
}
