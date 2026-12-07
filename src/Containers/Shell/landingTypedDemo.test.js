import {DEMO_QUERIES, demoFrames} from './landingTypedDemo'


describe('landingTypedDemo', () => {
  it('starts and ends on the placeholder, which is the only place it shows', () => {
    const frames = demoFrames()
    expect(frames[0].text).toBeNull()
    expect(frames[frames.length - 1].text).toBeNull()
    expect(frames.slice(1, -1).every((frame) => frame.text !== null)).toBe(true)
  })

  it('types each query whole exactly once, in order', () => {
    const whole = demoFrames().map((frame) => frame.text).filter((text) => DEMO_QUERIES.includes(text))
    expect(whole).toEqual(DEMO_QUERIES)
  })

  it('erases a query to nothing before the next starts', () => {
    const texts = demoFrames(['ab', 'cd']).map((frame) => frame.text)
    expect(texts).toEqual([null, 'a', 'ab', 'a', '', 'c', 'cd', 'c', '', null])
  })
})
