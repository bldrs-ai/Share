

/**
 * One model's display upkeep, owned by its `ModelSession` (#2613; view-140,
 * design/new/model-display-controls.md, and B2/B3 of
 * design/new/demand-tiled-rendering.md): the residency controller over the
 * model's batches, the camera-motion driver over that controller, the model's
 * grid read from its engine and its lines in the viewer's scene. Each follows
 * the session's display overrides (`displayOverrides`, a per-model field,
 * modelStateFields.js#displayModelState), which the Display menu's actions
 * write and the one restore step seeds from a `#d:` link
 * (Components/Residency/displayActions.js#applyDisplayTerms).
 *
 * It replaced `Components/Residency/ResidencyControl.jsx`'s effects, which
 * did all of this from inside the Display menu's button, so a link's display
 * needed a view's control mounted to be applied (DESIGN.md §"Controllers are
 * not components", "Named interims"). It has the shape of the edit session's
 * (session/edit/modelEditing.js, #2624):
 *
 * - **Derived from the session's state.** `sync_` computes what should be
 *   built from `model`, `isModelReady`, `displayOverrides` and
 *   `selectedElement`, and whether the session is the one on screen, and
 *   makes it so. A load (a new model), a return to a kept model (the session
 *   active again) and a dropped scene (`model` cleared) are all just changes
 *   of those, so the three paths cannot drift.
 * - **Deferred to a microtask** after the write that woke it, never inside
 *   the state's listener, where a nested write races the store's projection
 *   (modelEditing.js says how).
 * - **What is the page's comes in from above.** The viewer (its camera, its
 *   frame loop, its scene) and the grid's colour are handed to the host by a
 *   connector (`ModelSessionHost#attachDisplayView`,
 *   Components/Residency/useModelDisplaySession.js). The viewer-layer code it
 *   drives (DisplayController's appliers, MotionResidency, gridMode) is
 *   injected through `ModelSessionHost#configure`'s `display`
 *   (viewer/display/displayMachinery.js), since the session layer may not
 *   import the viewer (sessionImports.test.js). With none (headless) there
 *   is no display to keep.
 *
 * What it writes back, for the menu to show (the store is the projection):
 * `residencyController` (null when the model has nothing to evict),
 * `motionResidencyDriver`, `motionAutoPercent` (what Auto last settled on)
 * and `gridAxes` (the records, null until read).
 *
 * **Only while on screen.** The controller re-ranks from the viewer's camera
 * and the driver follows its camera controls, which are the shown model's, so
 * both are built only while this session is the host's active one and taken
 * out when it leaves; a return builds them again, as a load does, and the
 * overrides it kept put the same residency back. The grid's records are the
 * model's and are kept across a leave, so a return does not ask its engine
 * again (which may have been evicted meanwhile).
 *
 * **Never over a freed model.** The session tells this before it frees its
 * root (`forgetScene`): everything here goes at once, synchronously, and that
 * model is not measured again, even while the state still names it (a new
 * run's empty root under a theme change). A controller built over freed
 * batches threw out of three (getMatrixAt on a freed texture; #2442).
 */
export class ModelDisplay {
  /**
   * @param {object} session the ModelSession: its `state`, `writeState`,
   *   `isActive()`, `isClosed`, and its host's `display` and `displayView`
   */
  constructor(session) {
    this.session = session
    // The models whose roots the session freed (forgetScene): not built
    // again. Weak, so a dormant session's model can still be collected
    // (backgroundSessions.spec.ts's dormant case: a strong reference here
    // kept it reachable).
    this.freedModels_ = new WeakSet()
    // `{model, controller, built}`: `controller` is null for a model with
    // nothing to evict, and `built` is what to dispose either way.
    this.residency_ = null
    // `{controller, viewer, driver}`
    this.motion_ = null
    this.autoPercent_ = null
    // `{model, records, isReading, cancel}`: one read per model.
    this.grid_ = null
    // `{model, viewer, records, color, remove}`
    this.overlay_ = null
    // What the selection and the overrides were last applied for, so a
    // change, and only a change, re-ranks or re-applies.
    this.appliedSelection_ = null
    this.appliedResidency_ = null
    this.appliedMotion_ = null
    // The grid read was asked for now (the Display menu opened first).
    this.isGridWanted_ = false
    this.selectionCenter_ = null
    this.isFlushQueued_ = false
    this.isStopped_ = false
    this.unsubscribe_ = session.state.subscribe((changed) => {
      if (WATCHED.some((key) => key in changed)) {
        this.queueFlush_()
      }
    })
  }

  /** Look again: the session became or stopped being the one on screen, or the view changed. */
  refresh() {
    this.queueFlush_()
  }

  /**
   * Read the model's grid now rather than once it is ready and the page
   * idle: the Display menu opened, and its switch should not wait.
   */
  readGridNow() {
    this.isGridWanted_ = true
    this.queueFlush_()
  }

  /**
   * The session is about to free its root (a close, a dropped scene, a new
   * run's empty root): take everything built over the model out now, before
   * its batches go, and never build over that model again.
   */
  forgetScene() {
    const model = this.session.state.get('model')
    if (model) {
      this.freedModels_.add(model)
    }
    this.release_()
    this.grid_?.cancel?.()
    this.grid_ = null
    // What the state shows of them is written back a microtask later.
    this.queueFlush_()
  }

  /** Stop following the session's state: it closed. */
  stop() {
    this.isStopped_ = true
    this.unsubscribe_()
    this.release_()
  }

  /** @private */
  queueFlush_() {
    if (this.isFlushQueued_ || this.isStopped_) {
      return
    }
    this.isFlushQueued_ = true
    queueMicrotask(() => {
      this.isFlushQueued_ = false
      if (!this.isStopped_) {
        this.sync_()
      }
    })
  }

  /**
   * Build, apply and take out what the session's state says, then write what
   * the menu shows back into it. Exposed for the tests, which may also just
   * await a microtask.
   *
   * @private
   */
  sync_() {
    const {session} = this
    const state = session.state
    const machinery = session.host?.display ?? null
    const view = session.host?.displayView ?? null
    const model = state.get('model') ?? null
    const isShown = machinery !== null && !session.isClosed && session.isActive() &&
      model !== null && !this.freedModels_.has(model)
    const overrides = Object.values(state.get('displayOverrides') ?? {})

    this.syncResidency_(machinery, isShown ? model : null)
    this.syncMotion_(machinery, view?.viewer ?? null)
    this.syncSelection_(machinery, model, overrides)
    this.syncOverrides_(machinery, overrides)
    this.syncGrid_(machinery, isShown ? model : null)
    this.syncOverlay_(machinery, isShown ? model : null, view, overrides)
    this.writeBack_(model)
  }

  /**
   * @param {object|null} machinery the viewer's code (null only with no model)
   * @param {object|null} model the model to keep a controller for, or null
   * @private
   */
  syncResidency_(machinery, model) {
    if (this.residency_ !== null && this.residency_.model !== model) {
      this.release_()
    }
    if (model === null || this.residency_ !== null) {
      return
    }
    const built = machinery.makeResidency(model, {
      getCamera: () => this.camera_(),
      getSelectionCenter: () => this.selectionCenter_,
    })
    this.residency_ = {model, controller: built.instanceCount > 0 ? built : null, built}
  }

  /**
   * The camera-motion driver (B3), over the controller and the viewer it
   * was built for; rebuilt, and its overlay dropped, when either changes.
   *
   * @param {object|null} machinery
   * @param {object|null} viewer
   * @private
   */
  syncMotion_(machinery, viewer) {
    const controller = this.residency_?.controller ?? null
    const isWanted = controller !== null && viewer !== null && machinery?.isMotionOn() === true
    const held = this.motion_
    if (held !== null && (!isWanted || held.controller !== controller || held.viewer !== viewer)) {
      held.driver?.dispose()
      this.motion_ = null
      this.autoPercent_ = null
      this.appliedMotion_ = null
    }
    if (!isWanted || this.motion_ !== null) {
      return
    }
    const driver = machinery.makeMotionDriver(controller, viewer, {
      onGestureEnd: (percent) => {
        if (this.motion_?.driver === driver) {
          this.autoPercent_ = percent
          this.session.writeState({motionAutoPercent: percent})
        }
      },
    })
    this.motion_ = {controller, viewer, driver}
  }

  /**
   * Both residency layers re-rank on every selection change, deselect
   * included (no selection falls back to occupancy ordering): at rest by
   * re-applying when the at-rest metric is DISTANCE, and in motion by
   * dropping the prepared DISTANCE ordering and building it again in idle
   * time (#2130). Also on a new controller, driver or metric, as the
   * effect it replaced did.
   *
   * @param {object|null} machinery
   * @param {object|null} model
   * @param {Array<object>} overrides
   * @private
   */
  syncSelection_(machinery, model, overrides) {
    const controller = this.residency_?.controller ?? null
    if (controller === null) {
      this.appliedSelection_ = null
      this.selectionCenter_ = null
      return
    }
    const selected = this.session.state.get('selectedElement') ?? null
    const metric = machinery.resolve(model, overrides).residency.metric
    const driver = this.motion_?.driver ?? null
    const last = this.appliedSelection_
    if (last !== null && last.controller === controller && last.selected === selected &&
        last.metric === metric && last.driver === driver) {
      return
    }
    this.appliedSelection_ = {controller, selected, metric, driver}
    // Lazily from the controller's own instance table: the first instance of
    // the selected id.
    this.selectionCenter_ = null
    const expressID = selected?.expressID
    if (expressID !== undefined && expressID !== null) {
      const match = controller.instances.find((entry) => entry.expressID === Number(expressID))
      this.selectionCenter_ = match ? match.center : null
    }
    if (metric === machinery.distanceMetric) {
      controller.apply()
    }
    controller.selectionChanged()
    driver?.schedulePrepare()
  }

  /**
   * The residency halves of the overrides, onto the controller and the
   * driver. A link's residency, seeded before either exists, lands the
   * moment they are built; a later change on the next flush. Each applier
   * no-ops when nothing moved.
   *
   * @param {object|null} machinery
   * @param {Array<object>} overrides
   * @private
   */
  syncOverrides_(machinery, overrides) {
    const controller = this.residency_?.controller ?? null
    const driver = this.motion_?.driver ?? null
    const stack = this.session.state.get('displayOverrides')
    if (controller !== null && (this.appliedResidency_?.controller !== controller ||
        this.appliedResidency_?.stack !== stack || this.appliedResidency_?.driver !== driver)) {
      this.appliedResidency_ = {controller, stack, driver}
      machinery.applyResidency(controller, overrides)
      // An at-rest change drops the controller's prepared motion orderings.
      driver?.schedulePrepare()
    }
    if (driver !== null && (this.appliedMotion_?.driver !== driver || this.appliedMotion_?.stack !== stack)) {
      this.appliedMotion_ = {driver, stack}
      machinery.applyMotionResidency(driver, overrides)
    }
  }

  /**
   * The model's grid records (Share#2421): read from its engine once, when
   * the model is ready and the page idle, so never on the load's path, or at
   * once when the menu asked first (`readGridNow`). The read is what says
   * whether the model has a grid, so whether its switch is offered, so it
   * runs whether or not the grid is on.
   *
   * @param {object|null} machinery
   * @param {object|null} model the shown model, or null
   * @private
   */
  syncGrid_(machinery, model) {
    if (model === null || !machinery.canReadGrid(model)) {
      return
    }
    if (this.grid_?.model !== model) {
      this.grid_?.cancel?.()
      this.grid_ = {model, records: null, isReading: false, cancel: null}
    }
    const grid = this.grid_
    if (grid.records !== null || grid.isReading) {
      return
    }
    const isNow = this.isGridWanted_
    const isScheduled = grid.cancel !== null
    if (!isNow && (isScheduled || this.session.state.get('isModelReady') !== true)) {
      return
    }
    // `isReading` is set only once the read has started; until then a read
    // waiting for idle time is `cancel`, so asking now (the Display menu
    // opening, readGridNow) cancels it and reads at once rather than leaving
    // the switch disabled until the idle timeout (Codex on #2635).
    const read = () => {
      grid.cancel = null
      grid.isReading = true
      return machinery.readGridAxes(model).then((records) => {
        if (this.grid_ === grid) {
          grid.records = records
          this.queueFlush_()
        }
      })
    }
    if (isNow) {
      grid.cancel?.()
      read()
    } else {
      grid.cancel = machinery.whenIdle(read)
    }
  }

  /**
   * The grid's lines in the viewer's scene while the grid axis is on and its
   * records are in; out when it turns off, or the records, viewer, colour or
   * model change.
   *
   * @param {object|null} machinery
   * @param {object|null} model the shown model, or null
   * @param {object|null} view the host's display view
   * @param {Array<object>} overrides
   * @private
   */
  syncOverlay_(machinery, model, view, overrides) {
    const records = model !== null && this.grid_?.model === model ? this.grid_.records : null
    const viewer = view?.viewer ?? null
    const color = view?.gridColor ?? null
    const isWanted = records !== null && viewer !== null && machinery.resolve(model, overrides).grid === true
    const held = this.overlay_
    if (held !== null && (!isWanted || held.model !== model || held.viewer !== viewer ||
        held.records !== records || held.color !== color)) {
      held.remove?.()
      this.overlay_ = null
    }
    if (isWanted && this.overlay_ === null) {
      this.overlay_ = {model, viewer, records, color, remove: machinery.showGrid(model, viewer, records, color)}
    }
  }

  /**
   * Write what the menu shows into the session's state, where it differs.
   *
   * @param {object|null} model
   * @private
   */
  writeBack_(model) {
    const state = this.session.state
    const now = {
      residencyController: this.residency_?.controller ?? null,
      motionResidencyDriver: this.motion_?.driver ?? null,
      motionAutoPercent: this.motion_ !== null ? this.autoPercent_ : null,
      gridAxes: model !== null && this.grid_?.model === model ? this.grid_.records : null,
    }
    const partial = {}
    for (const [key, value] of Object.entries(now)) {
      if (state.get(key) !== value) {
        partial[key] = value
      }
    }
    if (Object.keys(partial).length > 0) {
      this.session.writeState(partial)
    }
  }

  /**
   * Take the controller, the driver and the grid's lines out. Disposing the
   * controller shows every instance it hid again.
   *
   * @private
   */
  release_() {
    this.overlay_?.remove?.()
    this.overlay_ = null
    this.motion_?.driver?.dispose()
    this.motion_ = null
    this.autoPercent_ = null
    this.residency_?.built.dispose()
    this.residency_ = null
    this.appliedSelection_ = null
    this.appliedResidency_ = null
    this.appliedMotion_ = null
    this.selectionCenter_ = null
  }

  /**
   * The viewer's camera, for OCCUPANCY's ranking. A disposed viewer can
   * still be the page's until the next one is handed over; its `getCamera`
   * throws once its context is gone, which reads as "no camera" rather
   * than throwing out of a re-rank.
   *
   * @return {object|null}
   * @private
   */
  camera_() {
    try {
      return this.session.host?.displayView?.viewer?.context?.getCamera?.() ?? null
    } catch {
      return null
    }
  }
}


// The fields the upkeep is derived from. Its own write-backs are watched
// too, so one the projection reset (a forget) is written again.
const WATCHED = ['model', 'isModelReady', 'displayOverrides', 'selectedElement',
  'residencyController', 'motionResidencyDriver', 'motionAutoPercent', 'gridAxes']
