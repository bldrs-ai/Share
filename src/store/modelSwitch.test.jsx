import React, {useEffect} from 'react'
import {act, render} from '@testing-library/react'
import {ModelSession, ModelSessionHost} from '../session/modelSession'
import {bindSession, storeProjection, unbindSession} from './modelProjection'
import {modelScope, useModelSwitch} from './modelSwitch'


/**
 * Effects across a model switch (store/modelSwitch.js; open-t200 slice 3b,
 * codex on #2445 rounds 4 and 5).
 */
describe('store/modelSwitch', () => {
  let host

  beforeEach(() => {
    host = new ModelSessionHost({projection: storeProjection})
    unbindSession()
  })

  afterEach(() => {
    unbindSession()
  })

  /**
   * CadView's shape: the effect that switches (its `[modelPath]` effect),
   * an effect keyed on the URL (`[searchParams]`), and the record last.
   *
   * @param {object} props
   * @param {ModelSession} props.session the one to show
   * @param {number} props.query the URL effect's key
   * @param {Array<boolean>} props.seen what the URL effect's check said
   * @return {null}
   */
  function View({session, query, seen}) {
    const modelSwitch = useModelSwitch()
    useEffect(() => {
      bindSession(session)
    }, [session])
    useEffect(() => {
      seen.push(modelSwitch.isSwitch())
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query])
    useEffect(() => modelSwitch.record())
    return null
  }

  const ROUTE_A = '/share/v/p/a.ifc'
  const ROUTE_B = '/share/v/p/b.ifc'

  beforeEach(() => {
    window.history.replaceState(null, '', ROUTE_A)
  })

  it('takes a commit for a switch when the session changed in it, and a mount', () => {
    const a = new ModelSession(host, 'A')
    const b = new ModelSession(host, 'B')
    const seen = []
    const {rerender} = render(<View session={a} query={0} seen={seen}/>)
    // The view's first open is a switch: its step applies the URL.
    expect(seen).toEqual([true])
    // The query changes within A, an element path with it.
    window.history.replaceState(null, '', `${ROUTE_A}/81/621?q=x`)
    rerender(<View session={a} query={1} seen={seen}/>)
    expect(seen).toEqual([true, false])
    // The query changes in the commit that binds B.
    window.history.replaceState(null, '', ROUTE_B)
    rerender(<View session={b} query={2} seen={seen}/>)
    expect(seen).toEqual([true, false, true])
  })

  it('takes both commits of a switch for one: the URL becoming the next model\'s, then its session bound', () => {
    const a = new ModelSession(host, 'A')
    const b = new ModelSession(host, 'B')
    const seen = []
    const {rerender} = render(<View session={a} query={0} seen={seen}/>)
    // The URL is B's, A still shown: Share sets the model path after.
    window.history.replaceState(null, '', ROUTE_B)
    rerender(<View session={a} query={1} seen={seen}/>)
    expect(seen).toEqual([true, true])
    // Then the commit that binds B, the URL as the last one left it.
    rerender(<View session={b} query={2} seen={seen}/>)
    expect(seen).toEqual([true, true, true])
    // And a query of the user's within B.
    rerender(<View session={b} query={3} seen={seen}/>)
    expect(seen).toEqual([true, true, true, false])
  })

  it('does not take a switch on a commit the URL effect skipped for one within the next model', () => {
    const a = new ModelSession(host, 'A')
    const b = new ModelSession(host, 'B')
    const seen = []
    const {rerender} = render(<View session={a} query={0} seen={seen}/>)
    // To B with the same query: the URL effect does not run.
    window.history.replaceState(null, '', ROUTE_B)
    rerender(<View session={b} query={0} seen={seen}/>)
    expect(seen).toEqual([true])
    // Then the query changes within B.
    rerender(<View session={b} query={1} seen={seen}/>)
    expect(seen).toEqual([true, false])
  })

  // For a component below CadView, whose effects run before CadView binds
  // (CameraControl, codex on #2445, round 6).
  it('says the URL half: the commit the URL becomes another model\'s, and a mount', () => {
    const seen = []
    /**
     * @param {object} props
     * @param {number} props.tick
     * @return {null}
     */
    function Below({tick}) {
      const modelSwitch = useModelSwitch()
      useEffect(() => {
        seen.push(modelSwitch.isUrlSwitch())
      }, [tick, modelSwitch])
      useEffect(() => modelSwitch.record())
      return null
    }
    const {rerender} = render(<Below tick={0}/>)
    window.history.replaceState(null, '', `${ROUTE_A}/81#c:1,2,3`)
    rerender(<Below tick={1}/>)
    window.history.replaceState(null, '', ROUTE_B)
    rerender(<Below tick={2}/>)
    rerender(<Below tick={3}/>)
    expect(seen).toEqual([true, false, true, false])
  })

  it('a scope is current until the store shows another session', async () => {
    const a = new ModelSession(host, 'A')
    await act(() => bindSession(a))
    const scope = modelScope()
    expect(scope.isCurrent()).toBe(true)
    await act(() => {
      unbindSession()
      bindSession(new ModelSession(host, 'B'))
    })
    expect(scope.isCurrent()).toBe(false)
  })
})
