import React from 'react'
import {render, screen} from '@testing-library/react'
import {Widgets as WidgetsIcon} from '@mui/icons-material'
import {useTheme} from '@mui/material/styles'
import ShareMock from '../../ShareMock'
import Styles from '../../Styles'
import ShellIconButton from './ShellIconButton'
import {
  BOTTOM_BAR_HEIGHT_DESKTOP,
  BAR_INSET,
  ICON_SIZE_BOTTOM_DESKTOP,
  ICON_SIZE_PANEL_DESKTOP,
  ICON_SIZE_PHONE,
  ICON_SIZE_TOP_DESKTOP,
  PANEL_BUTTON_DESKTOP,
  TOP_BAR_HEIGHT_DESKTOP,
  TOUCH_TARGET,
} from './shellLayout'


let shownTheme = null


/**
 * The button with the global styles the app draws (Styles.jsx, whose
 * `.icon-share` makes an icon 40px in `primary.contrastText`), so the test
 * sees the override win over that class, as on the page.
 *
 * @property {number} size The button's size
 * @property {boolean} [isActive] Its panel is open
 * @return {object}
 */
function Subject({size, isActive = false}) {
  const theme = useTheme()
  shownTheme = theme
  return (
    <>
      <Styles theme={theme}/>
      <ShellIconButton label='Apps' onClick={() => {}} size={size} isActive={isActive}>
        <WidgetsIcon className='icon-share' data-testid='icon'/>
      </ShellIconButton>
    </>
  )
}


/**
 * The style the button gives the icon inside it: its own `svg` rule.
 *
 * jsdom's getComputedStyle takes the last rule that matches, not the most
 * specific one, so on the page this rule (a class and a type) wins over
 * `.icon-share` and MUI's own SvgIcon class (one class each), while jsdom
 * would report whichever came last. The rule itself is read instead, and
 * checked to match the icon.
 *
 * @param {number} size
 * @param {boolean} [isActive]
 * @return {CSSStyleDeclaration|null} the rule's style, or null if none
 */
function iconStyle(size, isActive = false) {
  render(<ShareMock><Subject size={size} isActive={isActive}/></ShareMock>)
  const icon = screen.getByTestId('icon')
  const button = screen.getByRole('button', {name: 'Apps'})
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      const match = /^\.([\w-]+) svg$/.exec(rule.selectorText ?? '')
      if (match && button.classList.contains(match[1]) && icon.matches(rule.selectorText)) {
        return rule.style
      }
    }
  }
  return null
}


describe('ShellIconButton', () => {
  it('sizes its icon by control group, over .icon-share\'s 40px', () => {
    const cases = [
      [TOP_BAR_HEIGHT_DESKTOP - (2 * BAR_INSET), ICON_SIZE_TOP_DESKTOP],
      [BOTTOM_BAR_HEIGHT_DESKTOP - (2 * BAR_INSET), ICON_SIZE_BOTTOM_DESKTOP],
      [PANEL_BUTTON_DESKTOP, ICON_SIZE_PANEL_DESKTOP],
      [TOUCH_TARGET, ICON_SIZE_PHONE],
    ]
    for (const [size, glyph] of cases) {
      const style = iconStyle(size)
      expect(style.width, `the icon in a ${size}px button`).toBe(`${glyph}px`)
      expect(style.height, `the icon in a ${size}px button`).toBe(`${glyph}px`)
      document.body.innerHTML = ''
    }
  })

  it('inks its icon in the theme\'s action.active, not .icon-share\'s full contrast', () => {
    const style = iconStyle(TOUCH_TARGET)
    expect(style.color).toBe(shownTheme.palette.action.active)
    expect(style.getPropertyValue('fill')).toBe('currentColor')
  })

  it('leaves an active button\'s icon in its current colour', () => {
    const style = iconStyle(TOUCH_TARGET, true)
    expect(style.width).toBe(`${ICON_SIZE_PHONE}px`)
    expect(style.getPropertyValue('color')).toBe('')
    expect(style.getPropertyValue('fill')).toBe('')
  })
})
