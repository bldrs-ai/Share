import {MASK_STARS, maskKey} from './maskKey'


// The middle of a made-up key in OpenRouter's shape (sk-or-v1- and 64
// characters): built, not written out, since a literal shaped like a real
// key is refused by GitHub's push protection.
const MIDDLE_CHARS = 56


describe('assist/maskKey', () => {
  it('shows the prefix, four characters, stars, four characters: the owner\'s example', () => {
    expect(maskKey(`sk-or-v1-657b${'x'.repeat(MIDDLE_CHARS)}9231`)).toBe('sk-or-v1-657b***********9231')
  })

  it('the star count is fixed, so the mask does not give away the length', () => {
    expect(maskKey('sk-or-v1-abcdefghijklmnopqrst')).toHaveLength(maskKey(`${'sk-or-v1-'}${'abcdefghij'.repeat(9)}`).length)
    expect(MASK_STARS).toBe('***********')
  })

  it('keeps a different recognised sk-…- prefix whole', () => {
    expect(maskKey('sk-ant-api03-ABCDxxxxxxxxxxxxxxxxxxxxxxxxxxWXYZ')).toBe('sk-ant-api03-ABCD***********WXYZ')
  })

  it('a key with no prefix shows its first and last four', () => {
    expect(maskKey('abcd1234efgh5678')).toBe('abcd***********5678')
  })

  it('a key too short to hide most of itself shows only stars, with its prefix', () => {
    expect(maskKey('sk-or-v1-abcdef')).toBe('sk-or-v1-***********')
    expect(maskKey('test-key')).toBe('***********')
    // Eleven secret characters: still too short. Twelve: the ends show.
    expect(maskKey('abcdefghijk')).toBe('***********')
    expect(maskKey('abcdefghijkl')).toBe('abcd***********ijkl')
  })

  it('never contains the middle of the key', () => {
    const key = 'sk-or-v1-657bSECRETMIDDLEPART1111111111111111111111111111119231'
    expect(maskKey(key)).not.toContain('SECRETMIDDLE')
  })

  it('an empty key stays empty', () => {
    expect(maskKey('')).toBe('')
  })
})
