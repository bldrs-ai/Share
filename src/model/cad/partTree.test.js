/* eslint-disable no-magic-numbers */
import {MAX_PART_DEPTH, MAX_PART_NODES, partTreeError} from './partTree'


const box = {op: 'box', size: [10, 20, 5]}


describe('model/cad/partTree', () => {
  it('accepts a bracket: a plate with holes, its vertical edges rounded', () => {
    expect(partTreeError({
      op: 'fillet', radius: 2, edges: 'parallelZ',
      child: {op: 'subtract', children: [
        {op: 'box', size: [60, 40, 8]},
        {op: 'cylinder', radius: 4, height: 20, translate: [-20, 0, 0]},
        {op: 'cylinder', radius: 4, height: 20, translate: [20, 0, 0]},
      ]},
    })).toBeNull()
  })

  it('accepts every leaf, and the features with their defaults', () => {
    const leaves = [
      box,
      {op: 'cylinder', radius: 1, height: 2},
      {op: 'cone', bottomRadius: 2, topRadius: 0, height: 3},
      {op: 'sphere', radius: 1},
      {op: 'torus', majorRadius: 5, minorRadius: 1},
      {op: 'extrude', profile: {type: 'rectangle', xDim: 1, yDim: 2}, depth: 3},
      {op: 'extrude', profile: {type: 'circle', radius: 1}, depth: 3},
      {op: 'extrude', profile: {type: 'polygon', points: [[0, 0], [1, 0], [0, 1]]}, depth: 3},
      {op: 'revolve', points: [[0, 0], [2, 0], [2, 5], [0, 5]], angle: 180},
      {op: 'fillet', radius: 1, child: box},
      {op: 'chamfer', length: 1, edges: 'top', child: box},
      {op: 'shell', thickness: 1, open: 'top', child: box},
      {op: 'shell', thickness: 1, child: box},
    ]
    for (const leaf of leaves) {
      expect(partTreeError(leaf)).toBeNull()
    }
  })

  it('names the node at fault by its path', () => {
    expect(partTreeError({op: 'union', children: [box, {op: 'box', size: [1, 0, 1]}]}))
      .toBe('tree.children[1]: box needs size: [x, y, z], each above zero')
    expect(partTreeError({op: 'fillet', radius: 1, child: {op: 'cube'}}))
      .toMatch(/^tree\.child: unknown op "cube"; one of box, /)
  })

  it('refuses a key no kind lists, so a typo is caught rather than ignored', () => {
    expect(partTreeError({...box, colour: 'red'})).toBe('tree: box has no colour')
    expect(partTreeError({op: 'extrude', depth: 1, profile: {type: 'circle', radius: 1, r: 2}}))
      .toBe('tree: a circle profile has no r')
  })

  it('refuses booleans with fewer than two children, and features without a child', () => {
    expect(partTreeError({op: 'subtract', children: [box]})).toMatch(/subtract needs children: at least two/)
    expect(partTreeError({op: 'chamfer', length: 1})).toBe('tree: chamfer needs a child: the node it is applied to')
  })

  it('refuses selectors the kernel has no selection for', () => {
    expect(partTreeError({op: 'fillet', radius: 1, edges: 'outer', child: box}))
      .toMatch(/^tree: fillet's edges is one of all, top, /)
    expect(partTreeError({op: 'shell', thickness: 1, open: 'parallelZ', child: box}))
      .toMatch(/^tree: shell's open face is one of top, bottom, /)
  })

  it('refuses geometry the kernel would build wrong or not at all', () => {
    expect(partTreeError({op: 'revolve', points: [[-1, 0], [2, 0], [2, 5]]}))
      .toMatch(/every radius is zero or more/)
    expect(partTreeError({op: 'revolve', points: [[0, 0], [1, 1], [2, 2]]})).toMatch(/non-zero area/)
    expect(partTreeError({op: 'torus', majorRadius: 1, minorRadius: 2})).toMatch(/majorRadius above minorRadius/)
    expect(partTreeError({op: 'cone', bottomRadius: 0, topRadius: 0, height: 1})).toMatch(/one may be zero/)
    expect(partTreeError({...box, translate: [0, Infinity, 0]})).toMatch(/translate is \[x, y, z\]/)
  })

  it('bounds the tree before any kernel call: nodes and depth', () => {
    const wide = {op: 'union', children: Array.from({length: MAX_PART_NODES}, () => box)}
    expect(partTreeError(wide)).toBe(`the tree has more than ${MAX_PART_NODES} nodes`)
    let deep = box
    for (let i = 0; i < MAX_PART_DEPTH; i++) {
      deep = {op: 'fillet', radius: 1, child: deep}
    }
    expect(partTreeError(deep)).toMatch(new RegExp(`deeper than ${MAX_PART_DEPTH}$`))
  })

  it('refuses an op or profile type that is not exactly a kind\'s name', () => {
    // A lookup would coerce the array to "union", and find constructor on the prototype.
    expect(partTreeError({op: ['union'], children: [box, box]})).toMatch(/^tree: unknown op \["union"\]/)
    expect(partTreeError({op: 'constructor'})).toMatch(/^tree: unknown op "constructor"/)
    expect(partTreeError({op: 'extrude', depth: 1, profile: {type: ['circle'], radius: 1}}))
      .toMatch(/^tree: unknown profile type \["circle"\]/)
  })

  it('refuses what is not a node', () => {
    expect(partTreeError(null)).toBe('tree: a node is an object with an op')
    expect(partTreeError([box])).toBe('tree: a node is an object with an op')
  })
})
