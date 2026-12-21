import {TOOLBENCH_SOURCES} from './toolbenches'
import {fetchToolbenchEntries, loadToolbenchApps} from './toolbenchActions'


const SOURCE = {id: 'bio-tools', base: 'https://bldrs-ai.github.io/bio-tools/'}
const XENOBOT = {id: 'xenobot', name: 'Xenobot', description: 'd', entry: 'index.html', bridge: 1, permissions: []}
const HTTP_OK = 200
const HTTP_NOT_FOUND = 404
const jsonResponse = (body, ok = true, status = HTTP_OK) => ({ok, status, json: () => Promise.resolve(body)})


describe('Apps/toolbenchActions', () => {
  let warn

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('lists the bio-tools toolbench, over https', () => {
    expect(TOOLBENCH_SOURCES.map((s) => s.id)).toContain('bio-tools')
    expect(TOOLBENCH_SOURCES.every((s) => s.base.startsWith('https://') && s.base.endsWith('/'))).toBe(true)
  })

  describe('fetchToolbenchEntries', () => {
    it('fetches <base>apps.json without credentials and maps it', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse([XENOBOT]))
      const entries = await fetchToolbenchEntries(SOURCE, fetchFn)
      expect(fetchFn).toHaveBeenCalledWith('https://bldrs-ai.github.io/bio-tools/apps.json', expect.objectContaining({credentials: 'omit'}))
      expect(entries.map((e) => e.action)).toEqual(['https://bldrs-ai.github.io/bio-tools/xenobot/index.html'])
    })

    it('returns [] and does not throw on a rejected fetch', async () => {
      expect(await fetchToolbenchEntries(SOURCE, jest.fn().mockRejectedValue(new Error('offline')))).toEqual([])
      expect(warn).toHaveBeenCalled()
    })

    it('returns [] on a non-OK answer', async () => {
      expect(await fetchToolbenchEntries(SOURCE, jest.fn().mockResolvedValue(jsonResponse(null, false, HTTP_NOT_FOUND)))).toEqual([])
    })

    it('returns [] when the body is not JSON', async () => {
      const bad = {ok: true, status: HTTP_OK, json: () => Promise.reject(new SyntaxError('bad json'))}
      expect(await fetchToolbenchEntries(SOURCE, jest.fn().mockResolvedValue(bad))).toEqual([])
    })

    it('skips invalid manifests and lists the rest', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse([{...XENOBOT, bridge: 7}, {...XENOBOT, id: 'ok', name: 'Ok'}]))
      expect((await fetchToolbenchEntries(SOURCE, fetchFn)).map((e) => e.appName)).toEqual(['Ok'])
    })
  })

  describe('loadToolbenchApps', () => {
    it('merges the sources in list order, one failing source omitted, built-in names qualified', async () => {
      const sources = [SOURCE, {id: 'down', base: 'https://down.example/'}, {id: 'aec', base: 'https://aec.example/'}]
      const fetchFn = jest.fn((url) => {
        if (url.startsWith('https://down.example')) {
          return Promise.reject(new Error('offline'))
        }
        const body = url.startsWith('https://aec.example') ? [{...XENOBOT, id: 'rail', name: 'ExampleApp'}] : [XENOBOT]
        return Promise.resolve(jsonResponse(body))
      })
      const setApps = jest.fn()
      await loadToolbenchApps({setApps, sources, fetchFn, builtIns: [{appName: 'ExampleApp'}]})
      expect(setApps).toHaveBeenCalledTimes(1)
      expect(setApps.mock.calls[0][0].map((e) => e.appName)).toEqual(['Xenobot', 'ExampleApp (aec)'])
    })

    it('does not set once cancelled', async () => {
      const setApps = jest.fn()
      await loadToolbenchApps({
        setApps, sources: [SOURCE], fetchFn: jest.fn().mockResolvedValue(jsonResponse([XENOBOT])),
        signal: {isCancelled: () => true},
      })
      expect(setApps).not.toHaveBeenCalled()
    })
  })
})
