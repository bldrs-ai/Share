import fs from 'fs'
import path from 'path'
import modelIdentity from './modelIdentity'
import modelKeyOfPath, {MODEL_ROUTES} from './modelKeyOfPath'
import {LOCAL_ONLY_ROUTE} from './localOnly'
import {handleRoute} from './routes'
import type {RouteParams} from './routes'


describe('routes/modelKeyOfPath', () => {
  const DRIVE_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz'

  /**
   * @param pathPrefix the route's prefix, as ShareRoutes.jsx hands it to Share
   * @param params the route's params, as React Router gives them
   * @return the key Share.jsx's parse and CadView give the model
   */
  function viewKey(pathPrefix: string, params: RouteParams): string {
    const route = handleRoute(pathPrefix, params)
    if (route === null) {
      throw new Error(`no route for ${pathPrefix}`)
    }
    return modelIdentity(route)
  }

  it('knows every model route ShareRoutes.jsx mounts, so a new one is not skipped by Remove', () => {
    // A route mounted there and missing here opens a model whose drawer
    // Remove never closes it: nothing fails, so this is the tripwire.
    const source = fs.readFileSync(path.join(__dirname, '..', 'ShareRoutes.jsx'), 'utf8')
    const mounted = [...source.matchAll(/path=\{?[`'](v\/[^`']+)[`']\}?/g)]
      .map((match) => match[1].replace('${LOCAL_ONLY_ROUTE}', LOCAL_ONLY_ROUTE))
    expect(mounted.length).toBeGreaterThan(0)
    expect([...mounted].sort()).toEqual(MODEL_ROUTES.map((route) => route.pattern).sort())
  })

  it('gives the key the view keys the session by, for each model route', () => {
    // As Share.jsx parses them: the route's own prefix and params.
    expect(modelKeyOfPath('/share/v/gh/o/r/main/dir/file.ifc')).toBe(
      viewKey('/share/v/gh', {'org': 'o', 'repo': 'r', 'branch': 'main', '*': 'dir/file.ifc'}))
    expect(modelKeyOfPath('/share/v/p/index.ifc')).toBe(
      viewKey('/share/v/p', {'*': 'index.ifc'}))
    expect(modelKeyOfPath(`/share/v/g/${DRIVE_ID}`)).toBe(
      viewKey('/share/v/g', {'*': DRIVE_ID}))
    expect(modelKeyOfPath('/share/v/local-only/12345678-1234-4abc-9def-123456789abc.ifc')).toBe(
      viewKey('/share/v/local-only', {'*': '12345678-1234-4abc-9def-123456789abc.ifc'}))
  })

  it('gives one key to a Drive file by its id and by its URL', () => {
    expect(modelKeyOfPath(`/share/v/g/https://drive.google.com/file/d/${DRIVE_ID}/view`))
      .toBe(modelKeyOfPath(`/share/v/g/${DRIVE_ID}`))
  })

  it('tells two GitHub files apart, and keeps a selection on the model\'s key', () => {
    expect(modelKeyOfPath('/share/v/gh/o/r/main/a.ifc')).not.toBe(modelKeyOfPath('/share/v/gh/o/r/main/b.ifc'))
    expect(modelKeyOfPath('/share/v/gh/o/r/main/a.ifc/88/111')).toBe(modelKeyOfPath('/share/v/gh/o/r/main/a.ifc'))
  })

  it('reads the install prefix as BaseRoutes does', () => {
    expect(modelKeyOfPath('/Share/share/v/gh/o/r/main/a.ifc')).toBe(modelKeyOfPath('/share/v/gh/o/r/main/a.ifc'))
  })

  it('is null for a path that names no model the view opens', () => {
    expect(modelKeyOfPath('/share/about')).toBeNull()
    expect(modelKeyOfPath('/share/v/x/a.ifc')).toBeNull()
    expect(modelKeyOfPath('/share/v/p/notes.txt')).toBeNull()
    expect(modelKeyOfPath('/share/v/g/short')).toBeNull()
  })
})
