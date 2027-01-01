import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Database, SecondaryDiscardReason } from '@/lib/database.types'
import { resolveMissionId } from '@/lib/missionResolution'
import { isDrafting, useGameDraft, writeOrQueue } from '@/lib/queries/gameDraft'
import { referenceKeys } from '@/lib/queries/referenceData'
import { supabase } from '@/lib/supabase'
import { showToast } from '@/lib/toast'

type MissionPairingRow = Database['public']['Tables']['missions']['Row']

type GamePlayerRow = Database['public']['Tables']['game_players']['Row']
type GameRow = Database['public']['Tables']['games']['Row']

export const gameKeys = {
  detail: (gameId: string) => ['game', gameId] as const,
}

export interface GameDetail {
  game: GameRow
  /** Every ladder this game is tagged to (issue #75) -- a game can belong to any combination of
   * ladders at once, so this lives as its own array rather than a single nullable column on
   * `game` the way games.ladder_id used to work. */
  ladderIds: string[]
  /** Name and admin (creator) of each ladder in ladderIds -- for labelling contests and
   * invalidations, and for knowing whether the viewer is the admin who resolves them. */
  ladders: Array<{ id: string; name: string; createdBy: string | null }>
  /** Set when this is a tournament round's game (tournament_pairings.game_id or ladder_game_id) -- each seat's
   * faction, Force Disposition and list then come from the locked tournament list. */
  tournament: { id: string; name: string; round: number } | null
  /** Display names by user id for everyone fetched above -- seats, contesters, and admins who
   * invalidated this game. */
  profileNames: Record<string, string>
  players: Array<{
    player: GamePlayerRow
    profile: { display_name: string; avatar_url: string | null } | null
    /** Set only when the seat is unclaimed and the bookkeeper attributed it to a real ladder
     * member (game_players.represents_user_id) -- purely descriptive, grants that account no
     * access to this game. */
    representsDisplayName: string | null
    factionName: string | null
    forceDispositionName: string | null
    primaryTotal: number
    secondaryTotal: number
    /** +10VP if this player's army is painted (game_players.painted_bonus) -- its own thing, not
     * primary or secondary VP, entered on the End of Game screen. */
    paintedBonusVp: number
    totalVp: number
  }>
  roundScores: Database['public']['Tables']['round_scores']['Row'][]
  /** Command Points gained/spent per seat per battle round -- entered manually, same as every
   * other score, never auto-granted. Remaining CP is just the running sum, computed where it's
   * displayed rather than stored (see 20260322000000_command_points.sql). */
  commandPoints: Database['public']['Tables']['command_points']['Row'][]
  secondaryScores: Database['public']['Tables']['secondary_scores']['Row'][]
  secondaryDraws: Database['public']['Tables']['secondary_draws']['Row'][]
  primaryTicks: Database['public']['Tables']['primary_objective_ticks']['Row'][]
  secondaryTicks: Database['public']['Tables']['secondary_objective_ticks']['Row'][]
  /** Still-open contests on this game, one per ladder contested (see
   * 20260928000000_game_contests.sql). RLS only returns these to the game's own players and the
   * contested ladder's admin -- everyone else always sees an empty list. */
  pendingContests: Database['public']['Tables']['game_contests']['Row'][]
  /** Ladders whose admin removed this game from their standings, with the reason. Public, same
   * as the ladder's standings themselves. */
  invalidations: Database['public']['Tables']['ladder_game_invalidations']['Row'][]
}

export async function fetchGameDetail(gameId: string): Promise<GameDetail> {
  const [
    gameRes,
    playersRes,
    roundRes,
    secondaryRes,
    secondaryDrawsRes,
    totalsRes,
    primaryTicksRes,
    secondaryTicksRes,
    commandPointsRes,
    gameLaddersRes,
    contestsRes,
    invalidationsRes,
    pairingRes,
  ] = await Promise.all([
    supabase.from('games').select('*').eq('id', gameId).single(),
    supabase.from('game_players').select('*').eq('game_id', gameId).order('seat'),
    supabase.from('round_scores').select('*').eq('game_id', gameId),
    supabase.from('secondary_scores').select('*').eq('game_id', gameId),
    supabase.from('secondary_draws').select('*').eq('game_id', gameId),
    supabase.from('game_totals').select('*').eq('game_id', gameId),
    supabase.from('primary_objective_ticks').select('*').eq('game_id', gameId),
    supabase.from('secondary_objective_ticks').select('*').eq('game_id', gameId),
    supabase.from('command_points').select('*').eq('game_id', gameId),
    supabase.from('game_ladders').select('ladder_id').eq('game_id', gameId),
    supabase.from('game_contests').select('*').eq('game_id', gameId).eq('status', 'pending').order('created_at'),
    supabase.from('ladder_game_invalidations').select('*').eq('game_id', gameId),
    supabase
      .from('tournament_pairings')
      .select('tournament_id, round')
      .or(`game_id.eq.${gameId},ladder_game_id.eq.${gameId}`)
      .maybeSingle(),
  ])

  if (gameRes.error) throw gameRes.error
  if (playersRes.error) throw playersRes.error
  if (roundRes.error) throw roundRes.error
  if (secondaryRes.error) throw secondaryRes.error
  if (secondaryDrawsRes.error) throw secondaryDrawsRes.error
  if (totalsRes.error) throw totalsRes.error
  if (primaryTicksRes.error) throw primaryTicksRes.error
  if (secondaryTicksRes.error) throw secondaryTicksRes.error
  if (commandPointsRes.error) throw commandPointsRes.error
  if (gameLaddersRes.error) throw gameLaddersRes.error
  if (contestsRes.error) throw contestsRes.error
  if (invalidationsRes.error) throw invalidationsRes.error
  if (pairingRes.error) throw pairingRes.error

  // A seat nobody has joined yet has user_id = null (the bookkeeper can
  // fill it in themselves, on behalf of a player who never needs to sign
  // in at all) -- look up profiles for whichever accounts are actually
  // linked, whether claimed (user_id) or just attributed for ladder
  // standings (represents_user_id).
  const userIds = [
    ...new Set(
      [
        ...playersRes.data.flatMap((p) => [p.user_id, p.represents_user_id]),
        // Whoever raised a contest is always one of the seats above, but the admin who
        // invalidated a game usually isn't -- both get named in the contest panel.
        ...contestsRes.data.map((c) => c.contested_by),
        ...invalidationsRes.data.map((i) => i.invalidated_by),
      ].filter((id): id is string => Boolean(id)),
    ),
  ]
  const factionIds = playersRes.data.map((p) => p.faction_id).filter((id): id is string => Boolean(id))
  const forceDispositionIds = playersRes.data
    .map((p) => p.force_disposition_id)
    .filter((id): id is string => Boolean(id))

  const ladderIds = gameLaddersRes.data.map((r) => r.ladder_id)

  const [profilesRes, factionsRes, forceDispositionsRes, laddersRes, tournamentRes] = await Promise.all([
    userIds.length
      ? supabase.from('profiles').select('id, display_name, avatar_url').in('id', userIds)
      : Promise.resolve({ data: [], error: null }),
    factionIds.length
      ? supabase.from('factions').select('id, name').in('id', factionIds)
      : Promise.resolve({ data: [], error: null }),
    forceDispositionIds.length
      ? supabase.from('force_dispositions').select('id, name').in('id', forceDispositionIds)
      : Promise.resolve({ data: [], error: null }),
    // Invalidated ladders are included even if the game's since been untagged from one -- the
    // invalidation row outlives the tag (see ladder_game_invalidations' own comment).
    ladderIds.length || invalidationsRes.data.length
      ? supabase
          .from('ladders')
          .select('id, name, created_by')
          .in('id', [...new Set([...ladderIds, ...invalidationsRes.data.map((i) => i.ladder_id)])])
      : Promise.resolve({ data: [], error: null }),
    pairingRes.data
      ? supabase.from('tournaments').select('id, name').eq('id', pairingRes.data.tournament_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (profilesRes.error) throw profilesRes.error
  if (factionsRes.error) throw factionsRes.error
  if (forceDispositionsRes.error) throw forceDispositionsRes.error
  if (laddersRes.error) throw laddersRes.error
  if (tournamentRes.error) throw tournamentRes.error

  const profileById = new Map(profilesRes.data?.map((p) => [p.id, p]))
  const factionById = new Map(factionsRes.data?.map((f) => [f.id, f.name]))
  const forceDispositionById = new Map(forceDispositionsRes.data?.map((f) => [f.id, f.name]))
  const totalsByPlayerId = new Map(totalsRes.data?.map((t) => [t.game_player_id, t]))

  return {
    game: gameRes.data,
    ladderIds,
    ladders: (laddersRes.data ?? []).map((l) => ({ id: l.id, name: l.name, createdBy: l.created_by })),
    tournament:
      tournamentRes.data && pairingRes.data ? { ...tournamentRes.data, round: pairingRes.data.round } : null,
    profileNames: Object.fromEntries((profilesRes.data ?? []).map((p) => [p.id, p.display_name])),
    players: playersRes.data.map((player) => {
      const totals = totalsByPlayerId.get(player.id)
      const profile = player.user_id ? profileById.get(player.user_id) : undefined
      const representsProfile = player.represents_user_id ? profileById.get(player.represents_user_id) : undefined
      return {
        player,
        profile: profile ? { display_name: profile.display_name, avatar_url: profile.avatar_url } : null,
        representsDisplayName: representsProfile?.display_name ?? null,
        factionName: player.faction_id ? (factionById.get(player.faction_id) ?? null) : null,
        forceDispositionName: player.force_disposition_id
          ? (forceDispositionById.get(player.force_disposition_id) ?? null)
          : null,
        primaryTotal: totals?.primary_total ?? 0,
        secondaryTotal: totals?.secondary_total ?? 0,
        paintedBonusVp: totals?.painted_bonus_vp ?? 0,
        totalVp: totals?.total_vp ?? 0,
      }
    }),
    roundScores: roundRes.data,
    commandPoints: commandPointsRes.data,
    secondaryScores: secondaryRes.data,
    secondaryDraws: secondaryDrawsRes.data,
    primaryTicks: primaryTicksRes.data,
    secondaryTicks: secondaryTicksRes.data,
    pendingContests: contestsRes.data,
    invalidations: invalidationsRes.data,
  }
}

/** A seat's running CP total: every round's cp_gained, minus every round's cp_spent, added up --
 * never stored, computed here the same "replay the rows live" way game_totals used to be
 * miscomputed server-side (see 20260321000000_fix_game_totals_fanout.sql) and everywhere else in
 * this app trusts a live sum over a cached one. */
export function remainingCp(commandPoints: GameDetail['commandPoints'], gamePlayerId: string): number {
  return commandPoints
    .filter((cp) => cp.game_player_id === gamePlayerId)
    .reduce((sum, cp) => sum + cp.cp_gained - cp.cp_spent, 0)
}

/** Optimistic-patch helpers -- keep the score UI responsive (and correct while offline/paused) without waiting on a round-trip. */

function patchPlayerField(detail: GameDetail, gamePlayerId: string, patch: Partial<GamePlayerRow>): GameDetail {
  return {
    ...detail,
    players: detail.players.map((p) => (p.player.id === gamePlayerId ? { ...p, player: { ...p.player, ...patch } } : p)),
  }
}

/** A mutation's post-write refetch -- skipped while an edit-mode draft is open, since the write
 * hasn't actually happened yet and a refetch would wipe the optimistic edit (see gameDraft.ts). */
function settleGame(queryClient: ReturnType<typeof useQueryClient>, gameId: string) {
  if (!isDrafting(gameId)) queryClient.invalidateQueries({ queryKey: gameKeys.detail(gameId) })
}

function patchGame(detail: GameDetail, patch: Partial<GameRow>): GameDetail {
  return { ...detail, game: { ...detail.game, ...patch } }
}

function patchRoundScore(
  detail: GameDetail,
  input: { gamePlayerId: string; battleRound: number; primaryVp: number; userId: string },
): GameDetail {
  const existing = detail.roundScores.find(
    (r) => r.game_player_id === input.gamePlayerId && r.battle_round === input.battleRound,
  )
  const delta = input.primaryVp - (existing?.primary_vp ?? 0)
  const now = new Date().toISOString()
  const roundScores = existing
    ? detail.roundScores.map((r) =>
        r === existing ? { ...r, primary_vp: input.primaryVp, updated_by: input.userId, updated_at: now } : r,
      )
    : [
        ...detail.roundScores,
        {
          id: `optimistic-${input.gamePlayerId}-${input.battleRound}`,
          game_id: detail.game.id,
          game_player_id: input.gamePlayerId,
          battle_round: input.battleRound,
          primary_vp: input.primaryVp,
          updated_by: input.userId,
          updated_at: now,
        },
      ]
  return {
    ...detail,
    roundScores,
    players: detail.players.map((p) =>
      p.player.id === input.gamePlayerId
        ? { ...p, primaryTotal: p.primaryTotal + delta, totalVp: p.totalVp + delta }
        : p,
    ),
  }
}

function patchCommandPoints(
  detail: GameDetail,
  input: { gamePlayerId: string; battleRound: number; cpGained: number; cpSpent: number; userId: string },
): GameDetail {
  const existing = detail.commandPoints.find(
    (cp) => cp.game_player_id === input.gamePlayerId && cp.battle_round === input.battleRound,
  )
  const now = new Date().toISOString()
  const commandPoints = existing
    ? detail.commandPoints.map((cp) =>
        cp === existing
          ? { ...cp, cp_gained: input.cpGained, cp_spent: input.cpSpent, updated_by: input.userId, updated_at: now }
          : cp,
      )
    : [
        ...detail.commandPoints,
        {
          id: `optimistic-${input.gamePlayerId}-${input.battleRound}`,
          game_id: detail.game.id,
          game_player_id: input.gamePlayerId,
          battle_round: input.battleRound,
          cp_gained: input.cpGained,
          cp_spent: input.cpSpent,
          updated_by: input.userId,
          updated_at: now,
        },
      ]
  return { ...detail, commandPoints }
}

function patchSecondaryUpsert(
  detail: GameDetail,
  input: { gamePlayerId: string; battleRound: number; secondaryObjectiveId: string; vpScored: number; userId: string },
): GameDetail {
  const existing = detail.secondaryScores.find(
    (s) =>
      s.game_player_id === input.gamePlayerId &&
      s.battle_round === input.battleRound &&
      s.secondary_objective_id === input.secondaryObjectiveId,
  )
  const delta = input.vpScored - (existing?.vp_scored ?? 0)
  const now = new Date().toISOString()
  const secondaryScores = existing
    ? detail.secondaryScores.map((s) =>
        s === existing ? { ...s, vp_scored: input.vpScored, updated_by: input.userId, updated_at: now } : s,
      )
    : [
        ...detail.secondaryScores,
        {
          id: `optimistic-${input.gamePlayerId}-${input.battleRound}-${input.secondaryObjectiveId}`,
          game_id: detail.game.id,
          game_player_id: input.gamePlayerId,
          battle_round: input.battleRound,
          secondary_objective_id: input.secondaryObjectiveId,
          vp_scored: input.vpScored,
          updated_by: input.userId,
          updated_at: now,
        },
      ]
  return {
    ...detail,
    secondaryScores,
    players: detail.players.map((p) =>
      p.player.id === input.gamePlayerId
        ? { ...p, secondaryTotal: p.secondaryTotal + delta, totalVp: p.totalVp + delta }
        : p,
    ),
  }
}

function patchSecondaryRemove(
  detail: GameDetail,
  input: { gamePlayerId: string; battleRound: number; secondaryObjectiveId: string },
): GameDetail {
  const existing = detail.secondaryScores.find(
    (s) =>
      s.game_player_id === input.gamePlayerId &&
      s.battle_round === input.battleRound &&
      s.secondary_objective_id === input.secondaryObjectiveId,
  )
  if (!existing) return detail
  return {
    ...detail,
    secondaryScores: detail.secondaryScores.filter((s) => s !== existing),
    players: detail.players.map((p) =>
      p.player.id === input.gamePlayerId
        ? { ...p, secondaryTotal: p.secondaryTotal - existing.vp_scored, totalVp: p.totalVp - existing.vp_scored }
        : p,
    ),
  }
}

function patchSecondaryDraw(
  detail: GameDetail,
  input: { gamePlayerId: string; battleRound: number; secondaryObjectiveId: string; userId: string },
): GameDetail {
  if (
    detail.secondaryDraws.some(
      (d) => d.game_player_id === input.gamePlayerId && d.secondary_objective_id === input.secondaryObjectiveId,
    )
  ) {
    return detail
  }
  return {
    ...detail,
    secondaryDraws: [
      ...detail.secondaryDraws,
      {
        id: `optimistic-${input.gamePlayerId}-${input.secondaryObjectiveId}`,
        game_id: detail.game.id,
        game_player_id: input.gamePlayerId,
        secondary_objective_id: input.secondaryObjectiveId,
        battle_round: input.battleRound,
        drawn_by: input.userId,
        drawn_at: new Date().toISOString(),
        discarded_round: null,
        discard_reason: null,
        discarded_by: null,
        discarded_at: null,
      },
    ],
  }
}

function patchSecondaryUndraw(
  detail: GameDetail,
  input: { gamePlayerId: string; secondaryObjectiveId: string },
): GameDetail {
  return {
    ...detail,
    secondaryDraws: detail.secondaryDraws.filter(
      (d) => !(d.game_player_id === input.gamePlayerId && d.secondary_objective_id === input.secondaryObjectiveId),
    ),
  }
}

/** A joined player's own account name, else the ladder member the bookkeeper attributed this
 * unclaimed seat to, else whatever army name was entered for it, else the seat number. */
export function playerLabel(entry: GameDetail['players'][number] | undefined, fallback: string): string {
  return entry?.profile?.display_name ?? entry?.representsDisplayName ?? entry?.player.army_name ?? fallback
}

/** The stable account behind a seat, if any -- for `PlayerNameLink` -- same priority as
 * `playerLabel`'s identity sources (own account, then whoever an unclaimed seat was attributed
 * to), but null when both are missing since there's nobody to link to yet (an army name alone
 * isn't a linkable identity). */
export function playerUserId(entry: GameDetail['players'][number] | undefined): string | null {
  return entry?.player.user_id ?? entry?.player.represents_user_id ?? null
}

export function useGame(gameId: string | undefined) {
  // While an edit-mode draft is open the cache holds unsaved edits -- a refetch would silently
  // throw them away, so every automatic one is off until Save/Cancel (see gameDraft.ts).
  const { drafting } = useGameDraft(gameId)
  return useQuery({
    queryKey: gameKeys.detail(gameId ?? ''),
    queryFn: () => fetchGameDetail(gameId as string),
    enabled: Boolean(gameId),
    staleTime: drafting ? Infinity : 0,
    refetchOnWindowFocus: !drafting,
    refetchOnReconnect: !drafting,
  })
}

export function useCreateGame() {
  return useMutation({
    mutationFn: async (input: {
      pointsLimit: number
      forceDispositionId?: string
      factionId?: string
      armyName?: string
      ladderIds?: string[]
    }) => {
      const { data, error } = await supabase.rpc('create_game', {
        p_points_limit: input.pointsLimit,
        p_force_disposition_id: input.forceDispositionId ?? null,
        p_faction_id: input.factionId ?? null,
        p_army_name: input.armyName ?? null,
        p_ladder_ids: input.ladderIds ?? [],
      })
      if (error) throw error
      return data
    },
  })
}

/**
 * Register a game that already happened, entirely after the fact (feature request) -- no live
 * Scoreboard play, just both players' setup and a final score per side. One RPC call takes the
 * game straight to `status: 'complete'`; the final score lands as round_scores rows chunked to
 * respect the existing 15VP/row cap under the hood (see log_completed_game() in
 * 20260403000000_log_completed_game.sql for why there's no cleaner primitive), and the game is
 * flagged `is_retroactive` so SummaryPage knows to skip its "round by round" table rather than
 * render that chunking misleadingly. The result counts as-is; if it's a ladder game, either player
 * can contest it later like any other (see useContestGame).
 */
export function useLogCompletedGame() {
  return useMutation({
    mutationFn: async (input: {
      pointsLimit: number
      playedAt: string
      myVp: number
      opponentVp: number
      myFactionId?: string | null
      myForceDispositionId?: string | null
      myArmyName?: string | null
      opponentRepresentsUserId?: string | null
      opponentFactionId?: string | null
      opponentForceDispositionId?: string | null
      opponentArmyName?: string | null
      ladderIds?: string[]
    }) => {
      const { data, error } = await supabase.rpc('log_completed_game', {
        p_points_limit: input.pointsLimit,
        p_played_at: input.playedAt,
        p_my_vp: input.myVp,
        p_opponent_vp: input.opponentVp,
        p_my_faction_id: input.myFactionId ?? null,
        p_my_force_disposition_id: input.myForceDispositionId ?? null,
        p_my_army_name: input.myArmyName ?? null,
        p_opponent_represents_user_id: input.opponentRepresentsUserId ?? null,
        p_opponent_faction_id: input.opponentFactionId ?? null,
        p_opponent_force_disposition_id: input.opponentForceDispositionId ?? null,
        p_opponent_army_name: input.opponentArmyName ?? null,
        p_ladder_ids: input.ladderIds ?? [],
      })
      if (error) throw error
      return data
    },
  })
}

export function useJoinGame() {
  return useMutation({
    mutationFn: async (input: {
      code: string
      forceDispositionId?: string
      factionId?: string
      armyName?: string
    }) => {
      const { data, error } = await supabase.rpc('join_game_by_code', {
        p_code: input.code,
        p_force_disposition_id: input.forceDispositionId ?? null,
        p_faction_id: input.factionId ?? null,
        p_army_name: input.armyName ?? null,
      })
      if (error) throw error
      if (!data) throw new Error("That code doesn't match an open game. Double-check it with your opponent.")
      return data
    },
  })
}

/** Looks a game up by its join code *without* taking a seat in it -- for watching a game as a
 * spectator. Every game is already readable by any signed-in user (20260320000000_spectating.sql),
 * so this is a plain select rather than an RPC; unlike join_game_by_code it works for a game in
 * any status, since a game that's already full or under way is exactly the one worth watching. */
export function useFindGameByCode() {
  return useMutation({
    mutationFn: async (code: string) => {
      const { data, error } = await supabase.from('games').select('id').eq('join_code', code.toUpperCase()).maybeSingle()
      if (error) throw error
      if (!data) throw new Error("That code doesn't match any game. Double-check it with the players.")
      return data.id
    },
  })
}

/**
 * `missions` is this game's whole mission pack (see useMissionsForPack) -- only used to predict
 * each seat's mission optimistically (see onMutate below) the instant both Force Dispositions are
 * known, purely client-side. The actual write still always goes through resolve_game_mission
 * server-side, same as before; onSettled's invalidate reconciles with whatever it actually
 * computed, so a wrong or stale local guess (there shouldn't be one -- the same lookup the RPC
 * does) can never stick.
 */
export function useUpdatePlayerSetup(gameId: string, missions: MissionPairingRow[] = []) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      gamePlayerId: string
      factionId?: string | null
      armyName?: string | null
      armyListUrl?: string | null
      forceDispositionId?: string | null
      representsUserId?: string | null
      secondaryMode?: Database['public']['Tables']['game_players']['Row']['secondary_mode']
    }) =>
      writeOrQueue(gameId, async () => {
        const patch: Database['public']['Tables']['game_players']['Update'] = {}
        if ('factionId' in input) patch.faction_id = input.factionId
        if ('armyName' in input) patch.army_name = input.armyName
        if ('armyListUrl' in input) patch.army_list_url = input.armyListUrl
        if ('forceDispositionId' in input) patch.force_disposition_id = input.forceDispositionId
        if ('representsUserId' in input) patch.represents_user_id = input.representsUserId
        if ('secondaryMode' in input) patch.secondary_mode = input.secondaryMode

        const { error } = await supabase.from('game_players').update(patch).eq('id', input.gamePlayerId)
        if (error) throw error

        // Both players' Force Dispositions might now be set, or a player
        // corrected a wrong pick -- resolve_game_mission always recomputes
        // both seats' missions from the current picks, so this is always
        // safe to call, whether it's the first resolution or a correction.
        if ('forceDispositionId' in input) {
          await supabase.rpc('resolve_game_mission', { p_game_id: gameId })
        }
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (!previous) return { previous }

      const patch: Partial<GamePlayerRow> = {}
      if ('factionId' in input) patch.faction_id = input.factionId
      if ('armyName' in input) patch.army_name = input.armyName
      if ('armyListUrl' in input) patch.army_list_url = input.armyListUrl
      if ('forceDispositionId' in input) patch.force_disposition_id = input.forceDispositionId
      if ('representsUserId' in input) patch.represents_user_id = input.representsUserId
      if ('secondaryMode' in input) patch.secondary_mode = input.secondaryMode
      let next = patchPlayerField(previous, input.gamePlayerId, patch)

      // Predict resolve_game_mission's result so anything depending on a resolved mission (the
      // terrain layout picker, the primary scoring checklist) doesn't sit waiting on the RPC
      // round trip -- same "patch now, reconcile on settle" as every other mutation here. Also
      // seeds useMission's own cache entry for each predicted id directly from the already-
      // in-memory pack (rather than just setting the id and letting useMission go fetch it by
      // id), since the row is right there -- so the mission's name/layout images appear the same
      // render as the id does, not one more round trip later.
      if ('forceDispositionId' in input && missions.length > 0) {
        const [p1, p2] = next.players
        if (p1 && p2) {
          const p1MissionId = resolveMissionId(missions, p1.player.force_disposition_id, p2.player.force_disposition_id)
          const p2MissionId = resolveMissionId(missions, p2.player.force_disposition_id, p1.player.force_disposition_id)
          next = patchPlayerField(next, p1.player.id, { mission_id: p1MissionId })
          next = patchPlayerField(next, p2.player.id, { mission_id: p2MissionId })
          for (const missionId of [p1MissionId, p2MissionId]) {
            const mission = missionId ? missions.find((m) => m.id === missionId) : undefined
            if (mission) queryClient.setQueryData(referenceKeys.mission(mission.id), mission)
          }
        }
      }

      queryClient.setQueryData(gameKeys.detail(gameId), next)
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save your setup. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/**
 * Role and turn order are each a single decision between the two seats, not an independent
 * choice per player (only one Attacker, only one who went first) -- like an actual roll-off at
 * the table, whoever calls it sets both seats at once. Both mutations take the id of the seat
 * that "wins" (becomes attacker / goes first) -- or null to clear both seats back to undecided --
 * and go through the set_role/set_turn_order RPCs (security definer) so either participant can
 * set the *other* seat too, even a real second player's already-claimed one; see
 * 20260324000000_shared_role_and_turn_order.sql for why a direct table update can't do that.
 */
function patchRole(detail: GameDetail, attackerGamePlayerId: string | null): GameDetail {
  return {
    ...detail,
    players: detail.players.map((p) => ({
      ...p,
      player: { ...p.player, role: attackerGamePlayerId === null ? null : p.player.id === attackerGamePlayerId ? 'attacker' : 'defender' },
    })),
  }
}

function patchTurnOrder(detail: GameDetail, firstGamePlayerId: string | null): GameDetail {
  return {
    ...detail,
    players: detail.players.map((p) => ({
      ...p,
      player: { ...p.player, turn_order: firstGamePlayerId === null ? null : p.player.id === firstGamePlayerId ? 'first' : 'second' },
    })),
  }
}

export function useSetRole(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (attackerGamePlayerId: string | null) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.rpc('set_role', { p_game_id: gameId, p_attacker_game_player_id: attackerGamePlayerId })
        if (error) throw error
      }),
    onMutate: async (attackerGamePlayerId) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchRole(previous, attackerGamePlayerId))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't update the role. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useSetTurnOrder(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (firstGamePlayerId: string | null) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.rpc('set_turn_order', { p_game_id: gameId, p_first_game_player_id: firstGamePlayerId })
        if (error) throw error
      }),
    onMutate: async (firstGamePlayerId) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchTurnOrder(previous, firstGamePlayerId))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't update turn order. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useStartGame(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('start_game', { p_game_id: gameId })
      if (error) throw error
    },
    onError: (error) =>
      showToast(error instanceof Error && error.message ? error.message : "Couldn't start the game. Try again."),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gameKeys.detail(gameId) }),
  })
}

export function useSetCurrentRound(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (round: number) => {
      const { error } = await supabase.from('games').update({ current_round: round }).eq('id', gameId)
      if (error) throw error
    },
    onMutate: async (round) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchGame(previous, { current_round: round }))
      return { previous }
    },
    onError: (_error, _round, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't advance the round. Try again.")
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: gameKeys.detail(gameId) }),
  })
}

export function useSetLayoutVariant(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (layoutVariant: Database['public']['Tables']['games']['Row']['layout_variant']) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('games').update({ layout_variant: layoutVariant }).eq('id', gameId)
        if (error) throw error
      }),
    onMutate: async (layoutVariant) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchGame(previous, { layout_variant: layoutVariant }))
      return { previous }
    },
    onError: (_error, _layoutVariant, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't set the layout. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/** Which ladders this game's tagged to (issue #75) -- a shared, game-level decision same as
 * layout, so it lives in GameConfigPicker alongside it, and stays editable for the life of the
 * game like everything else here. A game can be tagged to any combination of ladders at once,
 * not just one -- set_game_ladders replaces the full tag set atomically, gated by the same
 * server-side membership check create_game already does at creation time. */
export function useSetGameLadders(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { ladderIds: string[] }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.rpc('set_game_ladders', { p_game_id: gameId, p_ladder_ids: input.ladderIds })
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) {
        queryClient.setQueryData(gameKeys.detail(gameId), {
          ...previous,
          ladderIds: input.ladderIds,
        })
      }
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't change the ladders. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/**
 * The painted-army bonus (+10VP each, if a player's army is painted) is entered on the End of
 * Game screen -- either player may set either seat's, same "bookkeeper enters both sides"
 * reasoning as round/secondary scores, not the "own seat only" rule setup fields use.
 */
export function useSetPaintedBonus(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { gamePlayerId: string; paintedBonus: boolean }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase
          .from('game_players')
          .update({ painted_bonus: input.paintedBonus })
          .eq('id', input.gamePlayerId)
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) {
        const delta = (input.paintedBonus ? 10 : 0) - (previous.players.find((p) => p.player.id === input.gamePlayerId)?.paintedBonusVp ?? 0)
        const withPlayerField = patchPlayerField(previous, input.gamePlayerId, { painted_bonus: input.paintedBonus })
        queryClient.setQueryData(gameKeys.detail(gameId), {
          ...withPlayerField,
          players: withPlayerField.players.map((p) =>
            p.player.id === input.gamePlayerId
              ? { ...p, paintedBonusVp: p.paintedBonusVp + delta, totalVp: p.totalVp + delta }
              : p,
          ),
        })
      }
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save the painted bonus. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/**
 * Contest a ladder game's recorded result (see 20260928000000_game_contests.sql) -- results count
 * as-is by default, this is the "something's wrong here" escape hatch. Any seat holder (claimed,
 * or the ladder member an unclaimed seat was attributed to) may raise it at any point; it opens
 * one contest per ladder the game is on, each resolved by that ladder's own admin.
 */
export function useContestGame(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (reason: string) => {
      const { error } = await supabase.rpc('contest_game', { p_game_id: gameId, p_reason: reason })
      if (error) throw error
    },
    onError: () => showToast("Couldn't contest this game. Try again."),
    onSettled: () => invalidateContestQueries(queryClient, gameId),
  })
}

/** The contester takes it back -- withdraws every open contest they raised on this game. */
export function useWithdrawGameContest(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('withdraw_game_contest', { p_game_id: gameId })
      if (error) throw error
    },
    onError: () => showToast("Couldn't withdraw the contest. Try again."),
    onSettled: () => invalidateContestQueries(queryClient, gameId),
  })
}

/** A contest or invalidation touches the game itself, history rows, and the ladder's standings,
 * game log and contest list -- refresh all of them. */
export function invalidateContestQueries(queryClient: ReturnType<typeof useQueryClient>, gameId?: string) {
  if (gameId) settleGame(queryClient, gameId)
  queryClient.invalidateQueries({ queryKey: ['history'] })
  queryClient.invalidateQueries({ queryKey: ['ladder-standings'] })
  queryClient.invalidateQueries({ queryKey: ['ladder-games'] })
  queryClient.invalidateQueries({ queryKey: ['ladder-contests'] })
}

export function useUpsertRoundScore(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { gamePlayerId: string; battleRound: number; primaryVp: number; userId: string }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('round_scores').upsert(
          {
            game_id: gameId,
            game_player_id: input.gamePlayerId,
            battle_round: input.battleRound,
            primary_vp: input.primaryVp,
            updated_by: input.userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'game_player_id,battle_round' },
        )
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchRoundScore(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save that score. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useUpsertCommandPoints(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      gamePlayerId: string
      battleRound: number
      cpGained: number
      cpSpent: number
      userId: string
    }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('command_points').upsert(
          {
            game_id: gameId,
            game_player_id: input.gamePlayerId,
            battle_round: input.battleRound,
            cp_gained: input.cpGained,
            cp_spent: input.cpSpent,
            updated_by: input.userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'game_player_id,battle_round' },
        )
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchCommandPoints(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save Command Points. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useUpsertSecondaryScore(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      gamePlayerId: string
      battleRound: number
      secondaryObjectiveId: string
      vpScored: number
      userId: string
    }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('secondary_scores').upsert(
          {
            game_id: gameId,
            game_player_id: input.gamePlayerId,
            battle_round: input.battleRound,
            secondary_objective_id: input.secondaryObjectiveId,
            vp_scored: input.vpScored,
            updated_by: input.userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'game_player_id,battle_round,secondary_objective_id' },
        )
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchSecondaryUpsert(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save that secondary. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useRemoveSecondaryScore(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { gamePlayerId: string; battleRound: number; secondaryObjectiveId: string }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase
          .from('secondary_scores')
          .delete()
          .eq('game_player_id', input.gamePlayerId)
          .eq('battle_round', input.battleRound)
          .eq('secondary_objective_id', input.secondaryObjectiveId)
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchSecondaryRemove(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't remove that secondary. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useDrawSecondary(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      gamePlayerId: string
      battleRound: number
      secondaryObjectiveId: string
      userId: string
    }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('secondary_draws').insert({
          game_id: gameId,
          game_player_id: input.gamePlayerId,
          secondary_objective_id: input.secondaryObjectiveId,
          battle_round: input.battleRound,
          drawn_by: input.userId,
        })
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchSecondaryDraw(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't draw that secondary. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useUndrawSecondary(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { gamePlayerId: string; secondaryObjectiveId: string }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase
          .from('secondary_draws')
          .delete()
          .eq('game_player_id', input.gamePlayerId)
          .eq('secondary_objective_id', input.secondaryObjectiveId)
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchSecondaryUndraw(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't undo that draw. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

function patchSecondaryDiscard(
  detail: GameDetail,
  input: SecondaryDiscardInput,
): GameDetail {
  return {
    ...detail,
    secondaryDraws: detail.secondaryDraws.map((d) =>
      d.game_player_id === input.gamePlayerId && d.secondary_objective_id === input.secondaryObjectiveId
        ? { ...d, ...discardFields(input) }
        : d,
    ),
  }
}

type SecondaryDiscardInput = {
  gamePlayerId: string
  secondaryObjectiveId: string
  /** null puts a discarded card back into play (undo). */
  discard: { battleRound: number; reason: SecondaryDiscardReason; userId: string } | null
}

function discardFields(input: SecondaryDiscardInput) {
  return input.discard
    ? {
        discarded_round: input.discard.battleRound,
        discard_reason: input.discard.reason,
        discarded_by: input.discard.userId,
        discarded_at: new Date().toISOString(),
      }
    : { discarded_round: null, discard_reason: null, discarded_by: null, discarded_at: null }
}

/** Discards a drawn-but-unscored Tactical secondary (not achievable, for CP, or via New Orders) -- or,
 * with `discard: null`, undoes that. The draw row itself stays, so the card never goes back into
 * the deck; it just stops being scorable. */
export function useDiscardSecondary(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: SecondaryDiscardInput) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase
          .from('secondary_draws')
          .update(discardFields(input))
          .eq('game_player_id', input.gamePlayerId)
          .eq('secondary_objective_id', input.secondaryObjectiveId)
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchSecondaryDiscard(previous, input))
      return { previous }
    },
    onError: (_error, input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast(
        input.discard
          ? "Couldn't discard that secondary. Check your connection and try again."
          : "Couldn't restore that secondary. Check your connection and try again.",
      )
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

function patchPrimaryTick(
  detail: GameDetail,
  input: { gamePlayerId: string; battleRound: number; missionObjectiveLineId: string; count: number; userId: string },
): GameDetail {
  const existing = detail.primaryTicks.find(
    (t) =>
      t.game_player_id === input.gamePlayerId &&
      t.battle_round === input.battleRound &&
      t.mission_objective_line_id === input.missionObjectiveLineId,
  )
  const now = new Date().toISOString()
  const primaryTicks = existing
    ? detail.primaryTicks.map((t) => (t === existing ? { ...t, count: input.count, updated_by: input.userId, updated_at: now } : t))
    : [
        ...detail.primaryTicks,
        {
          id: `optimistic-${input.gamePlayerId}-${input.battleRound}-${input.missionObjectiveLineId}`,
          game_id: detail.game.id,
          game_player_id: input.gamePlayerId,
          battle_round: input.battleRound,
          mission_objective_line_id: input.missionObjectiveLineId,
          count: input.count,
          updated_by: input.userId,
          updated_at: now,
        },
      ]
  return { ...detail, primaryTicks }
}

function patchSecondaryTick(
  detail: GameDetail,
  input: {
    gamePlayerId: string
    battleRound: number
    secondaryObjectiveLineId: string
    count: number
    userId: string
  },
): GameDetail {
  const existing = detail.secondaryTicks.find(
    (t) =>
      t.game_player_id === input.gamePlayerId &&
      t.battle_round === input.battleRound &&
      t.secondary_objective_line_id === input.secondaryObjectiveLineId,
  )
  const now = new Date().toISOString()
  const secondaryTicks = existing
    ? detail.secondaryTicks.map((t) =>
        t === existing ? { ...t, count: input.count, updated_by: input.userId, updated_at: now } : t,
      )
    : [
        ...detail.secondaryTicks,
        {
          id: `optimistic-${input.gamePlayerId}-${input.battleRound}-${input.secondaryObjectiveLineId}`,
          game_id: detail.game.id,
          game_player_id: input.gamePlayerId,
          battle_round: input.battleRound,
          secondary_objective_line_id: input.secondaryObjectiveLineId,
          count: input.count,
          updated_by: input.userId,
          updated_at: now,
        },
      ]
  return { ...detail, secondaryTicks }
}

/**
 * Ticks a mission objective line on/off (or sets a "for each" count).
 * Purely a record of *how* the round's primary VP was reached -- the
 * caller is responsible for also calling useUpsertRoundScore with the
 * recomputed total, since round_scores.primary_vp stays the source of
 * truth (and stays directly editable, independent of any tick).
 */
export function useUpsertPrimaryObjectiveTick(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      gamePlayerId: string
      battleRound: number
      missionObjectiveLineId: string
      count: number
      userId: string
    }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('primary_objective_ticks').upsert(
          {
            game_id: gameId,
            game_player_id: input.gamePlayerId,
            battle_round: input.battleRound,
            mission_objective_line_id: input.missionObjectiveLineId,
            count: input.count,
            updated_by: input.userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'game_player_id,battle_round,mission_objective_line_id' },
        )
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchPrimaryTick(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save that. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/** Same as useUpsertPrimaryObjectiveTick, for a secondary's scoring lines. */
export function useUpsertSecondaryObjectiveTick(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      gamePlayerId: string
      battleRound: number
      secondaryObjectiveLineId: string
      count: number
      userId: string
    }) =>
      writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('secondary_objective_ticks').upsert(
          {
            game_id: gameId,
            game_player_id: input.gamePlayerId,
            battle_round: input.battleRound,
            secondary_objective_line_id: input.secondaryObjectiveLineId,
            count: input.count,
            updated_by: input.userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'game_player_id,battle_round,secondary_objective_line_id' },
        )
        if (error) throw error
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) queryClient.setQueryData(gameKeys.detail(gameId), patchSecondaryTick(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save that. Check your connection and try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/**
 * Declaring (or changing) the result. A game that already ended keeps its original ended_at, so
 * correcting the result later doesn't move the game to the top of everyone's history. Patched
 * into the cache optimistically too, which is what lets "Change result" sit in an edit-mode draft
 * (see gameDraft.ts) alongside every other correction until Save.
 */
export function useFinishGame(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (outcome: 'seat_1' | 'seat_2' | 'draw') => {
      const endedAt =
        queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))?.game.ended_at ?? new Date().toISOString()
      return writeOrQueue(gameId, async () => {
        const { error } = await supabase
          .from('games')
          .update({ status: 'complete', ended_at: endedAt, outcome })
          .eq('id', gameId)
        if (error) throw error
      })
    },
    onMutate: async (outcome) => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) {
        queryClient.setQueryData(
          gameKeys.detail(gameId),
          patchGame(previous, { status: 'complete', outcome, ended_at: previous.game.ended_at ?? new Date().toISOString() }),
        )
      }
      return { previous }
    },
    onError: (_error, _outcome, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't save the result. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

export function useAbandonGame(gameId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => {
      const endedAt =
        queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))?.game.ended_at ?? new Date().toISOString()
      return writeOrQueue(gameId, async () => {
        const { error } = await supabase.from('games').update({ status: 'abandoned', ended_at: endedAt }).eq('id', gameId)
        if (error) throw error
      })
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: gameKeys.detail(gameId) })
      const previous = queryClient.getQueryData<GameDetail>(gameKeys.detail(gameId))
      if (previous) {
        queryClient.setQueryData(
          gameKeys.detail(gameId),
          patchGame(previous, { status: 'abandoned', ended_at: previous.game.ended_at ?? new Date().toISOString() }),
        )
      }
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(gameKeys.detail(gameId), context.previous)
      showToast("Couldn't end the game. Try again.")
    },
    onSettled: () => settleGame(queryClient, gameId),
  })
}

/**
 * Cancels a game outright -- unlike abandoning, this removes it from
 * every list (Home, History) entirely rather than keeping a record.
 * game_players/round_scores/secondary_scores cascade-delete with it.
 * Takes the game id per-call rather than a bound gameId so it works from
 * list rows (Home/History) as well as from inside a single game.
 */
export function useDeleteGame() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (gameId: string) => {
      const { error } = await supabase.from('games').delete().eq('id', gameId)
      if (error) throw error
      return gameId
    },
    onError: () => showToast("Couldn't cancel the game. Try again."),
    onSuccess: (gameId) => {
      queryClient.removeQueries({ queryKey: gameKeys.detail(gameId) })
      queryClient.invalidateQueries({ queryKey: ['games'] })
      queryClient.invalidateQueries({ queryKey: ['history'] })
    },
  })
}

/** Active (lobby/active) games the current user is part of, most recent first, each with its two
 * seats in seat order (`players`): a name -- same priority as `playerLabel` (own account, then the
 * ladder member an unclaimed seat is attributed to, then army name), "Unknown" for a seat with none
 * of those yet -- plus the seat's faction and force disposition names, if picked yet -- and the
 * picked terrain layout's image (`layoutImagePath`), resolved the same way as SummaryPage's: from
 * either seat's resolved mission, since both carry the same pairing's layout images. */
export function useMyActiveGames(userId: string | undefined) {
  return useQuery({
    queryKey: ['games', 'active', userId],
    queryFn: async () => {
      const { data: playerRows, error: playerError } = await supabase
        .from('game_players')
        .select('game_id')
        .eq('user_id', userId as string)
      if (playerError) throw playerError

      const gameIds = playerRows.map((p) => p.game_id)
      if (gameIds.length === 0) return []

      const { data, error } = await supabase
        .from('games')
        .select('*')
        .in('id', gameIds)
        .in('status', ['lobby', 'active'])
        .order('created_at', { ascending: false })
      if (error) throw error
      if (data.length === 0) return []

      const { data: seats, error: seatsError } = await supabase
        .from('game_players')
        .select('*')
        .in('game_id', data.map((g) => g.id))
      if (seatsError) throw seatsError

      const profileIds = [
        ...new Set(seats.flatMap((p) => [p.user_id, p.represents_user_id]).filter((id): id is string => Boolean(id))),
      ]
      const factionIds = [...new Set(seats.map((p) => p.faction_id).filter((id): id is string => Boolean(id)))]
      const forceDispositionIds = [
        ...new Set(seats.map((p) => p.force_disposition_id).filter((id): id is string => Boolean(id))),
      ]
      // Only games that have a layout picked need a mission looked up for its image.
      const layoutGameIds = new Set(data.filter((g) => g.layout_variant).map((g) => g.id))
      const missionIds = [
        ...new Set(
          seats
            .filter((p) => layoutGameIds.has(p.game_id))
            .map((p) => p.mission_id)
            .filter((id): id is string => Boolean(id)),
        ),
      ]
      const [profilesRes, factionsRes, forceDispositionsRes, missionsRes] = await Promise.all([
        profileIds.length
          ? supabase.from('profiles').select('id, display_name').in('id', profileIds)
          : Promise.resolve({ data: [], error: null }),
        factionIds.length
          ? supabase.from('factions').select('id, name').in('id', factionIds)
          : Promise.resolve({ data: [], error: null }),
        forceDispositionIds.length
          ? supabase.from('force_dispositions').select('id, name').in('id', forceDispositionIds)
          : Promise.resolve({ data: [], error: null }),
        missionIds.length
          ? supabase
              .from('missions')
              .select('id, layout_a_image_path, layout_b_image_path, layout_c_image_path')
              .in('id', missionIds)
          : Promise.resolve({ data: [], error: null }),
      ])
      if (profilesRes.error) throw profilesRes.error
      if (missionsRes.error) throw missionsRes.error
      if (factionsRes.error) throw factionsRes.error
      if (forceDispositionsRes.error) throw forceDispositionsRes.error
      const nameById = new Map((profilesRes.data ?? []).map((p) => [p.id, p.display_name]))
      const factionById = new Map((factionsRes.data ?? []).map((f) => [f.id, f.name]))
      const forceDispositionById = new Map((forceDispositionsRes.data ?? []).map((f) => [f.id, f.name]))
      const missionById = new Map((missionsRes.data ?? []).map((m) => [m.id, m]))

      return data.map((game) => {
        const players = ([1, 2] as const).map((seat) => {
          const p = seats.find((s) => s.game_id === game.id && s.seat === seat)
          return {
            name:
              (p?.user_id && nameById.get(p.user_id)) ||
              (p?.represents_user_id && nameById.get(p.represents_user_id)) ||
              p?.army_name ||
              'Unknown',
            factionName: (p?.faction_id && factionById.get(p.faction_id)) || null,
            forceDispositionName: (p?.force_disposition_id && forceDispositionById.get(p.force_disposition_id)) || null,
          }
        })
        const layoutImageKey = game.layout_variant
          ? (`layout_${game.layout_variant.toLowerCase()}_image_path` as
              | 'layout_a_image_path'
              | 'layout_b_image_path'
              | 'layout_c_image_path')
          : null
        const layoutImagePath = layoutImageKey
          ? (seats
              .filter((p) => p.game_id === game.id && p.mission_id)
              .map((p) => missionById.get(p.mission_id as string)?.[layoutImageKey])
              .find(Boolean) ?? null)
          : null
        return { ...game, players, layoutImagePath }
      })
    },
    enabled: Boolean(userId),
  })
}
