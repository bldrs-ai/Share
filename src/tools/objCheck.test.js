import fs from 'fs'
import {checkObjText} from './objCheck'


const BLOCK = fs.readFileSync('src/tests/fixtures/createFromText/block.obj', 'utf8')
// block.obj is `o`, 8 `v`, then 6 `f`: line 11 sits between its faces, after every vertex
const AMONG_FACES = 11
const AMONG_VERTICES = 3


describe('tools/objCheck', () => {
  it('passes the block fixture, counting what it holds', () => {
    expect(checkObjText(BLOCK)).toEqual({ok: true, vertices: 8, faces: 6, objects: 1})
  })

  it('accepts what OBJLoader reads or ignores: textures, normals, groups, materials, negative indices', () => {
    const text = [
      'mtllib parts.mtl', 'o Tri', 'g side', 'usemtl steel', 's off',
      'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'vt 0 0', 'vn 0 0 1',
      'f 1/1/1 2/1/1 3/1/1', 'f -3//1 -2//1 -1//1',
    ].join('\r\n')
    expect(checkObjText(text)).toEqual(expect.objectContaining({ok: true, vertices: 3, faces: 2}))
  })

  it.each([
    ['a vertex with two coordinates', 'v 1 2', AMONG_VERTICES, /"v" needs three numbers/],
    ['a face index past the vertices', 'f 1 2 9', AMONG_FACES, /points at v 9, but 8 v are defined above it/],
    ['a zero index', 'f 0 1 2', AMONG_FACES, /points at v 0/],
    ['a texture index with no vt', 'f 1/1 2/1 3/1', AMONG_FACES, /points at vt 1, but 0 vt are defined/],
    ['a face with two references', 'f 1 2', AMONG_FACES, /at least three vertex references/],
    ['an unknown statement', 'box 40 20 10', AMONG_FACES, /unknown statement "box"/],
  ])('refuses %s, naming its line', (_, line, at, message) => {
    const lines = BLOCK.split('\n')
    lines.splice(at - 1, 0, line)
    const result = checkObjText(lines.join('\n'))
    expect(result).toEqual(expect.objectContaining({ok: false, line: at, excerpt: line}))
    expect(result.message).toMatch(message)
  })

  it('refuses text with no faces', () => {
    expect(checkObjText('o Points\nv 0 0 0\nv 1 0 0\nv 0 1 0\n')).toEqual({ok: false,
      message: 'a mesh needs at least 3 vertices and 1 face; this has 3 and 0'})
  })
})
