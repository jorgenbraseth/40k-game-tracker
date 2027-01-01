import { useState } from 'react'
import { Button } from '@/components/Button'
import { ConfirmSheet } from '@/components/ConfirmSheet'
import { PlayerNameLink } from '@/components/PlayerNameLink'
import { Select } from '@/components/Select'
import { TextAreaField, TextField } from '@/components/TextField'
import { parseArmyListText } from '@/features/game/parseArmyListText'
import { shareableOrigin } from '@/lib/platform'
import { useFactions, useForceDispositions } from '@/lib/queries/referenceData'
import {
  PAIRING_MODE_LABELS,
  useJoinTournament,
  useRegenerateTournamentInviteCode,
  useStartTournament,
  useSubmitTournamentList,
  useTournamentInviteCode,
  useUpdateTournament,
  useWithdrawTournamentPlayer,
  type PairingMode,
  type TournamentDetail,
  type TournamentList,
} from '@/lib/queries/tournaments'
import { showToast } from '@/lib/toast'
import { Panel } from './Panel'
import { TournamentLadders } from './TournamentLadders'

function InvitePanel({ tournament, isOrganizer }: { tournament: TournamentDetail; isOrganizer: boolean }) {
  const code = useTournamentInviteCode(tournament.id, true)
  const regenerate = useRegenerateTournamentInviteCode(tournament.id)
  const [copied, setCopied] = useState<'code' | 'link' | null>(null)

  const copy = async (kind: 'code' | 'link') => {
    if (!code.data) return
    try {
      await navigator.clipboard.writeText(
        kind === 'code' ? code.data : `${shareableOrigin()}/tournaments/join/${code.data}`,
      )
      setCopied(kind)
      setTimeout(() => setCopied(null), 1500)
    } catch {
      // clipboard can be denied; the code is on screen regardless
    }
  }

  return (
    <Panel title="Invite players">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-lg bg-veil-strong px-3 py-1.5 font-mono text-lg tracking-[0.25em] text-gold">
          {code.data ?? '······'}
        </span>
        {(['code', 'link'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => copy(kind)}
            disabled={!code.data}
            className="min-h-11 text-sm text-paper/60 underline hover:text-paper disabled:opacity-40"
          >
            {copied === kind ? 'Copied!' : `Copy ${kind}`}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-paper/50">Works until the tournament starts.</p>
      {isOrganizer && (
        <button
          type="button"
          disabled={regenerate.isPending}
          onClick={() => regenerate.mutate(undefined)}
          className="mt-2 text-xs text-paper/40 underline hover:text-danger"
        >
          New code (the old one stops working)
        </button>
      )}
    </Panel>
  )
}

function MyListPanel({ tournament, myList }: { tournament: TournamentDetail; myList: TournamentList | undefined }) {
  const factions = useFactions()
  const dispositions = useForceDispositions()
  const submit = useSubmitTournamentList(tournament.id)
  const [editing, setEditing] = useState(!myList)
  const [factionId, setFactionId] = useState(myList?.factionId ?? '')
  const [forceDispositionId, setForceDispositionId] = useState(myList?.forceDispositionId ?? '')
  const [armyName, setArmyName] = useState(myList?.armyName ?? '')
  const [listText, setListText] = useState(myList?.listText ?? '')
  const [listUrl, setListUrl] = useState(myList?.listUrl ?? '')

  if (!editing && myList) {
    return (
      <Panel title="Your army list">
        <p className="font-medium text-paper">
          {factions.data?.find((f) => f.id === myList.factionId)?.name} ·{' '}
          {dispositions.data?.find((d) => d.id === myList.forceDispositionId)?.name}
        </p>
        {myList.armyName && <p className="text-sm text-paper/70">{myList.armyName}</p>}
        <p className="mt-1 text-xs text-paper/50">
          Submitted. Only you and the organizer can see it until the tournament starts.
        </p>
        <Button type="button" variant="secondary" className="mt-3" onClick={() => setEditing(true)}>
          Change list
        </Button>
      </Panel>
    )
  }

  // Fills in the pickers from a pasted export, but never overrides something already picked.
  const onListText = (text: string) => {
    setListText(text)
    if (factionId && forceDispositionId) return
    const found = parseArmyListText(text, factions.data ?? [], dispositions.data ?? [])
    if (!factionId && found.factionId) setFactionId(found.factionId)
    if (!forceDispositionId && found.forceDispositionId) setForceDispositionId(found.forceDispositionId)
  }

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    submit.mutate(
      { factionId, forceDispositionId, armyName, listText, listUrl },
      { onSuccess: () => { setEditing(false); showToast('Army list submitted.') } },
    )
  }
  const complete = Boolean(factionId && forceDispositionId && (listText.trim() || listUrl.trim()))

  return (
    <Panel title="Your army list">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <TextAreaField
          label="Army list"
          value={listText}
          onChange={(e) => onListText(e.target.value)}
          rows={6}
          maxLength={20000}
          placeholder="Paste your exported army list here…"
        />
        <TextField
          label="Or a link to it"
          type="url"
          value={listUrl}
          onChange={(e) => setListUrl(e.target.value)}
          maxLength={2000}
          placeholder="https://…"
        />
        <Select label="Faction" value={factionId} onChange={(e) => setFactionId(e.target.value)}>
          <option value="">Pick faction</option>
          {factions.data?.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        <Select
          label="Force Disposition"
          value={forceDispositionId}
          onChange={(e) => setForceDispositionId(e.target.value)}
        >
          <option value="">Pick Force Disposition</option>
          {dispositions.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
        <TextField
          label="Army name (optional)"
          value={armyName}
          onChange={(e) => setArmyName(e.target.value)}
          maxLength={100}
        />
        <p className="text-xs text-paper/50">You can change this until the tournament starts. Then it's locked.</p>
        <Button type="submit" disabled={!complete || submit.isPending}>
          {submit.isPending ? 'Submitting…' : 'Submit list'}
        </Button>
        {myList && (
          <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
            Keep the submitted list
          </Button>
        )}
      </form>
    </Panel>
  )
}

function SettingsPanel({ tournament }: { tournament: TournamentDetail }) {
  const update = useUpdateTournament(tournament.id)
  const [name, setName] = useState(tournament.name)
  const settings = {
    name: tournament.name,
    pointsLimit: tournament.pointsLimit,
    plannedRounds: tournament.plannedRounds,
    pairingMode: tournament.pairingMode,
  }
  const save = (patch: Partial<typeof settings>) => update.mutate({ ...settings, ...patch })

  return (
    <Panel title="Settings">
      <div className="flex flex-col gap-3">
        <TextField
          label="Name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (!name.trim()) setName(tournament.name)
            else if (name.trim() !== tournament.name) save({ name: name.trim() })
          }}
        />
        <div className="grid grid-cols-2 gap-3">
          <Select
            label="Points limit"
            value={tournament.pointsLimit}
            disabled={update.isPending}
            onChange={(e) => save({ pointsLimit: Number(e.target.value) })}
          >
            {[500, 1000, 1500, 2000, 2500, 3000].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
          <Select
            label="Rounds"
            value={tournament.plannedRounds}
            disabled={update.isPending}
            onChange={(e) => save({ plannedRounds: Number(e.target.value) })}
          >
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </div>
        <Select
          label="Pairings"
          value={tournament.pairingMode}
          disabled={update.isPending}
          onChange={(e) => save({ pairingMode: e.target.value as PairingMode })}
        >
          {Object.entries(PAIRING_MODE_LABELS).map(([mode, label]) => (
            <option key={mode} value={mode}>
              {label}
            </option>
          ))}
        </Select>
        <p className="text-xs text-paper/50">
          {tournament.pairingMode === 'swiss'
            ? 'Round 1 is random. After that, players meet opponents with the same record, as at official 40k events. You can adjust the pairings before each round begins.'
            : 'You choose who plays whom in every round.'}
        </p>
      </div>
    </Panel>
  )
}

/** Everything before the start: who's in, whose list is missing, and (for the organizer) the
 * settings and the Start button that locks it all. */
export function TournamentSignup({ tournament, userId }: { tournament: TournamentDetail; userId: string }) {
  const isOrganizer = tournament.createdBy === userId
  const start = useStartTournament(tournament.id)
  const withdraw = useWithdrawTournamentPlayer(tournament.id)
  const join = useJoinTournament()
  const inviteCode = useTournamentInviteCode(tournament.id, isOrganizer)
  const [startOpen, setStartOpen] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)

  const missing = tournament.players.filter((p) => !p.hasList).length
  const blocked =
    tournament.players.length < 2
      ? 'Needs at least 2 players'
      : missing > 0
        ? `Waiting for ${missing} army ${missing === 1 ? 'list' : 'lists'}`
        : null
  const removing = tournament.players.find((p) => p.userId === removingId)

  return (
    <div className="flex flex-col gap-4">
      {tournament.isPlayer && (
        <MyListPanel tournament={tournament} myList={tournament.lists.find((l) => l.userId === userId)} />
      )}
      {!tournament.isPlayer && !isOrganizer && (
        <p className="text-sm text-paper/60">Ask the organizer for the invite code to join this tournament.</p>
      )}

      <Panel title={`Players · ${tournament.players.length}`}>
        {tournament.players.length === 0 && <p className="text-sm text-paper/50">Nobody has joined yet.</p>}
        <ul className="flex flex-col divide-y divide-veil-strong">
          {tournament.players.map((p) => (
            <li key={p.userId} className="flex min-h-11 items-center justify-between gap-3 text-sm">
              <PlayerNameLink userId={p.userId} name={p.displayName} avatarUrl={p.avatarUrl} className="text-paper" />
              <span className="flex flex-shrink-0 items-center gap-3">
                <span className={p.hasList ? 'text-xs text-success' : 'text-xs text-paper/40'}>
                  {p.hasList ? 'List in' : 'No list yet'}
                </span>
                {(isOrganizer || p.userId === userId) && (
                  <button
                    type="button"
                    onClick={() => setRemovingId(p.userId)}
                    className="min-h-11 text-xs text-paper/40 underline hover:text-danger"
                  >
                    {p.userId === userId ? 'Leave' : 'Remove'}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {isOrganizer && !tournament.isPlayer && (
          <Button
            type="button"
            variant="secondary"
            className="mt-3"
            disabled={!inviteCode.data || join.isPending}
            onClick={() => inviteCode.data && join.mutate(inviteCode.data)}
          >
            Play in it myself
          </Button>
        )}
      </Panel>

      {(isOrganizer || tournament.isPlayer) && <InvitePanel tournament={tournament} isOrganizer={isOrganizer} />}
      {isOrganizer && (
        <>
          <SettingsPanel tournament={tournament} />
          <TournamentLadders tournament={tournament} userId={userId} />
          <Button type="button" fullWidth disabled={blocked !== null} onClick={() => setStartOpen(true)}>
            {blocked ?? 'Start tournament'}
          </Button>
        </>
      )}

      <ConfirmSheet
        open={startOpen}
        onClose={() => setStartOpen(false)}
        onConfirm={() => start.mutate(undefined, { onSettled: () => setStartOpen(false) })}
        title="Start the tournament?"
        message={`Sign-up closes with ${tournament.players.length} players, and everyone's army list is locked and shown to the others. This can't be undone.`}
        confirmLabel="Start"
        pending={start.isPending}
      />
      <ConfirmSheet
        open={removing !== undefined}
        onClose={() => setRemovingId(null)}
        onConfirm={() => removing && withdraw.mutate(removing.userId, { onSettled: () => setRemovingId(null) })}
        title={removing?.userId === userId ? 'Leave the tournament?' : `Remove ${removing?.displayName}?`}
        message="Their place and army list are removed. The invite code still works until the start."
        confirmLabel={removing?.userId === userId ? 'Leave' : 'Remove'}
        pending={withdraw.isPending}
      />
    </div>
  )
}
