import {isInPlaceUpdate, modelOpenId, sameOpenAgain} from './modelOpen'


describe('routes/modelOpen', () => {
  it('gives one route result one open, and another route result for the same model another', () => {
    const a = {downloadUrl: 'https://example.test/a.ifc'}
    const aAgain = {downloadUrl: 'https://example.test/a.ifc'}
    const first = modelOpenId(a)
    expect(first).toBeGreaterThan(0)
    // A theme rebuild or an auth re-run loads the same route result.
    expect(modelOpenId(a)).toBe(first)
    // In-app A → B → A: Share sets a new route result for the return.
    expect(modelOpenId(aAgain)).not.toBe(first)
  })

  it('a copy made as the same open keeps the number, and takes the fields it is given', () => {
    const a = {downloadUrl: 'https://example.test/app-model/railing/x.obj', isAppModel: true}
    const first = modelOpenId(a)
    const again = sameOpenAgain(a, {isAppModelUpdate: true})
    // A new object, so CadView loads it; the same open, so nothing is counted twice.
    expect(again).not.toBe(a)
    expect(again).toEqual({...a, isAppModelUpdate: true})
    expect(modelOpenId(again)).toBe(first)
    expect(modelOpenId(sameOpenAgain(again))).toBe(first)
  })

  it('is 0 for no route', () => {
    expect(modelOpenId(null)).toBe(0)
    expect(modelOpenId(undefined)).toBe(0)
  })

  it('an in-place update is the marked copy only: an open, or no model, is not one', () => {
    const open = {downloadUrl: 'https://example.test/a.ifc'}
    expect(isInPlaceUpdate(open)).toBe(false)
    expect(isInPlaceUpdate(sameOpenAgain(open, {isAppModelUpdate: true}))).toBe(true)
    expect(isInPlaceUpdate(null)).toBe(false)
    expect(isInPlaceUpdate(undefined)).toBe(false)
  })
})
