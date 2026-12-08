/* eslint-disable no-magic-numbers */
import useStore from '../store/useStore'
import {describeRef, jumpToRef, refOfLinkUri, splitMultiRefLinks} from './refLinks'
import {registerSelectionFunnel} from './selectionFunnel'
import {globalIdOf, loadFixture, makeStoreFunnel} from './tools.fixture'


jest.mock('../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({
  BlendFunction: {SCREEN: 1},
}))


const WHERE = {origin: 'https://share.example', pathname: '/share/v/p/index.ifc/1/2/3/10/100'}


describe('tools/refLinks', () => {
  describe('splitMultiRefLinks', () => {
    it('splits several refs in one link into one link per ref, keeping the label', () => {
      expect(splitMultiRefLinks('the [Küchenzeile](ref:e546633, ref:e546662) units'))
        .toBe('the [Küchenzeile](ref:e546633), [Küchenzeile](ref:e546662) units')
      expect(splitMultiRefLinks('[Sink](ref:e1,e2 e3)')).toBe('[Sink](ref:e1), [Sink](ref:e2), [Sink](ref:e3)')
    })

    it('leaves single refs, other links and look-alikes as written', () => {
      const unchanged = [
        '[Wall 3](ref:e123)',
        '[docs](https://bldrs.ai/a b)',
        '[x](ref:e1, https://evil.example)',
        '[x](https://bldrs.ai, ref:e1)',
        'plain text with ref:e1, ref:e2',
      ]
      unchanged.forEach((md) => expect(splitMultiRefLinks(md)).toBe(md))
    })
  })

  describe('refOfLinkUri', () => {
    it.each([
      ['ref:e123', 'e123'],
      ['ref:o1.2.3', 'o1.2.3'],
      ['ref:nUpper%20Jaw/teeth/Tooth_07', 'nUpper%20Jaw/teeth/Tooth_07'],
      [`ref:g${globalIdOf(100)}`, `g${globalIdOf(100)}`],
    ])('accepts %s', (uri, ref) => {
      expect(refOfLinkUri(uri)).toBe(ref)
    })

    it.each([
      ['ref:'], ['ref:x1'], ['ref:e12a'], ['ref:o1..2'], ['ref:gshort'],
      ['https://a.example'], ['javascript:alert(1)'], ['e123'], [undefined],
    ])('rejects %s', (uri) => {
      expect(refOfLinkUri(uri)).toBeNull()
    })
  })


  describe('against a loaded model', () => {
    let unregister

    beforeEach(async () => {
      await loadFixture()
      useStore.setState({isModelReady: true})
      unregister = registerSelectionFunnel(makeStoreFunnel())
    })

    afterEach(() => {
      unregister()
    })

    it('links an element to its selection permalink, whichever way the ref names it', () => {
      expect(describeRef('e102', WHERE)).toEqual({ok: true, permalink: 'https://share.example/share/v/p/index.ifc#sel:e102'})
      // A GlobalId mention links as the canonical element ref.
      expect(describeRef(`g${globalIdOf(102)}`, WHERE).permalink).toBe(
        'https://share.example/share/v/p/index.ifc#sel:e102')
    })

    it('says why a ref that is not in the open model does not resolve', () => {
      const result = describeRef('e999999', WHERE)
      expect(result.ok).toBe(false)
      expect(result.reason).toMatch(/isn't in the model/)
    })

    it('resolves an element the model\'s edits created, and not one they deleted', () => {
      // What `edit.createBox` returns is a GlobalId no index of the source
      // holds; the edit context answers for it (refs.js), as the tools do.
      const created = `g${globalIdOf(102).replace(/.$/, '_')}`
      const gone = `g${globalIdOf(102)}`
      const CREATED_ID = 900001
      useStore.setState({editContext: {resolver: {resolve: (ref) => (
        ref === created ? {status: 'live', target: CREATED_ID} :
          (ref === gone ? {status: 'absent'} : {status: 'unknown'}))}}})
      try {
        expect(describeRef(created, WHERE).ok).toBe(true)
        expect(describeRef(gone, WHERE)).toEqual(expect.objectContaining({ok: false}))
      } finally {
        useStore.setState({editContext: null})
      }
    })

    it('says to open the model when none is loaded', () => {
      useStore.setState({model: null})
      const result = describeRef('e102', WHERE)
      expect(result.ok).toBe(false)
      expect(result.reason).toMatch(/Open the model/)
    })

    it('does not resolve while the model is still being set up', () => {
      useStore.setState({isModelReady: false})
      expect(describeRef('e102', WHERE).ok).toBe(false)
    })

    it('selects the element on a jump, as view.select does', () => {
      expect(useStore.getState().selectedAnchorIds ?? []).not.toContain(102)
      jumpToRef('e102')
      expect((useStore.getState().selectedAnchorIds ?? []).map(Number)).toEqual([102])
    })

    it('changes nothing for a ref that does not resolve', () => {
      jumpToRef('e101')
      expect(() => jumpToRef('e999999')).toThrow(/did not resolve/)
      expect((useStore.getState().selectedAnchorIds ?? []).map(Number)).toEqual([101])
    })
  })
})
