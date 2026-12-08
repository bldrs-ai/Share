import React, {useState} from 'react'
import {act, render} from '@testing-library/react'
import useStore from '../../store/useStore'
import {menuEdgeOf, useViewMenuEdge} from './viewMenuEdge'


// Synthetic window and box, px.
const WIDTH = 1280
const HEIGHT = 800
const CARD_LEFT = 960.4
const CARD_TOP = 300
const PANEL_WIDTH = 300


/**
 * A box that reports a given left and top, and publishes its edge.
 *
 * @property {number} left The box's left edge
 * @property {number} top The box's top edge
 * @return {React.ReactElement}
 */
function Menu({left, top}) {
  const [el, setEl] = useState(null)
  useViewMenuEdge(el)
  return (
    <div
      ref={(node) => {
        if (node) {
          node.getBoundingClientRect = () => ({left, top, right: WIDTH, bottom: HEIGHT, width: WIDTH - left, height: HEIGHT - top})
        }
        setEl(node)
      }}
    />
  )
}


describe('Shell/viewMenuEdge', () => {
  beforeEach(() => {
    window.innerWidth = WIDTH
    window.innerHeight = HEIGHT
    useStore.setState({viewMenuEdge: null})
  })

  it('measures how far a box reaches in from the right and bottom edges, in whole px', () => {
    expect(menuEdgeOf({left: CARD_LEFT, top: CARD_TOP}, WIDTH, HEIGHT)).toEqual({fromRight: 320, fromBottom: 500})
  })

  it('publishes the drawn menu\'s edge, follows a move, and clears it when the menu goes', () => {
    const {rerender, unmount} = render(<Menu left={CARD_LEFT} top={CARD_TOP}/>)
    expect(useStore.getState().viewMenuEdge).toEqual({fromRight: 320, fromBottom: 500})
    // Moved left (a panel opened beside it): a re-render, not a resize.
    rerender(<Menu left={CARD_LEFT - PANEL_WIDTH} top={CARD_TOP}/>)
    expect(useStore.getState().viewMenuEdge).toEqual({fromRight: 620, fromBottom: 500})
    act(() => unmount())
    expect(useStore.getState().viewMenuEdge).toBeNull()
  })
})
