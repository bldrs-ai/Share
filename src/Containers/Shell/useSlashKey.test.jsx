import React from 'react'
import {cleanup, render} from '@testing-library/react'
import useSlashKey, {isTypingTarget} from './useSlashKey'


/**
 * @property {Function} onSlash called on a `/` meant for the shell
 * @return {null}
 */
function Probe({onSlash}) {
  useSlashKey(onSlash)
  return null
}


/**
 * @param {EventTarget} target
 * @param {object} [init] more KeyboardEvent fields
 * @return {KeyboardEvent} the dispatched event
 */
function pressSlash(target, init = {}) {
  const event = new KeyboardEvent('keydown', {key: '/', bubbles: true, cancelable: true, ...init})
  target.dispatchEvent(event)
  return event
}


describe('useSlashKey', () => {
  let onSlash
  let host


  beforeEach(() => {
    onSlash = jest.fn()
    host = document.createElement('div')
    document.body.appendChild(host)
  })

  afterEach(() => {
    cleanup()
    host.remove()
  })


  it('takes a / from the page: calls back and keeps the slash from being typed', () => {
    render(<Probe onSlash={onSlash}/>)
    const event = pressSlash(document.body)
    expect(onSlash).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
    // A shifted slash, as several layouts type it, is still a slash.
    pressSlash(document.body, {shiftKey: true})
    expect(onSlash).toHaveBeenCalledTimes(2)
  })

  it('leaves other keys alone', () => {
    render(<Probe onSlash={onSlash}/>)
    const event = new KeyboardEvent('keydown', {key: '?', bubbles: true, cancelable: true})
    document.body.dispatchEvent(event)
    expect(onSlash).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it.each(['input', 'textarea', 'select'])('skips a / typed in a %s', (tag) => {
    render(<Probe onSlash={onSlash}/>)
    const field = document.createElement(tag)
    host.appendChild(field)
    const event = pressSlash(field)
    expect(onSlash).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('skips a / typed in something editable, or inside a dialog, menu or listbox', () => {
    render(<Probe onSlash={onSlash}/>)
    host.innerHTML = `
      <div contenteditable="true"><p id="editable">x</p></div>
      <div contenteditable="false"><p id="notEditable">x</p></div>
      <div role="dialog"><button id="inDialog">x</button></div>
      <ul role="menu"><li id="inMenu" role="menuitem">x</li></ul>
      <ul role="listbox"><li id="inList" role="option">x</li></ul>`
    for (const id of ['editable', 'inDialog', 'inMenu', 'inList']) {
      pressSlash(document.getElementById(id))
    }
    expect(onSlash).not.toHaveBeenCalled()
    pressSlash(document.getElementById('notEditable'))
    expect(onSlash).toHaveBeenCalledTimes(1)
  })

  it.each(['ctrlKey', 'metaKey', 'altKey'])('ignores a / held with %s', (modifier) => {
    render(<Probe onSlash={onSlash}/>)
    const event = pressSlash(document.body, {[modifier]: true})
    expect(onSlash).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('ignores a / another handler already took, and one mid-composition', () => {
    render(<Probe onSlash={onSlash}/>)
    const takeIt = (event) => event.preventDefault()
    document.body.addEventListener('keydown', takeIt)
    pressSlash(document.body)
    document.body.removeEventListener('keydown', takeIt)
    pressSlash(document.body, {isComposing: true})
    expect(onSlash).not.toHaveBeenCalled()
  })

  it('listens with addEventListener, leaving window.onkeydown to shortcutKeys, and stops on unmount', () => {
    const shortcutKeys = jest.fn()
    window.onkeydown = shortcutKeys
    const {unmount} = render(<Probe onSlash={onSlash}/>)
    expect(window.onkeydown).toBe(shortcutKeys)
    pressSlash(document.body)
    expect(onSlash).toHaveBeenCalledTimes(1)
    // Both ran: the shell's listener didn't replace or stop the canvas's.
    expect(shortcutKeys).toHaveBeenCalledTimes(1)
    unmount()
    pressSlash(document.body)
    expect(onSlash).toHaveBeenCalledTimes(1)
    window.onkeydown = null
  })

  it('calls the latest callback without adding a second listener', () => {
    const first = jest.fn()
    const {rerender} = render(<Probe onSlash={first}/>)
    rerender(<Probe onSlash={onSlash}/>)
    pressSlash(document.body)
    expect(first).not.toHaveBeenCalled()
    expect(onSlash).toHaveBeenCalledTimes(1)
  })


  describe('isTypingTarget', () => {
    it('is false for no target or a non-element', () => {
      expect(isTypingTarget(null)).toBe(false)
      expect(isTypingTarget(window)).toBe(false)
      expect(isTypingTarget(document.body)).toBe(false)
    })
  })
})
