import React from 'react'
import {render, screen} from '@testing-library/react'
import {Widgets as WidgetsIcon} from '@mui/icons-material'
import {useTheme} from '@mui/material/styles'
import ShareMock from '../../ShareMock'
import Capsule, {CAPSULE_CONTROL_CLASS, capsuleControlSx, capsuleWashRadius} from './Capsule'
import ShellIconButton from './ShellIconButton'
import {CAPSULE_BORDER, CAPSULE_WASH_INSET} from './shellLayout'


const HEIGHT = 32
let shownTheme = null


/** @return {object} a capsule holding one shell icon button, the theme kept */
function Subject() {
  shownTheme = useTheme()
  return (
    <Capsule height={HEIGHT} data-testid='capsule'>
      <ShellIconButton label='Apps' onClick={() => {}} size={HEIGHT}>
        <WidgetsIcon/>
      </ShellIconButton>
    </Capsule>
  )
}


/**
 * The capsule's own rule for its controls: emotion's class on the capsule,
 * then the control class. Read off the style sheets, since jsdom's computed
 * style doesn't resolve a descendant rule against a more specific one.
 *
 * @param {HTMLElement} capsule
 * @return {CSSStyleDeclaration|null}
 */
function controlRuleOf(capsule) {
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      const match = new RegExp(`^\\.([\\w-]+) \\.${CAPSULE_CONTROL_CLASS}$`).exec(rule.selectorText ?? '')
      if (match && capsule.classList.contains(match[1])) {
        return rule.style
      }
    }
  }
  return null
}


// Follow-up J (#2507): an Active control's wash sits evenly inside the
// capsule's hairline, first, last or alone.
describe('Capsule', () => {
  it('insets a control\'s wash by the same amount from the hairline on all four sides', () => {
    render(<ShareMock><Subject/></ShareMock>)
    const sx = capsuleControlSx(shownTheme)
    const [end, side] = sx.borderWidth.split(' ').map((width) => parseFloat(width))
    // A control is the capsule's height, so it overlaps the hairline top and
    // bottom: its wash is inset from the hairline by its border less that.
    expect(end - CAPSULE_BORDER).toBe(CAPSULE_WASH_INSET)
    expect(side).toBe(CAPSULE_WASH_INSET)
    expect(sx.borderColor).toBe('transparent')
    expect(sx.backgroundClip).toBe('padding-box')
    expect(sx.margin).toBe(0)
  })

  it('curves the wash concentrically with the capsule: its inner curve less the inset', () => {
    render(<ShareMock><Subject/></ShareMock>)
    const radius = capsuleWashRadius(shownTheme)
    expect(radius).toBe(shownTheme.shape.borderRadius - CAPSULE_BORDER - CAPSULE_WASH_INSET)
    // Each corner of the clipped fill is that circle: the outer radius less
    // each side's border.
    const [horizontal, vertical] = capsuleControlSx(shownTheme).borderRadius.split(' / ').map((r) => parseFloat(r))
    expect(horizontal - CAPSULE_WASH_INSET).toBe(radius)
    expect(vertical - (CAPSULE_WASH_INSET + CAPSULE_BORDER)).toBe(radius)
  })

  it('applies that to the controls inside it, and a shell icon button is one', () => {
    render(<ShareMock><Subject/></ShareMock>)
    const button = screen.getByRole('button', {name: 'Apps'})
    expect(button).toHaveClass(CAPSULE_CONTROL_CLASS)
    const rule = controlRuleOf(screen.getByTestId('capsule'))
    expect(rule).not.toBeNull()
    expect(rule.cssText).toContain(`border-width: ${CAPSULE_WASH_INSET + CAPSULE_BORDER}px ${CAPSULE_WASH_INSET}px;`)
    expect(rule.cssText).toContain('background-clip: padding-box;')
    expect(rule.cssText).toContain('margin: 0px;')
  })
})
