import modelIdentity from './modelIdentity'
import {processExternalUrl, processFile} from './routes'
import processGithubParams from './github'
import {modelPathFromPathname} from '../workspace/modelPath'


/**
 * @param result a route result that must have parsed
 * @return it, non-null
 */
function parsed<T>(result: T | null): T {
  if (result === null) {
    throw new Error('route did not parse')
  }
  return result
}


describe('routes/modelIdentity', () => {
  const origin = new URL('https://bldrs.ai/share/v/u')

  it('tells apart generic URL models, which have no gitpath or filepath', () => {
    const a = parsed(processExternalUrl(origin, 'https://example.com/a.obj'))
    const b = parsed(processExternalUrl(origin, 'https://example.com/b.obj'))
    expect(modelIdentity(a)).toBe('https://example.com/a.obj')
    expect(modelIdentity(a)).not.toBe(modelIdentity(b))
  })

  it('tells apart Google Drive models by file id', () => {
    const a = parsed(processExternalUrl(origin, 'https://drive.google.com/file/d/AAA/view'))
    const b = parsed(processExternalUrl(origin, 'https://drive.google.com/file/d/BBB/view'))
    expect(modelIdentity(a)).not.toBe(modelIdentity(b))
    expect(modelIdentity(a)).toContain('AAA')
  })

  it('uses the GitHub file for GitHub models', () => {
    const r = processGithubParams(new URL('https://bldrs.ai/share/v/gh'), 'adf/PM.adf',
      {'org': 'bldrs-ai', 'repo': 'test-models', 'branch': 'main', '*': 'adf/PM.adf'})
    expect(modelIdentity(r)).toBe('https://github.com/bldrs-ai/test-models/main/adf/PM.adf')
  })

  it('uses the served path for local and uploaded files', () => {
    const r = processFile(new URL('https://bldrs.ai/share/v/p'), '/index.ifc')
    expect(modelIdentity(r)).toBe('https://bldrs.ai/index.ifc')
  })

  it('falls back to the path fields for a bare model path', () => {
    expect(modelIdentity({filepath: '/index.ifc'}, '/')).toBe('//index.ifc')
    expect(modelIdentity({gitpath: 'https://github.com/o/r/b/f.ifc'})).toBe('https://github.com/o/r/b/f.ifc')
  })
})


/**
 * The tripwire (design/tracks/open-t200/layering.md §4.5a; slice 3a): the
 * page's model sessions are keyed by `modelIdentity`, and a selection appends
 * element segments to the route, so a selection must never mint a key of its
 * own, a phantom model (the drawer bug `workspace/modelPath.ts` describes).
 * Each leg is checked on the route with the segments, as the app parses it,
 * and on the route `modelPathFromPathname` gives back, as CadView records it.
 */
describe('routes/modelIdentity: a selection keeps the model\'s key', () => {
  const ORIGIN = 'https://bldrs.ai'
  const SELECTION = '/88/111/199961'

  /**
   * The app's parse of a `/share/v/gh/…` pathname (routes/github.ts), as the
   * route's own params give it.
   *
   * @param pathname e.g. '/share/v/gh/o/r/main/file.ifc/88/111'
   * @return the route's key
   */
  function githubKey(pathname: string): string {
    const [org, repo, branch, ...rest] = pathname.replace('/share/v/gh/', '').split('/')
    const file = rest.join('/')
    return modelIdentity(processGithubParams(new URL(`${ORIGIN}${pathname}`), file,
      {'org': org, 'repo': repo, 'branch': branch, '*': file}))
  }

  /**
   * The app's parse of a file pathname (routes/routes.ts#processFile).
   *
   * @param routePrefix e.g. '/share/v/local-only'
   * @param file the file's path under it, with any segments
   * @return the route's key
   */
  function fileKey(routePrefix: string, file: string): string {
    return modelIdentity(processFile(new URL(`${ORIGIN}${routePrefix}/${file}`), `/${file}`))
  }

  it('on GitHub', () => {
    const route = '/share/v/gh/o/r/main/file.ifc'
    expect(githubKey(`${route}${SELECTION}`)).toBe(githubKey(route))
    expect(githubKey(modelPathFromPathname(`${route}${SELECTION}`))).toBe(githubKey(route))
  })

  it('for a local-only upload', () => {
    const upload = '12345678-1234-4abc-9def-123456789abc.ifc'
    const prefix = '/share/v/local-only'
    expect(fileKey(prefix, `${upload}${SELECTION}`)).toBe(fileKey(prefix, upload))
    expect(modelPathFromPathname(`${prefix}/${upload}${SELECTION}`)).toBe(`${prefix}/${upload}`)
    expect(fileKey(prefix, upload)).toBe(`${ORIGIN}/${upload}`)
  })

  it('for a bare filepath, whose segments only modelPathFromPathname strips', () => {
    expect(modelIdentity({filepath: modelPathFromPathname(`/index.ifc${SELECTION}`)}, '/share'))
      .toBe(modelIdentity({filepath: '/index.ifc'}, '/share'))
  })
})
