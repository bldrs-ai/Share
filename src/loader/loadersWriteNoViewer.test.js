import fs from 'fs'
import path from 'path'


// open-t200 slice 2d (review of #2437): with one viewer for the page the
// viewer outlives every model, so a load that writes onto it (a method, a
// field) leaves that write, and whatever its closure holds, for every later
// model. A PDB load's `viewer.getProperties` did: it kept the molecule's atoms
// reachable and answered for the next model. A load puts what it has on its
// model or its root instead (model/loadEvents.js). This scans the loader
// layer's sources for a direct assignment through a `viewer` reference: a
// tripwire for the shape that bit, not a proof. It does not see an alias
// (`ShareIfcLoader`'s `this._ifc.ifcLastError`, which is `viewer.IFC`'s and
// harmless: a failed load has no model), a mutation by call (`push`, `add`,
// `set`), a compound or bracket assignment, or a write spread over lines
// (review of #2437, round 2).
const LOADER_DIR = __dirname
const SOURCE = /\.(js|jsx|ts)$/
const NOT_SOURCE = /\.(test|spec)\.|fixture/
// `viewer.x = …` or `viewer.a.b = …` (or an unused-marked `_viewer`), not
// `==` / `===`.
const VIEWER_WRITE = /\b_*viewer\??\.[\w.?]+\s*=(?!=)/


/**
 * @param {string} dir
 * @param {Array<string>} out
 * @return {Array<string>} source files under `dir`
 */
function sources(dir, out = []) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      sources(full, out)
    } else if (SOURCE.test(entry.name) && !NOT_SOURCE.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}


describe('the loader layer writes nothing to the viewer', () => {
  it('finds the pattern it guards (the scan itself works)', () => {
    expect(VIEWER_WRITE.test('  viewer.getProperties = (id) => id')).toBe(true)
    expect(VIEWER_WRITE.test('  viewer.IFC.type = \'glb\'')).toBe(true)
    expect(VIEWER_WRITE.test('  _viewer.getProperties = (id) => id')).toBe(true)
    expect(VIEWER_WRITE.test('  if (viewer.IFC.type === \'glb\') {')).toBe(false)
  })

  it('has no assignment through a viewer reference in any loader source', () => {
    const writes = sources(LOADER_DIR).flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({line: line.trim(), at: `${path.relative(LOADER_DIR, file)}:${i + 1}`}))
      .filter(({line}) => !line.startsWith('//') && !line.startsWith('*') && VIEWER_WRITE.test(line))
      .map(({at, line}) => `${at} ${line}`))
    expect(writes).toEqual([])
  })
})
