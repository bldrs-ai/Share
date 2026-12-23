import useStore from '../../store/useStore'
import {
  answerReplaceRequest,
  askToReplaceModel,
  isAppShown,
  needsReplaceConfirmation,
  revokeApp,
} from './openModelGate'


const APP = {appName: 'Maker', id: 'maker'}


/**
 * @param {object} [patch]
 * @return {object} the store state the conditions read
 */
const stateWith = (patch = {}) => ({
  isAppsVisible: true,
  selectedApp: APP,
  runningApps: [APP],
  appModelIds: {Maker: ['one.obj', 'two.obj']},
  editLog: {cursor: 0},
  ...patch,
})


describe('Apps/openModelGate', () => {
  let initial

  beforeAll(() => {
    initial = useStore.getState()
  })

  afterEach(() => useStore.setState(initial, true))

  describe('isAppShown', () => {
    it('is the open app with Apps showing', () => {
      expect(isAppShown(stateWith(), 'Maker')).toBe(true)
      expect(isAppShown(stateWith({isAppsVisible: false}), 'Maker')).toBe(false)
      expect(isAppShown(stateWith({selectedApp: null}), 'Maker')).toBe(false)
      expect(isAppShown(stateWith(), 'Other')).toBe(false)
    })

    it('is false for a frame hidden in the page', () => {
      const holder = document.createElement('div')
      const iframe = document.createElement('iframe')
      holder.appendChild(iframe)
      document.body.appendChild(holder)
      expect(isAppShown(stateWith(), 'Maker', iframe)).toBe(true)
      holder.style.visibility = 'hidden'
      expect(isAppShown(stateWith(), 'Maker', iframe)).toBe(false)
      holder.style.visibility = ''
      holder.style.display = 'none'
      expect(isAppShown(stateWith(), 'Maker', iframe)).toBe(false)
      holder.remove()
    })
  })

  describe('needsReplaceConfirmation', () => {
    it('asks over a model the app did not make', () => {
      expect(needsReplaceConfirmation(stateWith(), 'Maker', '/share/v/p/index.ifc')).toBe(true)
      expect(needsReplaceConfirmation(stateWith({appModelIds: {}}), 'Maker', '/share/v/local-only/one.obj')).toBe(true)
    })

    it('does not ask over any model the app made, unless it has edits', () => {
      expect(needsReplaceConfirmation(stateWith(), 'Maker', '/share/v/local-only/one.obj')).toBe(false)
      expect(needsReplaceConfirmation(stateWith({editLog: {cursor: 1}}), 'Maker', '/share/v/local-only/one.obj')).toBe(true)
    })

    // Share#2667: replaced in place as the app's inputs change.
    it('never asks a live update over the app\'s own live model', () => {
      const state = stateWith({appModelIds: {}, editLog: {cursor: 1}})
      expect(needsReplaceConfirmation(state, 'Maker', '/share/v/app/maker/piece.obj', true)).toBe(false)
      expect(needsReplaceConfirmation(state, 'Maker', '/share/v/app/other/piece.obj', true)).toBe(true)
    })

    it('asks a one-off open over the app\'s edited live model', () => {
      const path = '/share/v/app/maker/piece.obj'
      const state = stateWith({appModelIds: {Maker: [path]}, editLog: {cursor: 1}})
      expect(needsReplaceConfirmation(state, 'Maker', path, false)).toBe(true)
      expect(needsReplaceConfirmation(state, 'Maker', path, true)).toBe(false)
    })
  })

  describe('the question', () => {
    it('is answered once, one app at a time, and forgotten', async () => {
      const request = askToReplaceModel('Maker')
      expect(useStore.getState().appOpenRequest.appName).toBe('Maker')
      expect(askToReplaceModel('Other')).toBeNull()
      answerReplaceRequest(true)
      expect(await request.answer).toBe(true)
      expect(useStore.getState().appOpenRequest).toBeNull()
    })

    it('cancel answers no, and does not take down a later question', async () => {
      const first = askToReplaceModel('Maker')
      first.cancel()
      expect(await first.answer).toBe(false)
      askToReplaceModel('Other')
      first.cancel()
      expect(useStore.getState().appOpenRequest.appName).toBe('Other')
    })

    it('revoking an app forgets the models it made, and no other app\'s', () => {
      useStore.setState({appModelIds: {Maker: ['a'], Other: ['b']}})
      revokeApp('Maker')
      expect(useStore.getState().appModelIds).toEqual({Other: ['b']})
    })
  })
})
