import React from 'react'
import {act, renderHook} from '@testing-library/react'
import {BrowserRouter, useNavigate} from 'react-router-dom'
import useHashState from './useHashState'


/**
 * @param {object} wrapper
 * @return {object}
 */
function Wrapper({children, wrapper}) {
  return (
    <BrowserRouter>
      {wrapper ? wrapper({children}) : children}
    </BrowserRouter>
  )
}


describe('useHashState', () => {
  beforeEach(() => {
    // Reset window.location.hash before each test
    window.location.hash = ''
  })

  it('should add hash params when state becomes active', () => {
    const {rerender} = renderHook(
      ({isActive}) => useHashState('test', isActive),
      {
        initialProps: {isActive: false},
        wrapper: Wrapper,
      },
    )

    // Initially no hash
    expect(window.location.hash).toBe('')

    // When state becomes active, should add hash
    rerender({isActive: true})
    expect(window.location.hash).toContain('test:')
  })

  it('should remove hash params when state becomes inactive', () => {
    // Start with hash present
    window.location.hash = 'test:value'

    const {rerender} = renderHook(
      ({isActive}) => useHashState('test', isActive),
      {
        initialProps: {isActive: true},
        wrapper: Wrapper,
      },
    )

    // When state becomes inactive, should remove hash
    rerender({isActive: false})
    expect(window.location.hash).not.toContain('test:')
  })

  it('should not modify hash when state matches hash state', () => {
    window.location.hash = '#test:value'

    renderHook(
      () => useHashState('test', true),
      {
        wrapper: Wrapper,
      },
    )

    // Hash should remain unchanged when state matches
    expect(window.location.hash).toBe('#test:value')
  })

  // open-205 #2021: a rewrite that only follows a navigation must not be a
  // history entry of its own, or Forward loses every entry ahead.
  describe('after a navigation that changed only the location', () => {
    const renderWithNavigate = (isActive) => renderHook(
      ({active}) => {
        useHashState('test', active)
        return useNavigate()
      },
      {initialProps: {active: isActive}, wrapper: Wrapper},
    )

    it('drops a token the state doesn\'t hold in place, with no new entry', () => {
      const {result} = renderWithNavigate(false)
      const lengthBefore = window.history.length
      act(() => result.current('/other#test:'))
      // The navigation is the entry; the hook's rewrite is not another.
      expect(window.location.hash).toBe('')
      expect(window.history.length).toBe(lengthBefore + 1)
      expect(window.location.pathname).toBe('/other')
    })

    it('puts back a token the state holds in place, with no new entry', () => {
      const {result} = renderWithNavigate(true)
      expect(window.location.hash).toContain('test:')
      const lengthBefore = window.history.length
      act(() => result.current('/elsewhere'))
      expect(window.location.hash).toContain('test:')
      expect(window.history.length).toBe(lengthBefore + 1)
    })

    it('still makes a state change its own entry', () => {
      const {rerender} = renderHook(({active}) => useHashState('test', active),
        {initialProps: {active: false}, wrapper: Wrapper})
      const lengthBefore = window.history.length
      rerender({active: true})
      expect(window.history.length).toBe(lengthBefore + 1)
    })
  })

  describe('while the hash is not bound', () => {
    it('leaves a closed state\'s token in the link, and takes it up when bound', () => {
      window.location.hash = '#test:'
      const {rerender} = renderHook(({isBound}) => useHashState('test', false, isBound),
        {initialProps: {isBound: false}, wrapper: Wrapper})
      expect(window.location.hash).toContain('test:')
      rerender({isBound: true})
      expect(window.location.hash).not.toContain('test:')
    })

    it('writes nothing for an open state until bound', () => {
      const {rerender} = renderHook(({isBound}) => useHashState('test', true, isBound),
        {initialProps: {isBound: false}, wrapper: Wrapper})
      expect(window.location.hash).toBe('')
      rerender({isBound: true})
      expect(window.location.hash).toContain('test:')
    })
  })


  describe('with a value it owns', () => {
    const render = (initialProps) => renderHook(
      ({isActive, value}) => useHashState('apps', isActive, true, value),
      {initialProps, wrapper: Wrapper},
    )

    it('writes the value, follows it, and goes back to the bare token', () => {
      window.location.hash = 'c:1,2,3'
      const {rerender} = render({isActive: true, value: ''})
      expect(window.location.hash).toBe('#c:1,2,3;apps:')
      rerender({isActive: true, value: 'railing'})
      expect(window.location.hash).toBe('#c:1,2,3;apps:railing')
      rerender({isActive: true, value: 'events'})
      expect(window.location.hash).toBe('#c:1,2,3;apps:events')
      rerender({isActive: true, value: ''})
      expect(window.location.hash).toBe('#c:1,2,3;apps:')
      rerender({isActive: false, value: ''})
      expect(window.location.hash).toBe('#c:1,2,3')
    })

    it('a change of value is a history entry of its own; a link\'s own value is left as it is', () => {
      window.location.hash = 'apps:railing'
      const before = window.history.length
      const {rerender} = render({isActive: true, value: 'railing'})
      expect(window.location.hash).toBe('#apps:railing')
      expect(window.history.length).toBe(before)
      rerender({isActive: true, value: 'events'})
      expect(window.history.length).toBe(before + 1)
    })

    it('with a step key, only a change of the key is a history entry', () => {
      window.location.hash = 'c:1,2,3'
      const hook = renderHook(
        ({value, stepKey}) => useHashState('apps', true, true, value, stepKey),
        {initialProps: {value: 'railing', stepKey: 'railing'}, wrapper: Wrapper},
      )
      const before = window.history.length
      // The app's state changed as it was typed into: same entry, new value.
      hook.rerender({value: 'railing~a6', stepKey: 'railing'})
      hook.rerender({value: 'railing~a6.5', stepKey: 'railing'})
      expect(window.location.hash).toBe('#c:1,2,3;apps:railing~a6.5')
      expect(window.history.length).toBe(before)
      // Another app opened: a step Back undoes.
      hook.rerender({value: 'events,railing~a6.5', stepKey: 'events'})
      expect(window.location.hash).toBe('#c:1,2,3;apps:events,railing~a6.5')
      expect(window.history.length).toBe(before + 1)
    })

    it('state wins over a link whose value it does not hold', () => {
      window.location.hash = 'apps:unknown'
      render({isActive: true, value: ''})
      expect(window.location.hash).toBe('#apps:')
    })
  })

  it('leaves a token\'s value alone when it owns none', () => {
    window.location.hash = 's:wall'
    renderHook(() => useHashState('s', true), {wrapper: Wrapper})
    expect(window.location.hash).toBe('#s:wall')
  })
})
