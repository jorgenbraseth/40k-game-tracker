/**
 * Tournament standings and round pairings, following the official Warhammer Event Companion
 * (11th edition):
 *
 * - **Pairing:** round 1 is random. After that, players are matched by record, then by win path
 *   (*when* their wins and losses came, not how many), then randomly among players still level.
 *   Victory Points are deliberately not used for pairing.
 * - **Ranking:** record, then opponents' win record, then total Victory Points.
 *
 * The Event Companion doesn't cover rematches, odd player counts or byes, so those use the usual
 * Swiss conventions: no rematches unless there's no other way, and the bye goes to the
 * lowest-ranked player who hasn't had one. A bye counts as a win, is ignored when working out
 * opponents' records, and is worth the player's own average VP so it neither helps nor hurts on
 * that last tie-breaker.
 */

export interface TournamentResult {
  round: number
  player1Id: string | null
  player2Id: string | null
  isBye: boolean
  /** Null while the game hasn't got a result yet. */
  result: 'player1' | 'player2' | 'draw' | null
  player1Vp: number | null
  player2Vp: number | null
}

export interface TournamentStanding {
  playerId: string
  /** Shared by players level on every tie-breaker. */
  rank: number
  wins: number
  draws: number
  losses: number
  /** Win = 1, draw = 0.5. */
  points: number
  /** One letter per round so far, e.g. "WLW"; "-" for a round without a result. */
  winPath: string
  /** Average of the opponents' own win rates, 0-1. */
  opponentWinRate: number
  vp: number
}

export interface ProposedPairing {
  player1Id: string
  /** Null for a bye. */
  player2Id: string | null
}

type Tally = Omit<TournamentStanding, 'rank' | 'opponentWinRate'> & {
  gamesPlayed: number
  gamePoints: number
  opponentIds: string[]
}

function tally(playerIds: string[], results: TournamentResult[]): Map<string, Tally> {
  const rounds = Math.max(0, ...results.map((r) => r.round))
  const byId = new Map<string, Tally>()
  for (const playerId of playerIds) {
    const t: Tally = {
      playerId, wins: 0, draws: 0, losses: 0, points: 0, winPath: '', vp: 0,
      gamesPlayed: 0, gamePoints: 0, opponentIds: [],
    }
    const path = Array<string>(rounds).fill('-')
    let byes = 0
    for (const r of results) {
      const isPlayer1 = r.player1Id === playerId
      if (!isPlayer1 && r.player2Id !== playerId) continue
      if (r.isBye) {
        byes += 1
        t.wins += 1
        path[r.round - 1] = 'W'
        continue
      }
      if (!r.result) continue
      const opponentId = isPlayer1 ? r.player2Id : r.player1Id
      if (opponentId) t.opponentIds.push(opponentId)
      t.gamesPlayed += 1
      t.vp += (isPlayer1 ? r.player1Vp : r.player2Vp) ?? 0
      if (r.result === 'draw') {
        t.draws += 1
        t.gamePoints += 0.5
        path[r.round - 1] = 'D'
      } else if ((r.result === 'player1') === isPlayer1) {
        t.wins += 1
        t.gamePoints += 1
        path[r.round - 1] = 'W'
      } else {
        t.losses += 1
        path[r.round - 1] = 'L'
      }
    }
    if (t.gamesPlayed > 0) t.vp += Math.round((t.vp / t.gamesPlayed) * byes)
    t.points = t.wins + t.draws / 2
    t.winPath = path.join('')
    byId.set(playerId, t)
  }
  return byId
}

export function computeTournamentStandings(playerIds: string[], results: TournamentResult[]): TournamentStanding[] {
  const tallies = tally(playerIds, results)
  const rows = [...tallies.values()].map(({ gamesPlayed: _g, gamePoints: _p, opponentIds, ...row }) => {
    const rates = opponentIds
      .map((id) => tallies.get(id))
      .filter((o): o is Tally => o !== undefined && o.gamesPlayed > 0)
      .map((o) => o.gamePoints / o.gamesPlayed)
    return { ...row, opponentWinRate: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : 0 }
  })

  const compare = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
    if (a.points !== b.points) return b.points - a.points
    // Averages of fractions: treat floating-point noise as level, so it can't decide a tie.
    if (Math.abs(a.opponentWinRate - b.opponentWinRate) > 1e-9) return b.opponentWinRate - a.opponentWinRate
    return b.vp - a.vp
  }
  rows.sort(compare)

  const standings: TournamentStanding[] = []
  rows.forEach((row, i) => {
    const level = i > 0 && compare(rows[i - 1], row) === 0
    standings.push({ ...row, rank: level ? standings[i - 1].rank : i + 1 })
  })
  return standings
}

const PATH_ORDER = 'WDL-'

/** Which path is "better" doesn't matter much -- the point is that players with the same one end
 * up next to each other -- but an earlier win sorts first, so the order is at least consistent. */
function compareWinPaths(a: string, b: string): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = PATH_ORDER.indexOf(a[i] ?? '-') - PATH_ORDER.indexOf(b[i] ?? '-')
    if (diff !== 0) return diff
  }
  return 0
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

/** How many combinations to try before accepting one more rematch. Only a tiny field that has
 * already played nearly everyone ever gets close. */
const SEARCH_BUDGET = 50_000

/** Pairs neighbours in `ordered` (best first), stepping over opponents already played, with at
 * most `maxRematches` repeats. Backtracks, so an early pick can't strand the last two players. */
function pairInOrder(ordered: string[], played: Set<string>, maxRematches: number): ProposedPairing[] | null {
  let budget = SEARCH_BUDGET
  const search = (left: string[], rematches: number): ProposedPairing[] | null => {
    if (left.length === 0) return []
    const [first, ...others] = left
    for (const opponent of others) {
      if (budget-- <= 0) return null
      const isRematch = played.has(pairKey(first, opponent))
      if (isRematch && rematches === 0) continue
      const rest = search(
        others.filter((id) => id !== opponent),
        isRematch ? rematches - 1 : rematches,
      )
      if (rest) return [{ player1Id: first, player2Id: opponent }, ...rest]
    }
    return null
  }
  return search(ordered, maxRematches)
}

/** Proposes the next round for the players still in (`playerIds`), top table first, bye last. */
export function proposePairings(
  playerIds: string[],
  results: TournamentResult[],
  random: () => number = Math.random,
): ProposedPairing[] {
  const tallies = tally(playerIds, results)
  const pathOf = (id: string) => (tallies.get(id) as Tally).winPath
  const pointsOf = (id: string) => (tallies.get(id) as Tally).points
  // Shuffle first, then a stable sort: players level on record and win path stay in random order.
  const ordered = shuffled(playerIds, random).sort(
    (a, b) => pointsOf(b) - pointsOf(a) || compareWinPaths(pathOf(a), pathOf(b)),
  )

  let bye: string | null = null
  if (ordered.length % 2 === 1) {
    const hadBye = new Set(results.filter((r) => r.isBye).map((r) => r.player1Id))
    bye = ordered.findLast((id) => !hadBye.has(id)) ?? ordered[ordered.length - 1]
    ordered.splice(ordered.indexOf(bye), 1)
  }

  const played = new Set(
    results.flatMap((r) => (r.player1Id && r.player2Id ? [pairKey(r.player1Id, r.player2Id)] : [])),
  )
  let pairings: ProposedPairing[] | null = null
  for (let maxRematches = 0; pairings === null; maxRematches++) {
    pairings = pairInOrder(ordered, played, maxRematches)
  }
  return bye ? [...pairings, { player1Id: bye, player2Id: null }] : pairings
}
