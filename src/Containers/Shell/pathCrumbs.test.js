import {
  SOURCE_DRIVE,
  SOURCE_GITHUB,
  SOURCE_HOSTED,
  SOURCE_LOCAL,
  SOURCE_URL,
  elementCrumb,
  formatOf,
  modelCrumb,
  pathCrumbs,
  sourceOf,
} from './pathCrumbs'


const MODEL_ROUTE = '/share/v/p/index.ifc'
const TOGETHER = {expressID: 396, type: 'IFCBUILDINGELEMENTPROXY', Name: {value: 'Together'}}
const ANONYMOUS_WALL = {expressID: 1234, type: 'IFCWALLSTANDARDCASE'}


describe('pathCrumbs', () => {
  beforeEach(() => {
    localStorage.clear()
  })


  it('names the model by its file name, or the name the loader read', () => {
    expect(modelCrumb(MODEL_ROUTE, null)).toEqual({key: 'model', label: 'index.ifc', tip: 'index.ifc'})
    expect(modelCrumb(MODEL_ROUTE, {name: 'Bldrs'})).toEqual({key: 'model', label: 'Bldrs', tip: 'index.ifc'})
    expect(modelCrumb(null, {name: 'Bldrs'})).toBeNull()
  })

  it('names a named element by its name, with its type and id as the tip', () => {
    const crumb = elementCrumb({name: 'Bldrs'}, TOGETHER)
    expect(crumb.label).toBe('Together')
    expect(crumb.tip).toBe('Element (generic proxy): 396')
  })

  it('names an anonymous element by its prettified type and id', () => {
    const crumb = elementCrumb({name: 'Bldrs'}, ANONYMOUS_WALL)
    expect(crumb.label).toBe(crumb.tip)
    // Prettified, not the raw upper-case IFC type.
    expect(crumb.label).toMatch(/^Wall.*: 1234$/)
  })

  it('has no element crumb without a selection, and none off a model route', () => {
    expect(elementCrumb({name: 'Bldrs'}, null)).toBeNull()
    expect(pathCrumbs({pathname: MODEL_ROUTE, model: null, selectedElement: null}).crumbs.map((c) => c.key))
      .toEqual(['model'])
    expect(pathCrumbs({pathname: '/share/about', model: null, selectedElement: TOGETHER}).crumbs).toEqual([])
  })

  it('names the model, not the element, on an element route, and puts the element last', () => {
    const {modelPath, crumbs} = pathCrumbs({
      pathname: `${MODEL_ROUTE}/89/112/139/154/396`,
      model: {name: 'Bldrs'},
      selectedElement: TOGETHER,
    })
    expect(modelPath).toBe(MODEL_ROUTE)
    expect(crumbs.map((c) => [c.key, c.label])).toEqual([['model', 'Bldrs'], ['element', 'Together']])
  })

  it('leads with the project only when given the projects it is filed in', () => {
    const workspaceProjects = [{name: 'Maple Street', models: [{path: MODEL_ROUTE}]}]
    const args = {pathname: MODEL_ROUTE, model: null, selectedElement: null}
    expect(pathCrumbs({...args, workspaceProjects}).crumbs[0]).toEqual({key: 'project', label: 'Maple Street', tip: 'Project'})
    expect(pathCrumbs(args).crumbs[0].key).toBe('model')
  })
})


describe('sourceOf', () => {
  it('tells a GitHub model, with its repo and branch', () => {
    const source = sourceOf({kind: 'provider', provider: 'github', org: 'bldrs-ai', repo: 'test-models', branch: 'main'})
    expect(source.kind).toBe(SOURCE_GITHUB)
    expect(source.label).toBe('github')
    expect(source.tip).toContain('bldrs-ai/test-models at main')
  })

  it('tells a local file, and says how to keep versions', () => {
    const source = sourceOf({kind: 'file', isUploadedFile: true, filepath: '/x.ifc'})
    expect(source.kind).toBe(SOURCE_LOCAL)
    expect(source.tip).toContain('Save to GitHub to keep versions')
  })

  it('tells a hosted file from a local one', () => {
    expect(sourceOf({kind: 'file', isUploadedFile: false, filepath: '/index.ifc'}).kind).toBe(SOURCE_HOSTED)
  })

  it('names Drive and URL sources', () => {
    expect(sourceOf({kind: 'provider', provider: 'google', fileId: 'f'}).kind).toBe(SOURCE_DRIVE)
    const url = sourceOf({kind: 'url', downloadUrl: new URL('https://example.com/a/b.ifc')})
    expect(url.kind).toBe(SOURCE_URL)
    expect(url.tip).toBe('Source: example.com')
  })

  it('has nothing to say before a route', () => {
    expect(sourceOf(null)).toBeNull()
  })
})


describe('formatOf', () => {
  it('reads the route\'s extension, over model.type (a GLB cache hit of an IFC says glb)', () => {
    expect(formatOf({filepath: '/index.ifc'}, {type: 'glb'})).toBe('IFC')
    expect(formatOf({filepath: '/a/part.STEP'}, null)).toBe('STEP')
    expect(formatOf({filepath: '/m.glb.gz'}, null)).toBe('GLB')
  })

  it('falls back to model.type without an extension, or for a zip', () => {
    const drive = {kind: 'provider', provider: 'google', downloadUrl: new URL('https://www.googleapis.com/drive/v3/files/x')}
    expect(formatOf(drive, {type: 'ifc'})).toBe('IFC')
    expect(formatOf({filepath: '/box.ifc.zip'}, {type: 'ifc'})).toBe('IFC')
    expect(formatOf({filepath: '/box.zip'}, null)).toBeNull()
    expect(formatOf(null, null)).toBeNull()
  })

  it('does not read a format out of a path whose last segment has no dot', () => {
    const drive = {kind: 'provider', provider: 'google', downloadUrl: new URL('https://x.test/drive/v3/files/1aBobjXq')}
    expect(formatOf(drive, {type: 'ifc'})).toBe('IFC')
    const url = {kind: 'url', downloadUrl: new URL('https://x.test/models/objects')}
    expect(formatOf(url, {type: 'step'})).toBe('STEP')
    expect(formatOf(url, null)).toBeNull()
  })

  it('falls back to model.type for an .ifczip, as for a .zip', () => {
    expect(formatOf({filepath: '/box.ifczip'}, {type: 'ifc'})).toBe('IFC')
    expect(formatOf({filepath: '/box.ifczip'}, null)).toBeNull()
  })
})
