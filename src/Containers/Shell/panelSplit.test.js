/* eslint-disable no-magic-numbers */
import {
  PANEL_FLOAT_MARGIN,
  LEFT_CHAT_FLOATING,
  LEFT_CHAT_NONE,
  LEFT_CHAT_PINNED,
  LEFT_CHAT_SCENE,
  clampSplit,
  columnHeightOf,
  floatReserve,
  leftColumnLayout,
  lowerMinOf,
  rightSplitOf,
  splitKeyStep,
  splitMax,
  splitTopOf,
} from './panelSplit'
import {BAR_INSET, PANEL_HEADER_HEIGHT_DESKTOP, PANEL_SPLIT_MIN_HEIGHT, RESIZE_STEP} from './shellLayout'


const MIN = PANEL_SPLIT_MIN_HEIGHT
const HEADER = PANEL_HEADER_HEIGHT_DESKTOP


describe('Shell/panelSplit (Follow-up X, #2552)', () => {
  it('keeps a header and a few rows as the least a split panel gets', () => {
    // The tree's header, tabs and three rows (shellLayout.js).
    expect(MIN).toBe(144)
  })

  it('measures a column between the bars, never below zero', () => {
    expect(columnHeightOf(800, {top: 40, bottom: 36})).toBe(724)
    expect(columnHeightOf(50, {top: 40, bottom: 36})).toBe(0)
  })

  describe('the clamp', () => {
    it('keeps both panels at their least, and rounds', () => {
      expect(clampSplit(10, 600)).toBe(MIN)
      expect(clampSplit(590, 600)).toBe(600 - MIN)
      expect(clampSplit(300.4, 600)).toBe(300)
      expect(splitMax(600)).toBe(600 - MIN)
    })

    it('leaves every panel under the border its least', () => {
      expect(splitMax(600, 2)).toBe(600 - (2 * MIN))
      expect(clampSplit(590, 600, 2)).toBe(600 - (2 * MIN))
      expect(splitTopOf(700, 600, 2)).toBe(600 - (2 * MIN))
      // Too short for three: shared out evenly.
      expect(clampSplit(590, 300, 2)).toBe(100)
    })

    it('keeps a floating panel its least height and its margins', () => {
      expect(floatReserve(0)).toBe(0)
      expect(floatReserve(1)).toBe(MIN + (2 * PANEL_FLOAT_MARGIN))
      expect(floatReserve(2)).toBe(2 * (MIN + (2 * PANEL_FLOAT_MARGIN)))
    })

    it('drops the lower panels\' floor to their share of a column too short for all', () => {
      // Room for all: the usual least.
      expect(lowerMinOf(600, 300, 1)).toBe(MIN)
      expect(lowerMinOf(600, 600 - (2 * MIN), 2)).toBe(MIN)
      // Three panels in 324px: 108 each, not 144 for the lower two.
      expect(clampSplit(590, 324, 2)).toBe(108)
      expect(lowerMinOf(324, 108, 2)).toBe(108)
      // Never under a header.
      expect(lowerMinOf(60, 20, 2)).toBe(HEADER)
    })

    it('halves a column too short for two panels', () => {
      expect(clampSplit(10, 200)).toBe(100)
      expect(clampSplit(190, 200)).toBe(100)
    })

    it('halves the column until the border is moved, and clamps a kept height to a smaller window', () => {
      expect(splitTopOf(undefined, 600)).toBe(300)
      expect(splitTopOf(400, 600)).toBe(400)
      // Kept from a taller window: the lower panel still gets its least.
      expect(splitTopOf(700, 500)).toBe(500 - MIN)
    })
  })

  it('steps the border by the width handle\'s step on Up and Down only', () => {
    expect(splitKeyStep('ArrowUp')).toBe(-RESIZE_STEP)
    expect(splitKeyStep('ArrowDown')).toBe(RESIZE_STEP)
    expect(splitKeyStep('ArrowLeft')).toBeNull()
    expect(splitKeyStep('Enter')).toBeNull()
  })

  describe('the left column', () => {
    const base = {hasTree: true, isTreeMinimized: false, isChatMinimized: false, columnHeight: 600, split: undefined}

    it('leaves the chat alone without a pinned tree', () => {
      expect(leftColumnLayout({...base, hasTree: false, chat: LEFT_CHAT_PINNED}))
        .toEqual({treeHeight: 0, chatTop: 0, splitTop: null})
    })

    it('gives a tree alone, or beside a full-scene chat, the whole column', () => {
      for (const chat of [LEFT_CHAT_NONE, LEFT_CHAT_SCENE]) {
        expect(leftColumnLayout({...base, chat})).toEqual({treeHeight: 600, chatTop: 0, splitTop: null})
        expect(leftColumnLayout({...base, chat, isTreeMinimized: true}))
          .toEqual({treeHeight: HEADER, chatTop: 0, splitTop: null})
      }
    })

    it('splits the column between the tree and a pinned or floating chat', () => {
      for (const chat of [LEFT_CHAT_PINNED, LEFT_CHAT_FLOATING]) {
        expect(leftColumnLayout({...base, chat})).toEqual({treeHeight: 300, chatTop: 300, splitTop: 300})
        expect(leftColumnLayout({...base, chat, split: 200})).toEqual({treeHeight: 200, chatTop: 200, splitTop: 200})
        expect(leftColumnLayout({...base, chat, split: 10})).toEqual({treeHeight: MIN, chatTop: MIN, splitTop: MIN})
      }
    })

    it('starts the chat under a minimized tree, with no border to drag', () => {
      expect(leftColumnLayout({...base, chat: LEFT_CHAT_PINNED, isTreeMinimized: true}))
        .toEqual({treeHeight: HEADER, chatTop: HEADER, splitTop: null})
    })

    it('puts a minimized chat at the column\'s foot and gives the tree the rest', () => {
      expect(leftColumnLayout({...base, chat: LEFT_CHAT_PINNED, isChatMinimized: true}))
        .toEqual({treeHeight: 600 - HEADER, chatTop: 600 - HEADER, splitTop: null})
      const floating = 600 - HEADER - (2 * BAR_INSET)
      expect(leftColumnLayout({...base, chat: LEFT_CHAT_FLOATING, isChatMinimized: true}))
        .toEqual({treeHeight: floating, chatTop: floating, splitTop: null})
    })
  })

  describe('the right column', () => {
    it('splits the first two open pinned panels, in pin order', () => {
      expect(rightSplitOf(['properties', 'notes'], [])).toEqual({upper: 'properties', lower: ['notes']})
      expect(rightSplitOf(['notes', 'properties'], [])).toEqual({upper: 'notes', lower: ['properties']})
      expect(rightSplitOf(['notes', 'properties', 'versions'], []))
        .toEqual({upper: 'notes', lower: ['properties', 'versions']})
    })

    it('has no border with fewer than two open, a minimized one taking no part', () => {
      expect(rightSplitOf(['notes'], [])).toBeNull()
      expect(rightSplitOf([], [])).toBeNull()
      expect(rightSplitOf(['properties', 'notes'], ['properties'])).toBeNull()
      expect(rightSplitOf(['properties', 'notes', 'versions'], ['notes']))
        .toEqual({upper: 'properties', lower: ['versions']})
    })
  })
})
