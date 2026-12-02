import {Color} from 'three'
import {day, night} from '../theme/Palette'
import Selector from '../viewer/three/Selector'
import {applySelectionMaterials, applyThemeInPlace, sceneBackgroundOf} from './viewerTheme'


/**
 * @param {object} palette
 * @return {object} the part of a MUI theme this module reads
 */
const themeOf = (palette) => ({palette})


/** @return {object} a viewer with a real Selector over IFC.selector's two slots */
const viewerWithSelector = () => ({
  selector: new Selector({selection: {material: null}, preselection: {material: null}}),
  setHighlightColor: jest.fn(),
})


describe('Containers/viewerTheme', () => {
  describe('sceneBackgroundOf', () => {
    it('is the palette\'s scene background', () => {
      expect(sceneBackgroundOf(themeOf(day))).toBe(day.primary.sceneBackground)
      expect(sceneBackgroundOf(themeOf(night))).toBe(night.primary.sceneBackground)
    })

    it('reports a theme without one, and falls back', () => {
      const capture = jest.spyOn(require('@sentry/react'), 'captureException').mockImplementation(() => undefined)
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        expect(sceneBackgroundOf({palette: {primary: {}}})).toBe('#abcdef')
        expect(capture).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledWith(expect.stringContaining('sceneBackground is undefined'))
      } finally {
        capture.mockRestore()
        error.mockRestore()
      }
    })
  })

  describe('applySelectionMaterials', () => {
    it('gives the selector the theme\'s highlight for the selection and the hover', () => {
      const viewer = viewerWithSelector()
      applySelectionMaterials(viewer, themeOf(night))
      const hover = viewer.selector.getPreselectionMaterial()
      const selection = viewer.selector.getSelectionMaterial()
      expect(hover.color.equals(new Color(night.primary.sceneHighlight))).toBe(true)
      expect(hover.opacity).toBeLessThan(1)
      expect(selection.color.equals(new Color(night.primary.sceneHighlight))).toBe(true)
    })

    // Slice 2d: one viewer outlives its loads, and a pair per load was never
    // disposed (#2315).
    it('keeps the pair it gave a viewer, at the next load', () => {
      const viewer = viewerWithSelector()
      applySelectionMaterials(viewer, themeOf(day))
      const hover = viewer.selector.getPreselectionMaterial()
      const selection = viewer.selector.getSelectionMaterial()
      applySelectionMaterials(viewer, themeOf(night))
      expect(viewer.selector.getPreselectionMaterial()).toBe(hover)
      expect(viewer.selector.getSelectionMaterial()).toBe(selection)
      expect(viewer.setHighlightColor).toHaveBeenCalledWith(night.primary.sceneHighlight)
    })

    it('does nothing without a selector to give them to', () => {
      expect(() => applySelectionMaterials({selector: {hasForkSelector: false}}, themeOf(day))).not.toThrow()
    })
  })

  // Slice 2c: everything a theme change used to re-derive by building a
  // viewer, set on the live one instead.
  describe('applyThemeInPlace', () => {
    it('sets the theme\'s background and highlight on the live viewer', () => {
      const viewer = {isDisposed: false, setBackground: jest.fn(), setHighlightColor: jest.fn()}
      expect(applyThemeInPlace(viewer, themeOf(night))).toBe(true)
      expect(viewer.setBackground).toHaveBeenCalledWith(night.primary.sceneBackground)
      expect(viewer.setHighlightColor).toHaveBeenCalledWith(night.primary.sceneHighlight)
    })

    it('answers false, setting nothing, with no live viewer: the caller builds one', () => {
      const disposed = {isDisposed: true, setBackground: jest.fn(), setHighlightColor: jest.fn()}
      expect(applyThemeInPlace(null, themeOf(day))).toBe(false)
      expect(applyThemeInPlace(disposed, themeOf(day))).toBe(false)
      expect(disposed.setBackground).not.toHaveBeenCalled()
    })
  })
})
