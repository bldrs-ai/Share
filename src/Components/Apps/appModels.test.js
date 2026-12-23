import {routeToAppModel} from '../../app/openGeneratedModel'
import useStore from '../../store/useStore'
import {holdFrame} from '../../viewer/heldFrame'
import {
  AppModelUnavailableError,
  appModelForLoad,
  getAppModel,
  onAppModelWanted,
  resetAppModelsForTest,
  setAppModel,
  showAppModel,
} from './appModels'
import {findApp} from './appsListState'


jest.mock('../../app/openGeneratedModel', () => ({routeToAppModel: jest.fn()}))
jest.mock('../../viewer/heldFrame', () => ({holdFrame: jest.fn(() => Promise.resolve(false))}))

const EVENTS = findApp('events')
const SHORT_WAIT_MS = 20
const file = (text, name = 'pyramid.obj') => new File([text], name)


describe('Apps/appModels', () => {
  beforeEach(() => {
    resetAppModelsForTest()
    routeToAppModel.mockReset()
    holdFrame.mockClear()
    useStore.setState({selectedApp: null, runningApps: [], isAppsVisible: false, appModelReloads: 0})
    window.history.replaceState(null, '', '/share/v/p/index.ifc')
  })

  describe('appModelForLoad', () => {
    it('gives the model the app last made', async () => {
      const made = file('a')
      setAppModel('events', made)
      expect(await appModelForLoad('events')).toBe(made)
      expect(getAppModel('events')).toBe(made)
    })

    it('with none held, starts the app, asks it, and resolves with what it makes', async () => {
      const wanted = jest.fn()
      onAppModelWanted('events', wanted)
      const waiting = appModelForLoad('events')
      // Only the app can make it, so a link cut down to its path still opens it.
      expect(useStore.getState().selectedApp).toBe(EVENTS)
      expect(useStore.getState().isAppsVisible).toBe(true)
      expect(wanted).toHaveBeenCalledTimes(1)

      const made = file('a')
      expect(setAppModel('events', made)).toBe(true)
      expect(await waiting).toBe(made)
    })

    it('tells a channel that connects after the load began waiting', () => {
      appModelForLoad('events').catch(() => undefined)
      const wanted = jest.fn()
      const stop = onAppModelWanted('events', wanted)
      expect(wanted).toHaveBeenCalledTimes(1)
      stop()
    })

    it('fails with a reason when the app makes nothing in time', async () => {
      await expect(appModelForLoad('events', {timeoutMs: SHORT_WAIT_MS})).rejects.toThrow(/Events Logger did not make its model/)
      // And a late model is then simply kept, with no load to hand it to.
      expect(setAppModel('events', file('late'))).toBe(false)
    })

    it('stops waiting when the load is left', async () => {
      const controller = new AbortController()
      const waiting = appModelForLoad('events', {signal: controller.signal})
      controller.abort(new Error('left'))
      await expect(waiting).rejects.toThrow('left')
      expect(setAppModel('events', file('a'))).toBe(false)
    })

    it('refuses an app that is not listed, by id only', async () => {
      await expect(appModelForLoad('nope')).rejects.toBeInstanceOf(AppModelUnavailableError)
      // The address carries the id; an app's name is not one.
      await expect(appModelForLoad('ExampleApp')).rejects.toBeInstanceOf(AppModelUnavailableError)
      expect(useStore.getState().selectedApp).toBeNull()
    })
  })

  describe('showAppModel', () => {
    it('goes to the app\'s address the first time', () => {
      expect(showAppModel(EVENTS, file('a'))).toBe('/v/app/events/pyramid.obj')
      expect(routeToAppModel).toHaveBeenCalledWith('/v/app/events/pyramid.obj')
      expect(useStore.getState().appModelReloads).toBe(0)
    })

    it('already there, replaces the model in place: no navigation, one reload, after the frame is held', async () => {
      window.history.replaceState(null, '', '/share/v/app/events/pyramid.obj')
      const next = file('b')
      let hold
      holdFrame.mockReturnValueOnce(new Promise((resolve) => {
        hold = resolve
      }))
      showAppModel(EVENTS, next)
      expect(routeToAppModel).not.toHaveBeenCalled()
      // The view is covered with its last frame before the model under it goes.
      expect(useStore.getState().appModelReloads).toBe(0)
      hold(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(useStore.getState().appModelReloads).toBe(1)
      expect(getAppModel('events')).toBe(next)
    })

    it('already there with the load waiting for it, hands it over without a second load', async () => {
      window.history.replaceState(null, '', '/share/v/app/events/pyramid.obj')
      const waiting = appModelForLoad('events')
      const made = file('a')
      showAppModel(EVENTS, made)
      expect(await waiting).toBe(made)
      expect(useStore.getState().appModelReloads).toBe(0)
      expect(holdFrame).not.toHaveBeenCalled()
      expect(routeToAppModel).not.toHaveBeenCalled()
    })
  })
})
