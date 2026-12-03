import {forgetKeptReads, keepAnswer, keptRead, keptReadKey} from './keptReads'


describe('net/github/keptReads', () => {
  const q = (over = {}) => keptReadKey({owner: 'Org', repo: 'Repo', route: 'commits', args: {path: 'a.ifc'}, ...over})

  it('asks once for concurrent and later asks, and hands every asker the same answer', async () => {
    const ask = jest.fn(() => Promise.resolve(['answer']))
    const [a, b] = await Promise.all([keptRead(q(), ask), keptRead(q(), ask)])
    const c = await keptRead(q(), ask)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    expect(c).toBe(a)
  })

  it('keys by question: owner and repo case-insensitively, args in any order, empty args dropped', () => {
    expect(q({owner: 'org', repo: 'REPO'}).key).toBe(q().key)
    expect(q({args: {sha: 'main', path: 'a.ifc'}}).key).toBe(q({args: {path: 'a.ifc', sha: 'main'}}).key)
    expect(q({args: {path: 'a.ifc', ref: ''}}).key).toBe(q().key)
    expect(q({args: {path: 'b.ifc'}}).key).not.toBe(q().key)
    expect(q({route: 'contents'}).key).not.toBe(q().key)
    // Who asks decides what GitHub answers (a private repository is a 404 to
    // a signed-out caller), so a token is its own question.
    expect(q({accessToken: 't'}).key).not.toBe(q().key)
  })

  it('does not keep a failure, so the next ask goes to GitHub', async () => {
    const ask = jest.fn()
      .mockImplementationOnce(() => Promise.reject(new Error('offline')))
      .mockImplementationOnce(() => Promise.resolve('ok'))
    await expect(keptRead(q(), ask)).rejects.toThrow('offline')
    await expect(keptRead(q(), ask)).resolves.toBe('ok')
    await expect(keptRead(q(), ask)).resolves.toBe('ok')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('a failed ask does not drop the answer a later ask kept', async () => {
    let fail
    const first = keptRead(q(), () => new Promise((_, reject) => {
      fail = reject
    }))
    forgetKeptReads('org', 'repo', ['commits'])
    keepAnswer(q(), 'fresh')
    fail(new Error('late failure'))
    await expect(first).rejects.toThrow('late failure')
    const ask = jest.fn()
    await expect(keptRead(q(), ask)).resolves.toBe('fresh')
    expect(ask).not.toHaveBeenCalled()
  })

  it('keepAnswer replaces what is kept', async () => {
    await keptRead(q(), () => Promise.resolve('old'))
    keepAnswer(q(), 'new')
    expect(await keptRead(q(), jest.fn())).toBe('new')
  })

  it('a write forgets its family in its repository, for every token, and nothing else', async () => {
    const issues = (over = {}) => q({route: 'issues', args: {}, ...over})
    const comments = q({route: 'issues/{issueNumber}/comments', args: {issueNumber: 1}})
    const otherRepo = q({repo: 'other', route: 'issues', args: {}})
    for (const key of [q(), issues(), issues({accessToken: 't'}), comments, otherRepo]) {
      await keptRead(key, () => Promise.resolve('kept'))
    }
    forgetKeptReads('ORG', 'repo', ['issues/comments/{commentId}'])
    const ask = jest.fn(() => Promise.resolve('asked'))
    expect(await keptRead(issues(), ask)).toBe('asked')
    expect(await keptRead(issues({accessToken: 't'}), ask)).toBe('asked')
    expect(await keptRead(comments, ask)).toBe('asked')
    expect(await keptRead(q(), ask)).toBe('kept')
    expect(await keptRead(otherRepo, ask)).toBe('kept')
    expect(ask).toHaveBeenCalledTimes(3)
  })
})
