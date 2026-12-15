import React from 'react'
import {render} from '@testing-library/react'
import {createTheme, ThemeProvider} from '@mui/material/styles'
import ShareMock from '../ShareMock'
import {UNSEEN_NEVER, UNSEEN_NEW, UNSEEN_NONE} from '../utils/unseen'
import UnseenBadge, {unseenLabel} from './UnseenBadge'


/**
 * @param {object} props UnseenBadge's
 * @return {object} the render result
 */
function renderBadge(props) {
  return render(
    <ShareMock>
      <UnseenBadge label='News' {...props}>
        <a href='/blog' data-testid='child'>News</a>
      </UnseenBadge>
    </ShareMock>,
  )
}


describe('UnseenBadge', () => {
  it('draws a dot with no number when never seen', () => {
    const {container, getByTestId} = renderBadge({state: {kind: UNSEEN_NEVER}, color: 'accent'})
    const badge = container.querySelector('.MuiBadge-badge')
    expect(badge).toHaveClass('MuiBadge-dot')
    expect(badge).toHaveTextContent(/^$/)
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(getByTestId('child')).toHaveAttribute('aria-label', 'News, new')
    expect(getByTestId('child')).toHaveAttribute('data-unseen', UNSEEN_NEVER)
  })

  it('draws the count, capped at 99+, and names the full count', () => {
    const {container, getByTestId, rerender} = renderBadge({state: {kind: UNSEEN_NEW, count: 3}})
    expect(container.querySelector('.MuiBadge-badge')).toHaveTextContent(/^3$/)
    expect(container.querySelector('.MuiBadge-dot')).toBeNull()
    expect(getByTestId('child')).toHaveAttribute('aria-label', 'News, 3 new')
    rerender(
      <ShareMock>
        <UnseenBadge label='News' state={{kind: UNSEEN_NEW, count: 120}}>
          <a href='/blog' data-testid='child'>News</a>
        </UnseenBadge>
      </ShareMock>,
    )
    expect(container.querySelector('.MuiBadge-badge')).toHaveTextContent(/^99\+$/)
    expect(getByTestId('child')).toHaveAttribute('aria-label', 'News, 120 new')
  })

  it('draws no badge when nothing is new, or before the state is known', () => {
    for (const [state, drawn] of [[{kind: UNSEEN_NONE}, UNSEEN_NONE], [null, null]]) {
      const {container, getByTestId, unmount} = renderBadge({state})
      expect(getByTestId('child')).toHaveAttribute('aria-label', 'News')
      if (drawn) {
        expect(getByTestId('child')).toHaveAttribute('data-unseen', drawn)
      } else {
        expect(getByTestId('child')).not.toHaveAttribute('data-unseen')
      }
      expect(container.querySelector('.MuiBadge-badge')).toHaveClass('MuiBadge-invisible')
      unmount()
    }
  })

  it('keeps the child where it is in every state, so it does not move when the list arrives', () => {
    // #2608 review: the none and not-known states once returned the bare
    // child and dropped `sx`, so the News link shifted by its margin once
    // the badge appeared.
    for (const state of [null, {kind: UNSEEN_NONE}, {kind: UNSEEN_NEVER}, {kind: UNSEEN_NEW, count: 3}]) {
      const {getByTestId, unmount} = renderBadge({state, sx: {mr: 1.5}})
      const wrapper = getByTestId('child').parentElement
      expect(wrapper).toHaveClass('MuiBadge-root')
      expect(window.getComputedStyle(wrapper).marginRight).toBe('12px')
      unmount()
    }
  })

  it('paints the palette colour it is given, with its contrast text', () => {
    // Two palette keys whose contrast texts differ, so the text colour is
    // read from the key and not fixed.
    const theme = createTheme({
      palette: {primary: {main: '#ffeb3b'}, error: {main: '#1a237e'}},
    })
    for (const [color, bg, fg] of [
      ['primary', 'rgb(255, 235, 59)', 'rgba(0, 0, 0, 0.87)'],
      ['error', 'rgb(26, 35, 126)', 'rgb(255, 255, 255)'],
    ]) {
      const {container, unmount} = render(
        <ThemeProvider theme={theme}>
          <UnseenBadge label='Chats' color={color} state={{kind: UNSEEN_NEW, count: 2}}>
            <span>Chats</span>
          </UnseenBadge>
        </ThemeProvider>,
      )
      const style = window.getComputedStyle(container.querySelector('.MuiBadge-badge'))
      expect(style.backgroundColor).toBe(bg)
      expect(style.color).toBe(fg)
      unmount()
    }
  })

  it('labels each state', () => {
    expect(unseenLabel('Issues', {kind: UNSEEN_NEVER})).toBe('Issues, new')
    expect(unseenLabel('Issues', {kind: UNSEEN_NEW, count: 1})).toBe('Issues, 1 new')
    expect(unseenLabel('Issues', {kind: UNSEEN_NONE})).toBe('Issues')
  })
})
