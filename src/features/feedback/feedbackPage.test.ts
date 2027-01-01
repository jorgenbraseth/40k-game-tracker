import { describe, expect, it } from 'vitest'
import { feedbackPage } from './feedbackPage'

describe('feedbackPage', () => {
  it('keeps the path and view state', () => {
    expect(feedbackPage({ pathname: '/game/abc', search: '?round=3' })).toBe('/game/abc?round=3')
  })

  it.each(['/game/join/ABC234', '/ladders/join/ABC234', '/tournaments/join/ABC234'])(
    'drops the invite code from %s',
    (pathname) => {
      expect(feedbackPage({ pathname, search: '' })).not.toContain('ABC234')
    },
  )
})
