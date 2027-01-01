import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Database } from '@/lib/database.types'
import { supabase } from '@/lib/supabase'
import type { ProposedPairing, TournamentResult } from '@/lib/swiss'
import { showToast } from '@/lib/toast'

type TournamentRow = Database['public']['Tables']['tournaments']['Row']
export type PairingMode = TournamentRow['pairing_mode']
export type TournamentStatus = 'signup' | 'running' | 'finished'

export const PAIRING_MODE_LABELS: Record<PairingMode, string> = {
  swiss: 'Automatic (Swiss)',
  manual: 'Picked by the organizer',
}

export interface TournamentSummary {
  id: string
  name: string
  createdBy: string | null
  status: TournamentStatus
  currentRound: number
  plannedRounds: number
  pointsLimit: number
  pairingMode: PairingMode
  playerCount: number
  isPlayer: boolean
}

export interface TournamentPlayer {
  userId: string
  displayName: string
  avatarUrl: string | null
  hasList: boolean
  dropped: boolean
}

export interface TournamentList {
  userId: string
  factionId: string
  forceDispositionId: string
  armyName: string | null
  listText: string | null
  listUrl: string | null
  updatedAt: string
}

export interface TournamentPairing extends TournamentResult {
  id: string
  tableNumber: number
  gameId: string | null
  /** Where the tracked game has got to, if there is one. */
  gameStatus: Database['public']['Tables']['games']['Row']['status'] | null
}

export interface TournamentDetail extends TournamentSummary {
  organizerName: string | null
  players: TournamentPlayer[]
  /** Every list once the tournament has started. Before that, RLS only returns your own (or all of
   * them, for the organizer). */
  lists: TournamentList[]
  pairings: TournamentPairing[]
  /** Ladders this tournament's games count on. */
  ladders: TournamentLadder[]
}

export interface TournamentLadder {
  id: string
  name: string
  /** A game counts only if both its players are in the ladder, so these players' games don't. */
  nonMembers: string[]
}

export const tournamentKeys = {
  all: ['tournaments'] as const,
  list: (userId: string) => ['tournaments', 'list', userId] as const,
  detail: (id: string) => ['tournaments', 'detail', id] as const,
  inviteCode: (id: string) => ['tournaments', 'invite-code', id] as const,
}

// Spelled out because invite_code isn't selectable (same as ladders) -- `*` would be refused.
const TOURNAMENT_COLUMNS =
  'id, name, created_by, created_at, points_limit, planned_rounds, pairing_mode, current_round, started_at, finished_at'

function toSummary(t: TournamentRow, playerIds: string[], userId: string | undefined): TournamentSummary {
  return {
    id: t.id,
    name: t.name,
    createdBy: t.created_by,
    status: t.finished_at ? 'finished' : t.started_at ? 'running' : 'signup',
    currentRound: t.current_round,
    plannedRounds: t.planned_rounds,
    pointsLimit: t.points_limit,
    pairingMode: t.pairing_mode,
    playerCount: playerIds.length,
    isPlayer: userId !== undefined && playerIds.includes(userId),
  }
}

export function useTournaments(userId: string | undefined) {
  return useQuery({
    queryKey: tournamentKeys.list(userId ?? ''),
    queryFn: async () => {
      const [tournamentsRes, playersRes] = await Promise.all([
        supabase.from('tournaments').select(TOURNAMENT_COLUMNS).order('created_at', { ascending: false }),
        supabase.from('tournament_players').select('tournament_id, user_id'),
      ])
      if (tournamentsRes.error) throw tournamentsRes.error
      if (playersRes.error) throw playersRes.error
      return tournamentsRes.data.map((t) =>
        toSummary(t, playersRes.data.filter((p) => p.tournament_id === t.id).map((p) => p.user_id), userId),
      )
    },
    enabled: Boolean(userId),
  })
}

export async function fetchTournament(id: string, userId: string): Promise<TournamentDetail> {
  const [tournamentRes, playersRes, listsRes, pairingsRes, tournamentLaddersRes] = await Promise.all([
    supabase.from('tournaments').select(TOURNAMENT_COLUMNS).eq('id', id).single(),
    supabase.from('tournament_players').select('*').eq('tournament_id', id).order('joined_at'),
    supabase.from('tournament_lists').select('*').eq('tournament_id', id),
    supabase.from('tournament_pairings').select('*').eq('tournament_id', id).order('round').order('table_number'),
    supabase.from('tournament_ladders').select('ladder_id').eq('tournament_id', id),
  ])
  if (tournamentRes.error) throw tournamentRes.error
  if (playersRes.error) throw playersRes.error
  if (listsRes.error) throw listsRes.error
  if (pairingsRes.error) throw pairingsRes.error
  if (tournamentLaddersRes.error) throw tournamentLaddersRes.error

  const t = tournamentRes.data
  const profileIds = [...new Set([...playersRes.data.map((p) => p.user_id), ...(t.created_by ? [t.created_by] : [])])]
  const gameIds = pairingsRes.data.map((p) => p.game_id).filter((g): g is string => g !== null)
  const ladderIds = tournamentLaddersRes.data.map((l) => l.ladder_id)
  const [profilesRes, gamesRes, totalsRes, laddersRes, ladderMembersRes] = await Promise.all([
    supabase.from('profiles').select('id, display_name, avatar_url').in('id', profileIds),
    gameIds.length
      ? supabase.from('games').select('id, status, outcome').in('id', gameIds)
      : Promise.resolve({ data: [], error: null }),
    gameIds.length
      ? supabase.from('game_totals').select('game_id, seat, total_vp').in('game_id', gameIds)
      : Promise.resolve({ data: [], error: null }),
    ladderIds.length
      ? supabase.from('ladders').select('id, name').in('id', ladderIds).order('name')
      : Promise.resolve({ data: [], error: null }),
    ladderIds.length
      ? supabase.from('ladder_members').select('ladder_id, user_id').in('ladder_id', ladderIds)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (profilesRes.error) throw profilesRes.error
  if (gamesRes.error) throw gamesRes.error
  if (totalsRes.error) throw totalsRes.error
  if (laddersRes.error) throw laddersRes.error
  if (ladderMembersRes.error) throw ladderMembersRes.error

  const profileById = new Map(profilesRes.data.map((p) => [p.id, p]))
  const gameById = new Map((gamesRes.data ?? []).map((g) => [g.id, g]))
  const vpBySeat = new Map((totalsRes.data ?? []).map((v) => [`${v.game_id}:${v.seat}`, v.total_vp]))
  const ladderMembership = new Set((ladderMembersRes.data ?? []).map((m) => `${m.ladder_id}:${m.user_id}`))

  return {
    ...toSummary(t, playersRes.data.map((p) => p.user_id), userId),
    organizerName: t.created_by ? (profileById.get(t.created_by)?.display_name ?? null) : null,
    players: playersRes.data.map((p) => ({
      userId: p.user_id,
      displayName: profileById.get(p.user_id)?.display_name ?? 'Unknown player',
      avatarUrl: profileById.get(p.user_id)?.avatar_url ?? null,
      hasList: p.list_submitted_at !== null,
      dropped: p.dropped_at !== null,
    })),
    lists: listsRes.data.map((l) => ({
      userId: l.user_id,
      factionId: l.faction_id,
      forceDispositionId: l.force_disposition_id,
      armyName: l.army_name,
      listText: l.list_text,
      listUrl: l.list_url,
      updatedAt: l.updated_at,
    })),
    pairings: pairingsRes.data.map((p) => {
      // A recorded result wins; otherwise the tracked game's own, live. The database copies the
      // latter onto the pairing when the round closes (freeze_tournament_results).
      const game = p.game_id ? gameById.get(p.game_id) : undefined
      const liveResult =
        game?.status === 'complete' && game.outcome
          ? ({ seat_1: 'player1', seat_2: 'player2', draw: 'draw' } as const)[game.outcome]
          : null
      return {
        id: p.id,
        round: p.round,
        tableNumber: p.table_number,
        player1Id: p.player1_id,
        player2Id: p.player2_id,
        isBye: p.is_bye,
        gameId: p.game_id,
        gameStatus: game?.status ?? null,
        result: p.result ?? liveResult,
        player1Vp: p.player1_vp ?? (game ? (vpBySeat.get(`${game.id}:1`) ?? 0) : null),
        player2Vp: p.player2_vp ?? (game ? (vpBySeat.get(`${game.id}:2`) ?? 0) : null),
      }
    }),
    ladders: (laddersRes.data ?? []).map((l) => ({
      id: l.id,
      name: l.name,
      nonMembers: playersRes.data
        .filter((p) => !ladderMembership.has(`${l.id}:${p.user_id}`))
        .map((p) => profileById.get(p.user_id)?.display_name ?? 'Unknown player'),
    })),
  }
}

/** Polled while the event is on, so everyone sees new pairings and results without reloading. */
export function useTournament(id: string | undefined, userId: string | undefined) {
  return useQuery({
    queryKey: tournamentKeys.detail(id ?? ''),
    queryFn: () => fetchTournament(id as string, userId as string),
    enabled: Boolean(id && userId),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.status === 'finished' ? false : 15_000),
  })
}

export function useTournamentInviteCode(id: string, enabled: boolean) {
  return useQuery({
    queryKey: tournamentKeys.inviteCode(id),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_tournament_invite_code', { p_tournament_id: id })
      if (error) throw error
      return data
    },
    enabled,
  })
}

/** The server's own message says exactly which rule was hit ("army lists are locked"), so show it. */
const toastError = (error: Error) => showToast(error.message || 'Something went wrong. Try again.')

/** Shared shape of every tournament write: run it, then refresh everything tournament-related. */
function useTournamentMutation<Input, Output>(
  mutationFn: (input: Input) => Promise<Output>,
  onError: ((error: Error) => void) | undefined = toastError,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onError,
    // On failure too: the usual cause is that someone else changed something first.
    onSettled: () => queryClient.invalidateQueries({ queryKey: tournamentKeys.all }),
  })
}

export const useCreateTournament = () =>
  useTournamentMutation(async (name: string) => {
    const { data, error } = await supabase.rpc('create_tournament', { p_name: name })
    if (error) throw error
    return data
  })

/** No toast: a wrong code or a tournament that has started is explained next to the field. */
export const useJoinTournament = () =>
  useTournamentMutation(
    async (code: string) => {
      const { data, error } = await supabase.rpc('join_tournament_by_invite_code', { p_code: code })
      if (error) throw error
      return data
    },
    () => {},
  )

export const useUpdateTournament = (id: string) =>
  useTournamentMutation(
    async (input: { name: string; pointsLimit: number; plannedRounds: number; pairingMode: PairingMode }) => {
      const { error } = await supabase.rpc('update_tournament', {
        p_tournament_id: id,
        p_name: input.name,
        p_points_limit: input.pointsLimit,
        p_planned_rounds: input.plannedRounds,
        p_pairing_mode: input.pairingMode,
      })
      if (error) throw error
    },
  )

export const useRegenerateTournamentInviteCode = (id: string) =>
  useTournamentMutation(async () => {
    const { error } = await supabase.rpc('regenerate_tournament_invite_code', { p_tournament_id: id })
    if (error) throw error
  })

export const useDeleteTournament = (id: string) =>
  useTournamentMutation(async () => {
    const { error } = await supabase.from('tournaments').delete().eq('id', id)
    if (error) throw error
  })

export const useSubmitTournamentList = (id: string) =>
  useTournamentMutation(async (input: Omit<TournamentList, 'userId' | 'updatedAt'>) => {
    const { error } = await supabase.rpc('submit_tournament_list', {
      p_tournament_id: id,
      p_faction_id: input.factionId,
      p_force_disposition_id: input.forceDispositionId,
      p_army_name: input.armyName,
      p_list_text: input.listText,
      p_list_url: input.listUrl,
    })
    if (error) throw error
  })

/** Leaves (or removes) a player before the start; drops them from later rounds after it. */
export const useWithdrawTournamentPlayer = (id: string) =>
  useTournamentMutation(async (userId: string) => {
    const { error } = await supabase.rpc('withdraw_tournament_player', { p_tournament_id: id, p_user_id: userId })
    if (error) throw error
  })

export const useReinstateTournamentPlayer = (id: string) =>
  useTournamentMutation(async (userId: string) => {
    const { error } = await supabase.rpc('reinstate_tournament_player', { p_tournament_id: id, p_user_id: userId })
    if (error) throw error
  })

export const useStartTournament = (id: string) =>
  useTournamentMutation(async () => {
    const { error } = await supabase.rpc('start_tournament', { p_tournament_id: id })
    if (error) throw error
  })

export const useStartTournamentRound = (id: string) =>
  useTournamentMutation(async (input: { round: number; pairings: ProposedPairing[] }) => {
    const { error } = await supabase.rpc('start_tournament_round', {
      p_tournament_id: id,
      p_round: input.round,
      p_pairings: input.pairings.map((p) => ({ player1: p.player1Id, player2: p.player2Id })),
    })
    if (error) throw error
  })

export const useCancelTournamentRound = (id: string) =>
  useTournamentMutation(async () => {
    const { error } = await supabase.rpc('cancel_tournament_round', { p_tournament_id: id })
    if (error) throw error
  })

export const useStartTournamentGame = () =>
  useTournamentMutation(async (pairingId: string) => {
    const { data, error } = await supabase.rpc('start_tournament_game', { p_pairing_id: pairingId })
    if (error) throw error
    return data
  })

export const useReportTournamentResult = () =>
  useTournamentMutation(async (input: { pairingId: string; player1Vp: number; player2Vp: number }) => {
    const { error } = await supabase.rpc('report_tournament_result', {
      p_pairing_id: input.pairingId,
      p_player1_vp: input.player1Vp,
      p_player2_vp: input.player2Vp,
    })
    if (error) throw error
  })

export const useSetTournamentLadders = (id: string) =>
  useTournamentMutation(async (ladderIds: string[]) => {
    const { error } = await supabase.rpc('set_tournament_ladders', { p_tournament_id: id, p_ladder_ids: ladderIds })
    if (error) throw error
  })

export const useSetTournamentFinished = (id: string) =>
  useTournamentMutation(async (finished: boolean) => {
    const { error } = await supabase.rpc('set_tournament_finished', { p_tournament_id: id, p_finished: finished })
    if (error) throw error
  })
