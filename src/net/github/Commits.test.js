import * as Octokit from './OctokitExport'
import {getCommitsForFile, getLatestCommitForFile} from './Commits'
import {commitFile} from './Files'


const SHA1 = 'testsha1testsha1testsha1testsha1testsha1'
const DATE1 = new Date('2022-09-22T10:30:27Z').getTime()


describe('net/github/Commits', () => {
  beforeEach(() => {
    Octokit.initializeOctoKitUnauthenticated() // Default to unauthenticated initialization
  })

  it('gets the latest commit for a file on a ref', async () => {
    const result = await getLatestCommitForFile({orgName: 'testowner', name: 'testrepo'}, 'model.ifc', 'main', '')
    expect(result).toEqual({hash: SHA1, date: DATE1})
  })

  it('rejects when GitHub fails', async () => {
    await expect(getLatestCommitForFile({orgName: 'failurecaseowner', name: 'failurecaserepo'}, 'model.ifc', 'main', ''))
      .rejects
      .toThrow('Unknown error: {"sha":"error"}')
  })

  it('is null for a file with no commits', async () => {
    expect(await getLatestCommitForFile({orgName: 'nonexistentowner', name: 'nonexistentrepo'}, 'model.ifc', 'main', ''))
      .toBeNull()
  })

  describe('Unauthenticated initialization', () => {
    it('reads from the anonymous host', async () => {
      const result = await getLatestCommitForFile({orgName: 'unauthedcaseowner', name: 'unauthedcaserepo'}, 'm.ifc', 'main')
      expect(result.hash).toEqual(SHA1)
    })
  })

  describe('Authenticated initialization', () => {
    beforeEach(() => {
      Octokit.initializeOctoKitAuthenticated()
    })

    afterEach(() => {
      Octokit.initializeOctoKitUnauthenticated()
    })

    it('reads from the authenticated host', async () => {
      const result = await getLatestCommitForFile({orgName: 'authedcaseowner', name: 'authedcaserepo'}, 'm.ifc', 'main')
      expect(result.hash).toEqual(SHA1)
    })
  })

  // net/github/keptReads.js: the loader's ask (OPFS entry name), the
  // recents' last-modified ask and every later open's are one request.
  describe('kept for the page', () => {
    const repository = {orgName: 'bldrs-ai', name: 'test-models'}
    // Counted at fetch, under Octokit: a spy on octokit.request would drop
    // the helpers Octokit's plugins read off it.
    let fetchSpy
    const request = {
      get mock() {
        return {calls: fetchSpy.mock.calls.filter(([url]) => String(url?.url ?? url).includes('/repos/'))}
      },
    }

    beforeEach(() => {
      fetchSpy = jest.spyOn(globalThis, 'fetch')
    })

    afterEach(() => {
      fetchSpy.mockRestore()
    })

    it('asks GitHub once for concurrent and later asks of the same file and ref', async () => {
      const asks = await Promise.all([
        getLatestCommitForFile(repository, 'ifc/misc/box.ifc', 'main', ''),
        // The same question with a leading slash, as some callers spell it.
        getLatestCommitForFile(repository, '/ifc/misc/box.ifc', 'main', ''),
      ])
      const later = await getLatestCommitForFile(repository, 'ifc/misc/box.ifc', 'main', '')
      expect(request.mock.calls).toHaveLength(1)
      expect(asks).toEqual([later, later])
    })

    it('asks again for another ref, another file, another caller, or the default branch', async () => {
      await getLatestCommitForFile(repository, 'ifc/misc/box.ifc', 'main', '')
      await getLatestCommitForFile(repository, 'ifc/misc/box.ifc', SHA1, '')
      await getLatestCommitForFile(repository, 'step/gear.step', 'main', '')
      await getLatestCommitForFile(repository, 'ifc/misc/box.ifc', 'main', 'a-token')
      await getCommitsForFile(repository, 'ifc/misc/box.ifc', '')
      expect(request.mock.calls).toHaveLength(5)
    })

    it('does not keep a failure', async () => {
      const failing = {orgName: 'failurecaseowner', name: 'failurecaserepo'}
      await expect(getLatestCommitForFile(failing, 'model.ifc', 'main', '')).rejects.toThrow()
      await expect(getLatestCommitForFile(failing, 'model.ifc', 'main', '')).rejects.toThrow()
      expect(request.mock.calls).toHaveLength(2)
    })

    it('a commit forgets the repository\'s contents and commits', async () => {
      await getLatestCommitForFile(repository, 'ifc/misc/box.ifc', 'main', '')
      expect(request.mock.calls).toHaveLength(1)
      // Whether the write succeeds against the mock doesn't matter: the
      // kept answers are forgotten either way.
      await commitFile('bldrs-ai', 'test-models', 'ifc/misc/box.ifc', new Blob(['x']), 'msg', 'main', 'a-token')
        .catch(() => {})
      const writes = request.mock.calls.length
      await getLatestCommitForFile(repository, 'ifc/misc/box.ifc', 'main', '')
      expect(request.mock.calls).toHaveLength(writes + 1)
    })
  })
})
