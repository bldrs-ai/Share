/** @jest-environment node */ // eslint-disable-line jsdoc/check-tag-names
import fs from 'node:fs'
import path from 'node:path'
import {entryFree, modelEntryKey, setEntryGate} from './entryGate'


// The OPFS ordering contract (design/tracks/open-t200/layering.md §4.7):
// every write, rename or remove of an entry waits until no engine holds it.
// Enforced in one place, OPFS/utils.js's mutators, so this lists the module's
// exports and fails on a mutator that does not go through the gate, and on a
// new export nobody has classified.
describe('OPFS/entryGate', () => {
  afterEach(() => setEntryGate(null))

  it('resolves at once with no gate set, and asks the gate when one is', async () => {
    await expect(entryFree('o/r/main/m.ifc')).resolves.toBeUndefined()
    const gate = jest.fn(() => Promise.resolve())
    setEntryGate(gate)
    await entryFree('o/r/main/m.ifc')
    expect(gate).toHaveBeenCalledWith('o/r/main/m.ifc')
  })

  it('never rejects: a gate that fails lets the write go ahead, as before the gate', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => null)
    setEntryGate(() => Promise.reject(new Error('host gone')))
    await expect(entryFree('')).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('keys a model as the engine knows its entry: owner/repo/branch/path, every version', () => {
    expect(modelEntryKey('o', 'r', 'main', '/dir/m.ifc')).toBe('o/r/main/dir/m.ifc')
    expect('o/r/main/dir/m.ifc.0a1b2c'.startsWith(modelEntryKey('o', 'r', 'main', 'dir/m.ifc'))).toBe(true)
  })

  describe('OPFS/utils.js: every mutator waits at the gate', () => {
    const source = fs.readFileSync(path.join(__dirname, 'utils.js'), 'utf8')

    // Each export and why it is or is not gated. A new export fails until it
    // is placed here.
    const MUTATORS = [
      'writeSavedGithubModelOPFS', 'downloadToOPFS', 'writeBase64Model', 'downloadModel',
      'clearOPFSCache', 'deleteFileFromOPFS', 'deleteUploadFromOPFS',
    ]
    const NOT_MUTATORS = {
      getModelFromOPFS: 'read',
      doesFileExistInOPFS: 'read',
      readModelByPathFromOPFS: 'read',
      snapshotOPFS: 'read',
      doesUploadExistInOPFS: 'read',
      readUploadStartFromOPFS: 'read',
      checkOPFSAvailability: 'read',
      setUpGlobalDebugFunctions: 'installs console helpers',
      // Writes a GLB artifact's own entry, which no engine opens.
      writeGlbBytesToOPFS: 'writes an entry no engine holds',
      // Writes a new upload under a fresh `<uuid>.<ext>`, which no engine has
      // opened yet.
      saveDnDFileToOpfs: 'writes an entry no engine holds',
    }

    /**
     * @param {string} name
     * @return {string} the exported function's body, up to the next export
     */
    function bodyOf(name) {
      const start = source.search(new RegExp(`export (async )?function ${name}\\b`))
      expect(start).toBeGreaterThanOrEqual(0)
      const next = source.slice(start + 1).search(/\nexport /)
      return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next)
    }

    /**
     * @param {string} body
     * @return {boolean} whether it waits at the gate before posting
     */
    const isGated = (body) =>
      /gatedWorkerRequest\(|awaitTerminalWorkerEvent\(|await entryFree\(|makePromise\([\s\S]*,\s*modelEntryKey\(/.test(body)

    it('every export is classified', () => {
      const exported = [...source.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1]).sort()
      expect(exported).toEqual([...MUTATORS, ...Object.keys(NOT_MUTATORS)].sort())
    })

    it.each(MUTATORS)('%s awaits entryFree before it posts', (name) => {
      expect(isGated(bodyOf(name))).toBe(true)
    })

    it('the check fires on a mutator that posts straight to the worker', () => {
      expect(isGated('export function clearOPFSCache() {\n  return workerRequest((id) => opfsClearCache(id), cb)\n}'))
        .toBe(false)
    })
  })
})
