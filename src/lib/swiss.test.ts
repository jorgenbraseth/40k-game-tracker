import { describe, expect, it } from 'vitest'
import { computeTournamentStandings, proposePairings, type TournamentResult } from './swiss'

const game = (round: number, p1: string, p2: string, vp1: number, vp2: number): TournamentResult => ({
  round,
  player1Id: p1,
  player2Id: p2,
  isBye: false,
  result: vp1 > vp2 ? 'player1' : vp2 > vp1 ? 'player2' : 'draw',
  player1Vp: vp1,
  player2Vp: vp2,
})
const bye = (round: number, p: string): TournamentResult => ({
  round, player1Id: p, player2Id: null, isBye: true, result: null, player1Vp: null, player2Vp: null,
})
/** Deterministic stand-in for Math.random. */
const seeded = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
const pairs = (proposed: ReturnType<typeof proposePairings>) =>
  proposed.map((p) => [p.player1Id, p.player2Id ?? 'bye'].sort().join('-'))

describe('computeTournamentStandings', () => {
  it('ranks by record, then opponents, then VP', () => {
    // a and b both go 1-1. a's opponents (c 2-0, d 0-2) and b's (d 0-2, c 2-0) are level, so VP decides.
    const rows = computeTournamentStandings(
      ['a', 'b', 'c', 'd'],
      [game(1, 'a', 'd', 60, 10), game(1, 'b', 'c', 20, 90), game(2, 'a', 'c', 40, 50), game(2, 'b', 'd', 70, 0)],
    )
    expect(rows.map((r) => r.playerId)).toEqual(['c', 'a', 'b', 'd'])
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4])
    expect(rows[1]).toMatchObject({ wins: 1, losses: 1, winPath: 'WL', vp: 100, opponentWinRate: 0.5 })
  })

  it("puts opponents' record ahead of VP", () => {
    // a and b are both 1-0. b beat someone who went on to win; a scored more against someone who didn't.
    const rows = computeTournamentStandings(
      ['a', 'b', 'c', 'd'],
      [game(1, 'a', 'c', 100, 0), game(1, 'b', 'd', 20, 10), game(2, 'd', 'c', 30, 20)],
    )
    const order = rows.map((r) => r.playerId)
    expect(order.indexOf('b')).toBeLessThan(order.indexOf('a'))
  })

  it('counts a bye as a win at average VP, without inflating opponents', () => {
    const rows = computeTournamentStandings(['a', 'b', 'c'], [game(1, 'a', 'b', 50, 40), bye(1, 'c'), bye(2, 'b')])
    const by = Object.fromEntries(rows.map((r) => [r.playerId, r]))
    expect(by.b).toMatchObject({ wins: 1, losses: 1, vp: 80, winPath: 'LW' })
    expect(by.a.opponentWinRate).toBe(0)
    expect(by.c).toMatchObject({ wins: 1, vp: 0 })
  })

  it('shares a rank between players level on everything, and ignores games without a result', () => {
    const pending = { ...game(1, 'a', 'b', 0, 0), result: null, player1Vp: null, player2Vp: null }
    const rows = computeTournamentStandings(['a', 'b'], [pending])
    expect(rows.map((r) => r.rank)).toEqual([1, 1])
    expect(rows[0]).toMatchObject({ points: 0, winPath: '-' })
  })
})

describe('proposePairings', () => {
  it('pairs round 1 at random', () => {
    const players = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const draws = new Set([1, 2, 3, 4, 5].map((s) => pairs(proposePairings(players, [], seeded(s))).sort().join()))
    expect(draws.size).toBeGreaterThan(1)
  })

  it('matches players on the same record', () => {
    const r1 = [game(1, 'a', 'b', 9, 1), game(1, 'c', 'd', 9, 1)]
    for (const s of [1, 2, 3]) {
      expect(pairs(proposePairings(['a', 'b', 'c', 'd'], r1, seeded(s)))).toEqual(['a-c', 'b-d'])
    }
  })

  it('matches players on the same win path within a record', () => {
    // After two rounds a, b are W-L and c, d are L-W: all 1-1, but the paths differ.
    const results = [
      game(1, 'a', 'c', 9, 1), game(1, 'b', 'd', 9, 1), game(1, 'e', 'g', 9, 1), game(1, 'f', 'h', 9, 1),
      game(2, 'e', 'a', 9, 1), game(2, 'f', 'b', 9, 1), game(2, 'c', 'g', 9, 1), game(2, 'd', 'h', 9, 1),
    ]
    for (const s of [1, 2, 3]) {
      expect(pairs(proposePairings(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], results, seeded(s)))).toEqual([
        'e-f', 'a-b', 'c-d', 'g-h',
      ])
    }
  })

  it('gives the bye to the lowest-ranked player who has not had one', () => {
    const results = [game(1, 'a', 'b', 9, 1), bye(1, 'c'), game(2, 'a', 'c', 9, 1), bye(2, 'b')]
    const proposed = proposePairings(['a', 'b', 'c'], results, seeded(1))
    expect(proposed.at(-1)).toEqual({ player1Id: 'a', player2Id: null })
    expect(pairs(proposed)).toEqual(['b-c', 'a-bye'])
  })

  it('never repeats a pairing while it can be avoided, and still pairs everyone when it cannot', () => {
    for (const size of [6, 7, 16, 33]) {
      const random = seeded(size)
      const players = Array.from({ length: size }, (_, i) => `p${i}`)
      const results: TournamentResult[] = []
      const seen = new Set<string>()
      for (let round = 1; round <= 4; round++) {
        const proposed = proposePairings(players, results, random)
        expect(proposed.flatMap((p) => [p.player1Id, p.player2Id]).filter(Boolean).sort()).toEqual([...players].sort())
        for (const p of proposed) {
          if (!p.player2Id) {
            results.push(bye(round, p.player1Id))
            continue
          }
          const key = [p.player1Id, p.player2Id].sort().join('-')
          // 6 players over 4 Swiss rounds can genuinely run out of fresh opponents.
          if (size > 7) expect(seen.has(key)).toBe(false)
          seen.add(key)
          results.push(game(round, p.player1Id, p.player2Id, Math.floor(random() * 100), Math.floor(random() * 100)))
        }
      }
    }
    expect(proposePairings(['a', 'b'], [game(1, 'a', 'b', 9, 1)])).toHaveLength(1)
  })
})
