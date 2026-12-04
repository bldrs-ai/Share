import fs from 'fs'
import path from 'path'


/**
 * Static guard for open-t200 slice 3b-ii (codex on #2446, round 2): every
 * view run CadView starts goes through `LoadJob#runView`, which closes a
 * session kept in the background whose run ended with no model loaded
 * (session/modelSession.js). A run started any other way (the rejoin's
 * fallback once did) left such a session LOADING, its lease and a partial
 * scene held, and offered as rejoinable. The unit half is
 * ModelSessionHost.test.js "a view run that ends with no model loaded…".
 *
 * Every mention of `onViewerInternal` in CadView.jsx's code, comments
 * stripped, is its definition or on a line that hands it to `runView`.
 */
describe('Containers/CadView view runs', () => {
  it('starts every view run through LoadJob#runView', () => {
    const source = fs.readFileSync(path.join(__dirname, 'CadView.jsx'), 'utf8')
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((line) => line.replace(/\/\/.*$/, ''))
    const uses = code.filter((line) => /\bonViewerInternal\b/.test(line))
    const strays = uses.filter((line) => !/function onViewerInternal\(/.test(line) && !/\.runView\(/.test(line))
    // Non-vacuity: the definition and both starts (a new run, a rejoin's
    // fallback) are seen.
    expect(uses.length).toBeGreaterThanOrEqual(3)
    expect(strays).toEqual([])
  })
})
