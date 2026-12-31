import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/Button'
import { ConfirmSheet } from '@/components/ConfirmSheet'
import { PlayerNameLink } from '@/components/PlayerNameLink'
import { Sheet } from '@/components/Sheet'
import { TextField } from '@/components/TextField'
import { clsx } from '@/lib/clsx'
import {
  useCancelTournamentRound,
  useReportTournamentResult,
  useSetTournamentFinished,
  useStartTournamentGame,
  type TournamentDetail,
  type TournamentPairing,
} from '@/lib/queries/tournaments'
import { PairingEditor } from './PairingEditor'

function ScoreForm({
  pairing,
  names,
  onDone,
}: {
  pairing: TournamentPairing
  names: [string, string]
  onDone: () => void
}) {
  const report = useReportTournamentResult()
  const [vp, setVp] = useState<[string, string]>(
    pairing.result ? [String(pairing.player1Vp ?? ''), String(pairing.player2Vp ?? '')] : ['', ''],
  )
  const valid = vp.every((v) => /^\d{1,3}$/.test(v) && Number(v) <= 100)

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        report.mutate(
          { pairingId: pairing.id, player1Vp: Number(vp[0]), player2Vp: Number(vp[1]) },
          { onSuccess: onDone },
        )
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        {names.map((name, i) => (
          <TextField
            key={i}
            label={name}
            inputMode="numeric"
            value={vp[i]}
            onChange={(e) => setVp(i === 0 ? [e.target.value, vp[1]] : [vp[0], e.target.value])}
            placeholder="VP"
          />
        ))}
      </div>
      <p className="text-xs text-paper/50">Final Victory Points, 0 to 100. The higher score wins.</p>
      <Button type="submit" disabled={!valid || report.isPending}>
        {report.isPending ? 'Saving…' : 'Save result'}
      </Button>
    </form>
  )
}

function PairingCard({
  pairing,
  tournament,
  userId,
}: {
  pairing: TournamentPairing
  tournament: TournamentDetail
  userId: string
}) {
  const navigate = useNavigate()
  const startGame = useStartTournamentGame()
  const [scoreOpen, setScoreOpen] = useState(false)
  const isOrganizer = tournament.createdBy === userId
  const isMine = pairing.player1Id === userId || pairing.player2Id === userId
  const isOpen = tournament.status === 'running'
  const player = (id: string | null) => tournament.players.find((p) => p.userId === id)
  const nameOf = (id: string | null) => player(id)?.displayName ?? 'Unknown player'

  if (pairing.isBye) {
    return (
      <li className="rounded-xl border border-veil-strong bg-veil px-4 py-3 text-sm text-paper/70">
        <PlayerNameLink userId={pairing.player1Id} name={nameOf(pairing.player1Id)} className="text-paper" /> has a bye
        (counts as a win)
      </li>
    )
  }

  const canStart = isOpen && isMine && !pairing.gameId && !pairing.result
  // Mirrors report_tournament_result's own rule.
  const canReport =
    isOpen &&
    (isOrganizer || (isMine && !pairing.result && (!pairing.gameId || pairing.gameStatus === 'abandoned')))
  const showScore = pairing.result !== null || pairing.gameStatus === 'active'

  const side = (id: string | null, vp: number | null, won: boolean) => (
    <div className="flex items-center justify-between gap-3">
      <PlayerNameLink
        userId={id}
        name={nameOf(id)}
        avatarUrl={player(id)?.avatarUrl ?? null}
        className={clsx('min-w-0 truncate', won ? 'font-semibold text-paper' : 'text-paper/70')}
      />
      {showScore && <span className={clsx('font-semibold', won ? 'text-gold' : 'text-paper/60')}>{vp ?? 0}</span>}
    </div>
  )

  return (
    <li className={clsx('rounded-xl border bg-veil px-4 py-3 text-sm', isMine ? 'border-gold/50' : 'border-veil-strong')}>
      <div className="mb-2 flex items-center justify-between text-xs text-paper/50">
        <span>
          Table {pairing.tableNumber}
          {isMine && <span className="text-gold"> · your game</span>}
        </span>
        <span>
          {pairing.result === 'draw'
            ? 'Draw'
            : pairing.result
              ? 'Finished'
              : pairing.gameStatus === 'active'
                ? 'Playing now'
                : pairing.gameStatus === 'lobby'
                  ? 'Setting up'
                  : pairing.gameStatus === 'abandoned'
                    ? 'Ended early, needs a score'
                    : 'Not started'}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {side(pairing.player1Id, pairing.player1Vp, pairing.result === 'player1')}
        {side(pairing.player2Id, pairing.player2Vp, pairing.result === 'player2')}
      </div>
      {(canStart || canReport || pairing.gameId) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {canStart && (
            <Button
              type="button"
              disabled={startGame.isPending}
              onClick={() => startGame.mutate(pairing.id, { onSuccess: (gameId) => navigate(`/game/${gameId}`) })}
            >
              {startGame.isPending ? 'Opening…' : 'Start game'}
            </Button>
          )}
          {pairing.gameId && (
            <Link
              to={pairing.gameStatus === 'complete' ? `/game/${pairing.gameId}/summary` : `/game/${pairing.gameId}`}
              className="inline-flex min-h-11 items-center text-paper/70 underline hover:text-paper"
            >
              {pairing.gameStatus === 'complete' ? 'Game summary' : isMine ? 'Open game' : 'Watch game'}
            </Link>
          )}
          {canReport && (
            <button
              type="button"
              onClick={() => setScoreOpen(true)}
              className="min-h-11 text-paper/70 underline hover:text-paper"
            >
              {pairing.result ? 'Correct result' : 'Enter final score'}
            </button>
          )}
        </div>
      )}
      <Sheet open={scoreOpen} onClose={() => setScoreOpen(false)} title={`Table ${pairing.tableNumber} result`}>
        <ScoreForm
          pairing={pairing}
          names={[nameOf(pairing.player1Id), nameOf(pairing.player2Id)]}
          onDone={() => setScoreOpen(false)}
        />
      </Sheet>
    </li>
  )
}

/** The round being viewed (?round=N, defaulting to the latest) plus, for the organizer, whatever
 * comes next: pair a round, take one back, or finish. */
export function TournamentRounds({ tournament, userId }: { tournament: TournamentDetail; userId: string }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [pairingOpen, setPairingOpen] = useState(false)
  const [finishOpen, setFinishOpen] = useState(false)
  const cancelRound = useCancelTournamentRound(tournament.id)
  const setFinished = useSetTournamentFinished(tournament.id)

  const current = tournament.currentRound
  const requested = Number(searchParams.get('round'))
  const viewRound = Number.isInteger(requested) && requested >= 1 && requested <= current ? requested : current
  const inRound = (round: number) => tournament.pairings.filter((p) => p.round === round)
  const unfinished = inRound(current).filter((p) => !p.isBye && !p.result).length
  const untouched = current > 0 && inRound(current).every((p) => !p.gameId && !p.result)
  const activeCount = tournament.players.filter((p) => !p.dropped).length
  const canPairNext = current < tournament.plannedRounds && activeCount >= 2
  const isRunningOrganizer = tournament.createdBy === userId && tournament.status === 'running'

  const goToRound = (round: number) =>
    setSearchParams((params) => {
      params.set('round', String(round))
      return params
    })

  return (
    <div className="flex flex-col gap-4">
      {current > 1 && (
        <nav aria-label="Rounds" className="flex flex-wrap gap-2">
          {Array.from({ length: current }, (_, i) => i + 1).map((round) => (
            <button
              key={round}
              type="button"
              aria-current={round === viewRound ? 'page' : undefined}
              onClick={() => goToRound(round)}
              className={clsx(
                'min-h-11 rounded-lg px-4 text-sm font-medium',
                round === viewRound ? 'bg-veil-loud text-paper' : 'bg-veil text-paper/60 hover:text-paper',
              )}
            >
              Round {round}
            </button>
          ))}
        </nav>
      )}

      {current === 0 ? (
        <p className="text-sm text-paper/60">
          {isRunningOrganizer ? 'Sign-up is closed and the lists are locked.' : 'Waiting for the organizer to pair round 1.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {inRound(viewRound).map((p) => (
            <PairingCard key={p.id} pairing={p} tournament={tournament} userId={userId} />
          ))}
        </ul>
      )}

      {isRunningOrganizer && viewRound === current && (
        <div className="flex flex-col gap-2">
          {unfinished > 0 ? (
            <p className="text-center text-sm text-paper/50">
              {unfinished} {unfinished === 1 ? 'game needs' : 'games need'} a result before you can go on.
            </p>
          ) : (
            <>
              {canPairNext && (
                <Button type="button" fullWidth onClick={() => setPairingOpen(true)}>
                  Pair round {current + 1}
                </Button>
              )}
              {current > 0 && (
                <Button
                  type="button"
                  fullWidth
                  variant={canPairNext ? 'secondary' : 'primary'}
                  onClick={() => setFinishOpen(true)}
                >
                  Finish tournament
                </Button>
              )}
            </>
          )}
          {untouched && (
            <button
              type="button"
              disabled={cancelRound.isPending}
              onClick={() => cancelRound.mutate(undefined)}
              className="min-h-11 text-xs text-paper/40 underline hover:text-danger"
            >
              Undo round {current} pairings
            </button>
          )}
        </div>
      )}

      <Sheet open={pairingOpen} onClose={() => setPairingOpen(false)} title={`Round ${current + 1} pairings`}>
        <PairingEditor
          tournament={tournament}
          onStarted={() => {
            setPairingOpen(false)
            goToRound(current + 1)
          }}
        />
      </Sheet>
      <ConfirmSheet
        open={finishOpen}
        onClose={() => setFinishOpen(false)}
        onConfirm={() => setFinished.mutate(true, { onSettled: () => setFinishOpen(false) })}
        title="Finish the tournament?"
        message={
          current < tournament.plannedRounds
            ? `Only ${current} of ${tournament.plannedRounds} rounds have been played. The standings become final.`
            : 'The standings become final.'
        }
        confirmLabel="Finish"
        pending={setFinished.isPending}
      />
    </div>
  )
}
