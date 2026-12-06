/* eslint-disable no-magic-numbers */
// Dates, counts and sha lengths are fixture data.
import {commitMeta, commitTitle, commitWhen, currentCommitIndex, refName, shortSha} from './versionRows'


const SHA_A = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)
const COMMITS = [{sha: SHA_A}, {sha: SHA_B}]


describe('Versions/versionRows', () => {
  it('finds the version on screen: the pinned sha, else the newest', () => {
    expect(currentCommitIndex(COMMITS, 'main')).toBe(0)
    expect(currentCommitIndex(COMMITS, SHA_B)).toBe(1)
    expect(currentCommitIndex(COMMITS, 'c'.repeat(40))).toBe(-1)
    expect(currentCommitIndex([], 'main')).toBe(-1)
  })

  it('shortens a sha, and names a ref', () => {
    expect(shortSha('9c41e07aa1')).toBe('9c41e07')
    expect(refName(SHA_A)).toBe('aaaaaaa')
    expect(refName('main')).toBe('main')
  })

  it('titles a commit by its message\'s first line', () => {
    expect(commitTitle('Roof deck revised\n\nGauge 20 now.')).toBe('Roof deck revised')
    expect(commitTitle(undefined)).toBe('')
  })

  describe('commitWhen', () => {
    const NOW = new Date(2026, 11, 6, 15, 0, 0)
    const at = (...args) => new Date(...args).toISOString()

    it('says how long ago, as the mocks do', () => {
      expect(commitWhen(at(2026, 11, 6, 14, 59, 30), NOW, 'en')).toBe('Now')
      expect(commitWhen(at(2026, 11, 6, 14, 30), NOW, 'en')).toBe('30 minutes ago')
      expect(commitWhen(at(2026, 11, 6, 13, 0), NOW, 'en')).toBe('2 hours ago')
      expect(commitWhen(at(2026, 11, 5, 23, 0), NOW, 'en')).toBe('Yesterday')
      expect(commitWhen(at(2026, 11, 3, 9, 0), NOW, 'en')).toBe('3 days ago')
      expect(commitWhen(at(2026, 10, 28, 9, 0), NOW, 'en')).toBe('Last week')
      expect(commitWhen(at(2026, 10, 12, 9, 0), NOW, 'en')).toBe('Nov 12')
      expect(commitWhen(at(2025, 10, 12, 9, 0), NOW, 'en')).toBe('Nov 12, 2025')
    })

    it('says nothing for a date that doesn\'t parse', () => {
      expect(commitWhen('09.17.2023x', NOW, 'en')).toBe('')
    })
  })

  it('puts Latest before the newest commit\'s author and date', () => {
    const now = new Date(2026, 11, 6, 15, 0, 0)
    const commit = {authorName: 'Ana Kim', commitDate: new Date(2026, 11, 6, 13, 0).toISOString()}
    expect(commitMeta(commit, true, now, 'en')).toBe('Latest. Ana Kim, 2 hours ago')
    expect(commitMeta(commit, false, now, 'en')).toBe('Ana Kim, 2 hours ago')
    expect(commitMeta({authorName: 'Jo', commitDate: 'not a date'}, false, now, 'en')).toBe('Jo')
  })
})
