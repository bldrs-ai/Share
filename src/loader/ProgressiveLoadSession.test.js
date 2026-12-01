import {Box3, BoxGeometry, Matrix4, Mesh, MeshBasicMaterial, Scene, Vector3} from 'three'
import {LoadReporter} from './loadProgress'
import ProgressiveLoadSession, {SessionState} from './ProgressiveLoadSession'
import {LOAD_PREVIEW_GROUP_KEY, PREVIEW_EXPRESS_ID_KEY, loadPreviewGroups, paintPreviewSelection} from '../model/previewSelection'
import {LoadEvent, createModelRoot} from '../model/loadEvents'
import RenderDemand from '../viewer/three/renderDemand'
import {LoadFollower} from '../viewer/loadFollow'


/* eslint-disable no-magic-numbers */


// The session's own half: the preview group under the load's root, its
// teardown, the stray-preview guard, the report, and the events it sends on
// the root. The camera follow and the paints those events drive are the
// viewer's (viewer/loadFollow.js, tested in viewer/loadFollow.test.js).


/**
 * @param {number} x mesh center x
 * @param {number} [size] cube edge length
 * @return {Mesh} A unit-ish cube mesh at (x, 0, 0).
 */
function cubeAt(x, size = 1) {
  const mesh = new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial())
  mesh.matrixAutoUpdate = false
  mesh.matrix = new Matrix4().makeTranslation(x, 0, 0)
  return mesh
}


/**
 * @param {object} root
 * @return {Array<object>} every load event sent on `root`, in order
 */
function recordEvents(root) {
  const events = []
  for (const type of Object.values(LoadEvent)) {
    root.addEventListener(type, (event) => events.push({type, load: event.load, box: event.box, reframe: event.reframe}))
  }
  return events
}


describe('ProgressiveLoadSession', () => {
  let root
  let session
  let warnSpy

  beforeEach(() => {
    // The outlier guard's console.warn is always-on by design (it must
    // reach a user's console without a flag), so divert it here rather
    // than let the outlier tests narrate. PLAYBOOK.md §"Keep the test
    // console clean".
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    root = createModelRoot()
    session = new ProgressiveLoadSession({root, onProgress: jest.fn()})
  })

  afterEach(() => {
    session.finish()
    warnSpy.mockRestore()
  })

  it('walks idle → previewing → assembling → finished', () => {
    expect(session.state).toBe(SessionState.IDLE)
    session.addPreviewMesh(cubeAt(0))
    expect(session.state).toBe(SessionState.PREVIEWING)
    session.beginAssembly()
    expect(session.state).toBe(SessionState.ASSEMBLING)
    expect(session.onProgress).toHaveBeenCalledWith('Assembling render mesh...')
    session.finish()
    expect(session.state).toBe(SessionState.FINISHED)
    expect(root.children).toHaveLength(0)
  })

  // The GA `stats_firstMeshMs` timing (Share#1954): the load-clock moment
  // geometry first reached the scene, on both progressive paths.
  describe('first-mesh timing', () => {
    const FIRST_MESH_AT_MS = 250
    let infoSpy
    let report

    beforeEach(() => {
      jest.useFakeTimers()
      // The reporter mirrors its report lines to console.info.
      infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
      // The load's own reporter, handed to the session as the loader does.
      report = new LoadReporter({fileInfo: 'a.ifc'})
      session.finish()
      session = new ProgressiveLoadSession({root, onProgress: jest.fn(), report})
    })

    afterEach(() => {
      report.end()
      infoSpy.mockRestore()
      jest.useRealTimers()
    })

    it('is stamped by the first preview mesh, and only the first', () => {
      jest.advanceTimersByTime(FIRST_MESH_AT_MS)
      session.addPreviewMesh(cubeAt(0))
      jest.advanceTimersByTime(FIRST_MESH_AT_MS)
      session.addPreviewMesh(cubeAt(1))
      report.end()
      expect(report.completedStats().firstMeshMs).toBe(FIRST_MESH_AT_MS)
    })

    it('is stamped by the first streamed batch bounds on the incremental path', () => {
      jest.advanceTimersByTime(FIRST_MESH_AT_MS)
      session.notifyBounds(new Box3(new Vector3(0, 0, 0), new Vector3(1, 1, 1)))
      report.end()
      expect(report.completedStats().firstMeshMs).toBe(FIRST_MESH_AT_MS)
    })

    it('is absent when no geometry ever arrived', () => {
      report.end()
      expect(report.completedStats().firstMeshMs).toBeUndefined()
    })
  })

  it('installs the preview group under the root on first mesh, never in the scene', () => {
    const scene = new Scene()
    scene.add(root)
    session.addPreviewMesh(cubeAt(0))
    expect(session.previewGroup.parent === root).toBe(true)
    expect(scene.children.length === 1 && scene.children[0] === root).toBe(true)
  })

  // open-205 #2043: the caller lifts its loading overlay on the first mesh.
  it('reports the load\'s first geometry once, from either stream', () => {
    session.finish()
    const onFirstMesh = jest.fn()
    session = new ProgressiveLoadSession({root, onFirstMesh})
    expect(onFirstMesh).not.toHaveBeenCalled()
    session.notifyBounds(new Box3(new Vector3(0, 0, 0), new Vector3(1, 1, 1)))
    expect(onFirstMesh).toHaveBeenCalledTimes(1)
    session.addPreviewMesh(cubeAt(0))
    session.addPreviewMesh(cubeAt(1))
    expect(onFirstMesh).toHaveBeenCalledTimes(1)
  })

  // open-205 #2043: CadView's preview pick finds the group by its mark.
  it('marks its preview group so a pick can find it under the root', () => {
    session.addPreviewMesh(cubeAt(0))
    expect(session.previewGroup.userData[LOAD_PREVIEW_GROUP_KEY]).toBe(true)
    expect(loadPreviewGroups(root)).toEqual([session.previewGroup])
    session.finish()
    expect(loadPreviewGroups(root)).toEqual([])
  })

  // open-205 #2043: a preview mesh painted as selected wears the viewer's
  // selection material, which must outlive the load.
  it('finish disposes a painted preview mesh\'s own material, not the borrowed selection material', () => {
    const own = new MeshBasicMaterial()
    const selection = new MeshBasicMaterial()
    const ownDispose = jest.spyOn(own, 'dispose')
    const selectionDispose = jest.spyOn(selection, 'dispose')
    const mesh = cubeAt(0)
    mesh.material = own
    mesh.userData[PREVIEW_EXPRESS_ID_KEY] = 7
    session.addPreviewMesh(mesh)
    expect(paintPreviewSelection(root, [7], selection)).toBe(1)
    session.finish()
    expect(ownDispose).toHaveBeenCalledTimes(1)
    expect(selectionDispose).not.toHaveBeenCalled()
  })

  it('finish removes aabb imposters even if they left the preview group', () => {
    session.addPreviewMesh(cubeAt(0))
    const stray = cubeAt(5)
    stray.userData.aabbImposter = true
    root.add(stray)
    expect(root.children).toContain(stray)
    session.finish()
    expect(root.children).not.toContain(stray)
    expect(stray.parent).toBeNull()
  })

  // Codex review on #1753: teardown had lost its dispose pass when the
  // shared aabb cube arrived, retaining every load's uploaded preview
  // buffers until page refresh. Resources are pooled across meshes
  // (parsePreviewMesh caches; the imposter unit cube), so each unique
  // one must be disposed exactly once — not per mesh, not zero times.
  it('finish disposes shared preview resources exactly once', () => {
    const geometry = new BoxGeometry(1, 1, 1)
    const material = new MeshBasicMaterial()
    const geometryDispose = jest.spyOn(geometry, 'dispose')
    const materialDispose = jest.spyOn(material, 'dispose')
    const shared = (x) => {
      const mesh = new Mesh(geometry, material)
      mesh.matrixAutoUpdate = false
      mesh.matrix = new Matrix4().makeTranslation(x, 0, 0)
      return mesh
    }
    session.addPreviewMesh(shared(0))
    session.addPreviewMesh(shared(1))
    const stray = shared(2)
    stray.userData.aabbImposter = true
    root.add(stray)
    session.finish()
    expect(geometryDispose).toHaveBeenCalledTimes(1)
    expect(materialDispose).toHaveBeenCalledTimes(1)
  })

  it('abort tears the preview down and lands in aborted', () => {
    session.addPreviewMesh(cubeAt(0))
    session.abort()
    expect(session.state).toBe(SessionState.ABORTED)
    expect(root.children).toHaveLength(0)
  })

  it('a root-less session reports but never previews, and sends nothing', () => {
    const bare = new ProgressiveLoadSession({onProgress: jest.fn()})
    bare.report('Opening model...')
    expect(bare.onProgress).toHaveBeenCalledWith('Opening model...')
    expect(bare.previewGroup).toBeNull()
    bare.addPreviewMesh(cubeAt(0))
    bare.finish()
    expect(bare.state).toBe(SessionState.FINISHED)
  })

  describe('mis-placed preview geometry', () => {
    it('drops a preview the durable model would never place there', () => {
      // conway's preview channel double-subtracts the site offset for
      // some products: on Snowdon (site at 417622, 78714, 238) that put
      // 88 previews ~425km out while the durable stream placed none
      // there. The camera follow it would have dragged is the viewer's
      // (viewer/loadFollow.test.js frames the 40 cubes with it).
      for (let i = 0; i < 40; i++) {
        session.addPreviewMesh(cubeAt(i * 0.1))
      }
      const accepted = session.previewMeshCount

      const stray = cubeAt(-417589.5)
      session.addPreviewMesh(stray)

      expect(session.previewOutliers).toBe(1)
      expect(session.previewMeshCount).toBe(accepted)
      expect(stray.parent).toBeNull()
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('dropping mis-placed preview geometry'))
    })

    it('keeps ordinary geometry that merely extends the model', () => {
      // A wing, crane or antenna is nowhere near 100x the model radius
      // out, so the guard must not touch it.
      for (let i = 0; i < 40; i++) {
        session.addPreviewMesh(cubeAt(i * 0.1))
      }
      const accepted = session.previewMeshCount

      session.addPreviewMesh(cubeAt(20))

      expect(session.previewOutliers).toBe(0)
      expect(session.previewMeshCount).toBe(accepted + 1)
    })
  })


  // layering.md §4.6: the load tells the viewer about itself through its
  // root, so the order and the fields are the contract loadFollow reads.
  describe('the events on the root', () => {
    it('sends start, bounds per mesh then the first mesh, a reframe, and one end', () => {
      session.finish()
      const events = recordEvents(root)
      session = new ProgressiveLoadSession({root})
      session.addPreviewMesh(cubeAt(0))
      session.notifyBounds(new Box3(new Vector3(0, 0, 0), new Vector3(1, 1, 1)))
      session.stampCoordination(new Matrix4().makeTranslation(5, 0, 0).toArray())
      session.finish()
      session.abort()
      expect(events.map((e) => e.type)).toEqual([
        LoadEvent.START, LoadEvent.BOUNDS, LoadEvent.FIRST_MESH, LoadEvent.BOUNDS, LoadEvent.BOUNDS, LoadEvent.END])
      expect(events[1].box.isBox3).toBe(true)
      expect(events[4].box === null && events[4].reframe === true).toBe(true)
      // Each names its load, which is how a follower tells a superseded
      // run's events from the next run's (viewer/loadFollow.js).
      expect(events.every((e) => e.load === session)).toBe(true)
    })

    // A root nobody follows (a background or headless load, layering.md
    // §4.6) moves no camera and asks for no paint: the session holds
    // neither, and reaches the viewer only through its root. A real
    // RenderDemand joins the page's live demands (utils/paintRequest.js),
    // so a session that asked for a paint itself, through requestPaint or
    // the viewer's demand, would be counted here.
    it('a root with no listener gets no camera call and no paint request', () => {
      session.finish()
      const demand = new RenderDemand()
      const calls = []
      for (const name of ['begin', 'invalidate', 'invalidateBackground', 'runFollowMove']) {
        jest.spyOn(demand, name).mockImplementation(() => {
          calls.push(name)
          return () => undefined
        })
      }
      const controls = {fitToSphere: jest.fn(), addEventListener: jest.fn(), update: jest.fn()}
      const scene = new Scene()
      // The viewer shows another session's root, and follows that.
      const shown = createModelRoot()
      scene.add(shown)
      const follower = new LoadFollower(shown, {
        getControls: () => controls, getCamera: () => ({fov: 45, aspect: 1, updateProjectionMatrix: () => undefined}),
        getRenderDemand: () => demand,
      })
      try {
        const background = new ProgressiveLoadSession({root})
        for (let i = 0; i < 40; i++) {
          background.addPreviewMesh(cubeAt(i * 3))
        }
        background.notifyBounds(new Box3(new Vector3(0, 0, 0), new Vector3(200, 1, 1)))
        background.stampCoordination(new Matrix4().makeTranslation(5, 0, 0).toArray())
        background.finish()
        expect(calls).toEqual([])
        expect(controls.fitToSphere).not.toHaveBeenCalled()

        // The same load into the root the viewer follows does both, so the
        // counters above could see them.
        const followed = new ProgressiveLoadSession({root: shown})
        followed.addPreviewMesh(cubeAt(0))
        followed.finish()
        expect(calls).toEqual(expect.arrayContaining(['begin', 'invalidate', 'runFollowMove']))
      } finally {
        follower.dispose()
        demand.dispose()
      }
    })
  })
})
