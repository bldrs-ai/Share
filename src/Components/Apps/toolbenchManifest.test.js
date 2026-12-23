import {
  DEFAULT_APP_ICON,
  isCrossOriginApp,
  manifestToEntry,
  manifestsToEntries,
  namespaceCollisions,
} from './toolbenchManifest'
import {TOOLBENCH_SOURCES} from './toolbenches'


const SOURCE = {id: 'bio-tools', base: 'https://bldrs-ai.github.io/bio-tools/'}
const XENOBOT = {id: 'xenobot', name: 'Xenobot', description: 'Xenobot viewer', entry: 'index.html', bridge: 1, permissions: []}


describe('Apps/toolbenchManifest', () => {
  describe('manifestToEntry', () => {
    it('maps a valid manifest to a registry entry at base + id + entry', () => {
      expect(manifestToEntry(SOURCE, XENOBOT)).toEqual({
        id: 'xenobot',
        appName: 'Xenobot',
        description: 'Xenobot viewer',
        action: 'https://bldrs-ai.github.io/bio-tools/xenobot/index.html',
        icon: DEFAULT_APP_ICON,
        image: DEFAULT_APP_ICON,
        source: 'bio-tools',
        permissions: [],
        requested: [],
        bridge: 1,
      })
    })

    it('defaults entry to index.html', () => {
      const {entry, ...rest} = XENOBOT
      const mapped = manifestToEntry(SOURCE, rest)
      expect(entry).toBe('index.html')
      expect(mapped.action).toBe('https://bldrs-ai.github.io/bio-tools/xenobot/index.html')
    })

    it('grants nothing for asking: the manifest\'s permissions are only requested', () => {
      const mapped = manifestToEntry(SOURCE, {...XENOBOT, permissions: ['openModel']})
      expect(mapped.permissions).toEqual([])
      expect(mapped.requested).toEqual(['openModel'])
    })

    it('grants what Share\'s own source config names for that app id, and no other app', () => {
      const source = {...SOURCE, grants: {xenobot: ['openModel']}}
      expect(manifestToEntry(source, XENOBOT).permissions).toEqual(['openModel'])
      expect(manifestToEntry(source, {...XENOBOT, id: 'other'}).permissions).toEqual([])
      // A name every object inherits is not a grant.
      expect(manifestToEntry(source, {...XENOBOT, id: 'constructor'}).permissions).toEqual([])
    })

    it('resolves a manifest icon inside the app\'s folder', () => {
      expect(manifestToEntry(SOURCE, {...XENOBOT, icon: 'img/icon.svg'}).icon)
        .toBe('https://bldrs-ai.github.io/bio-tools/xenobot/img/icon.svg')
    })

    it.each([
      ['an unknown bridge version', {bridge: 2}],
      ['a missing bridge version', {bridge: undefined}],
      ['a string bridge version', {bridge: '1'}],
      ['an id with a path in it', {id: '../evil'}],
      ['an empty id', {id: ''}],
      ['a missing name', {name: undefined}],
      ['a blank name', {name: '   '}],
      ['a non-string description', {description: 5}],
      ['permissions that are not strings', {permissions: [1]}],
      ['permissions that are not a list', {permissions: 'openModel'}],
      ['an entry that escapes the folder', {entry: '../x.html'}],
      ['an entry on another origin', {entry: 'https://evil.example/x.html'}],
      ['a protocol-relative entry', {entry: '//evil.example/x.html'}],
      ['an entry with a query', {entry: 'index.html?x=1'}],
      ['an icon on another origin', {icon: 'https://evil.example/i.svg'}],
    ])('rejects %s', (_label, patch) => {
      expect(manifestToEntry(SOURCE, {...XENOBOT, ...patch})).toBeNull()
    })

    it.each([null, undefined, 'x', 5, [], [XENOBOT]])('rejects a non-object manifest: %p', (m) => {
      expect(manifestToEntry(SOURCE, m)).toBeNull()
    })

    it.each([
      ['http', 'http://bldrs-ai.github.io/bio-tools/'],
      ['no trailing slash', 'https://bldrs-ai.github.io/bio-tools'],
      ['not a URL', 'nope'],
      ['javascript', 'javascript:alert(1)/'],
    ])('rejects a source base that is not an https base (%s)', (_label, base) => {
      expect(manifestToEntry({id: 's', base}, XENOBOT)).toBeNull()
    })
  })


  describe('manifestsToEntries', () => {
    it('keeps the good manifests and counts the bad ones', () => {
      const result = manifestsToEntries(SOURCE, [XENOBOT, {...XENOBOT, id: 'b', bridge: 9}, null, {...XENOBOT, id: 'c', name: 'C'}])
      expect(result.entries.map((e) => e.appName)).toEqual(['Xenobot', 'C'])
      expect(result.rejected).toBe(2)
    })

    it.each([null, undefined, {}, 'x', 7])('does not throw on a document that is not a list: %p', (json) => {
      expect(manifestsToEntries(SOURCE, json)).toEqual({entries: [], rejected: 1})
    })
  })


  describe('namespaceCollisions', () => {
    const entry = (appName, source) => ({appName, source})

    it('leaves unique names alone', () => {
      const out = namespaceCollisions([{appName: 'ExampleApp'}], [entry('Xenobot', 'a')])
      expect(out.map((e) => e.appName)).toEqual(['Xenobot'])
    })

    it('drops a link id that is taken, so one link names one app', () => {
      const out = namespaceCollisions([{appName: 'Railing', id: 'railing'}], [
        {appName: 'Rail', id: 'railing', source: 'a'}, {appName: 'Xeno', id: 'xeno', source: 'a'},
      ])
      expect(out.map((e) => e.id)).toEqual([undefined, 'xeno'])
    })

    it('qualifies a name a built-in or an earlier toolbench already has', () => {
      const out = namespaceCollisions([{appName: 'ExampleApp'}], [
        entry('ExampleApp', 'a'), entry('Rail', 'a'), entry('Rail', 'b'),
      ])
      expect(out.map((e) => e.appName)).toEqual(['ExampleApp (a)', 'Rail', 'Rail (b)'])
    })

    it('drops an app whose qualified name collides too, so keys stay unique', () => {
      const out = namespaceCollisions([], [entry('X', 'a'), entry('X', 'a'), entry('X', 'a')])
      expect(out.map((e) => e.appName)).toEqual(['X', 'X (a)'])
    })
  })


  describe('isCrossOriginApp', () => {
    const ORIGIN = 'https://share.example'

    it('is false for a relative or same-origin action', () => {
      expect(isCrossOriginApp('/widgets/event-logger.html', ORIGIN)).toBe(false)
      expect(isCrossOriginApp('https://share.example/widgets/x.html', ORIGIN)).toBe(false)
    })

    it('is true for another origin, another port, another scheme and unusable URLs', () => {
      expect(isCrossOriginApp('https://bldrs-ai.github.io/bio-tools/x/', ORIGIN)).toBe(true)
      expect(isCrossOriginApp('https://share.example:8443/x', ORIGIN)).toBe(true)
      expect(isCrossOriginApp('http://share.example/x', ORIGIN)).toBe(true)
      expect(isCrossOriginApp('data:text/html,hi', ORIGIN)).toBe(true)
      expect(isCrossOriginApp('http://[bad', ORIGIN)).toBe(true)
    })
  })
})


describe('Apps/toolbenches', () => {
  it('grants no toolbench app anything today', () => {
    expect(TOOLBENCH_SOURCES.map(({id, grants}) => [id, grants])).toEqual([['bio-tools', {}]])
  })
})
