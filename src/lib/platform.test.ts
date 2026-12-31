import { afterEach, describe, expect, it, vi } from 'vitest'
import { shareableOrigin } from './platform'

const { isNativePlatform } = vi.hoisted(() => ({ isNativePlatform: vi.fn<() => boolean>() }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform } }))

afterEach(() => vi.unstubAllGlobals())

describe('shareableOrigin', () => {
  it('uses the public web address inside the native app, not the WebView origin', () => {
    vi.stubGlobal('window', { location: { origin: 'https://localhost' } })
    isNativePlatform.mockReturnValue(true)
    expect(shareableOrigin()).toBe('https://www.40ktracker.com')
  })

  it('uses the current origin on web', () => {
    vi.stubGlobal('window', { location: { origin: 'https://preview.example' } })
    isNativePlatform.mockReturnValue(false)
    expect(shareableOrigin()).toBe('https://preview.example')
  })
})
