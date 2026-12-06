import noteWhen from './noteWhen'


describe('Notes/noteWhen', () => {
  const NOW = Date.parse('2026-12-06T12:00:00Z')

  it('says the mocks\' phrases by age', () => {
    expect(noteWhen('2026-12-06T11:59:40Z', NOW)).toBe('Just now')
    expect(noteWhen('2026-12-06T11:50:00Z', NOW)).toBe('10 min ago')
    expect(noteWhen('2026-12-06T11:00:00Z', NOW)).toBe('1 h ago')
    expect(noteWhen('2026-12-05T11:00:00Z', NOW)).toBe('Yesterday')
    expect(noteWhen('2026-12-04T11:00:00Z', NOW)).toBe('2 days ago')
    expect(noteWhen('2026-11-30T12:00:00Z', NOW)).toBe('6 days ago')
  })

  it('gives a date past a week', () => {
    const out = noteWhen('2022-06-01T22:10:49Z', NOW)
    expect(out).toMatch(/2022/)
    expect(out).not.toMatch(/ago/)
  })

  it('is empty for a missing or unparseable date', () => {
    expect(noteWhen('', NOW)).toBe('')
    expect(noteWhen(undefined, NOW)).toBe('')
    expect(noteWhen('not a date', NOW)).toBe('')
  })
})
