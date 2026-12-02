import {ARMS, defineArm, definedArmConflict} from './arms.mjs'


// `--arm name=base+flag+…` (README.md §"Arms"): an A/B of a flag that is not
// a source mode, run without editing arms.mjs (open-t200 slice 2e had to).
describe('bench/sourceModes/arms#defineArm', () => {
  afterEach(() => {
    for (const name of ['perOpen', 'perOpenMain']) {
      delete ARMS[name]
    }
  })

  it('takes the base arm\'s expect and adds its flags after the base\'s', () => {
    expect(defineArm('perOpen=policyDefault+disableSingleViewer')).toBe('perOpen')
    expect(ARMS.perOpen.features).toEqual(['disableSingleViewer'])
    expect(ARMS.perOpen.expect).toEqual(ARMS.policyDefault.expect)
    expect(defineArm('perOpenMain=mainThread+disableSingleViewer+disableLook')).toBe('perOpenMain')
    expect(ARMS.perOpenMain.features).toEqual(['disableEngineWorker', 'disableSingleViewer', 'disableLook'])
    expect(ARMS.perOpenMain.expect).toEqual({mainThread: true})
    // The base is untouched.
    expect(ARMS.mainThread.features).toEqual(['disableEngineWorker'])
  })

  it('defining the same arm again, as each round\'s child does, is a no-op', () => {
    defineArm('perOpen=policyDefault+disableSingleViewer')
    expect(() => defineArm('perOpen=policyDefault+disableSingleViewer')).not.toThrow()
    expect(ARMS.perOpen.features).toEqual(['disableSingleViewer'])
  })

  it('refuses a malformed definition, an unknown base, and a name already taken', () => {
    expect(() => defineArm('perOpen=policyDefault')).toThrow(/expected name=base\+flag/)
    expect(() => defineArm('perOpen')).toThrow(/expected/)
    expect(() => defineArm('perOpen=nope+disableSingleViewer')).toThrow(/unknown base arm nope/)
    expect(() => defineArm('buffered=policyDefault+disableSingleViewer')).toThrow(/already an arm/)
    expect(() => defineArm('perOpen=policyDefault+a,b')).toThrow(/expected/)
  })

  // Resume keys a trial by arm name: the same name over other flags would
  // skip rounds recorded under the old ones (Opus review of #2438).
  it('refuses to resume a command-line arm into an output that holds it with other flags', () => {
    defineArm('perOpen=policyDefault+disableSingleViewer')
    expect(definedArmConflict([{arm: 'perOpen', features: ['disableSingleViewer']}], ['perOpen'])).toBeNull()
    expect(definedArmConflict([{arm: 'perOpen', features: ['disableLook']}], ['policyDefault', 'perOpen']))
      .toMatch(/already holds perOpen with \?feature=disableLook/)
    // A built-in arm's older records carry the flags it had then.
    expect(definedArmConflict([{arm: 'heldBuffer', features: ['engineHeldBufferOpen']}], ['heldBuffer'])).toBeNull()
  })
})
