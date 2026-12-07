import React, {useEffect, useState, useSyncExternalStore} from 'react'
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {ThemeCtx} from '../theme/Theme.fixture'
import Dialog from './Dialog'


// Long enough for MUI's exit transition (theme `leavingScreen`, 195 ms) to
// have run and its `onExited` to have unmounted the modal.
const EXIT_SETTLE_MS = 600


/**
 * A flag held outside React, as the app's dialog flags are (zustand). The
 * difference matters: an external store's change is rendered synchronously,
 * so a close from an effect lands in the same render that would have drawn
 * the dialog's transition. A `useState` close from an effect renders later
 * and does not reproduce the stuck dialog.
 *
 * @param {boolean} initial The flag's first value
 * @return {{get: Function, set: Function, subscribe: Function}}
 */
function makeFlag(initial) {
  let value = initial
  const listeners = new Set()
  return {
    get: () => value,
    set: (next) => {
      value = next
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}


/**
 * A dialog that starts open and is closed by another component's effect on
 * mount, the shape the landing page had with the first-visit About (#2539).
 *
 * @property {object} flag From `makeFlag`
 * @return {React.ReactElement}
 */
function ClosedOnMount({flag}) {
  const isOpen = useSyncExternalStore(flag.subscribe, flag.get)
  return (
    <>
      <button onClick={() => flag.set(true)}>open again</button>
      <Dialog headerText='Title' isDialogDisplayed={isOpen} setIsDialogDisplayed={flag.set}>
        Content
      </Dialog>
      <Closer flag={flag}/>
    </>
  )
}


/**
 * @property {object} flag From `makeFlag`
 * @return {null}
 */
function Closer({flag}) {
  useEffect(() => {
    flag.set(false)
  }, [flag])
  return null
}


/**
 * A dialog the test opens and closes.
 *
 * @property {boolean} isOpenInitially Whether it starts open
 * @return {React.ReactElement}
 */
function Controlled({isOpenInitially}) {
  const [isOpen, setIsOpen] = useState(isOpenInitially)
  return (
    <>
      <button onClick={() => setIsOpen(true)}>open</button>
      <Dialog headerText='Title' isDialogDisplayed={isOpen} setIsDialogDisplayed={setIsOpen}>
        Content
      </Dialog>
    </>
  )
}


/** @return {Promise<void>} once an exit transition has had time to end */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, EXIT_SETTLE_MS))
  })
}


describe('Dialog', () => {
  // MUI's Modal starts `exited` as `!open` and its portal draws the
  // transition one commit later. Closed inside its mount commit, the
  // transition mounts already exited and never reports the exit that
  // unmounts the modal: its root stayed in the page, full screen and
  // invisible, over everything.
  it('closed in the commit it mounted open in, leaves nothing in the page', async () => {
    render(<ThemeCtx><ClosedOnMount flag={makeFlag(true)}/></ThemeCtx>)
    await settle()
    expect(document.querySelector('.MuiDialog-root')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens after having been closed on mount, and closes again', async () => {
    render(<ThemeCtx><ClosedOnMount flag={makeFlag(true)}/></ThemeCtx>)
    await settle()
    fireEvent.click(screen.getByText('open again'))
    expect(await screen.findByRole('dialog')).toBeVisible()
    fireEvent.click(screen.getByTestId('button-close-dialog-title'))
    await waitFor(() => expect(document.querySelector('.MuiDialog-root')).toBeNull())
  })

  it('mounted open, shows; closed later, plays its exit and unmounts', async () => {
    render(<ThemeCtx><Controlled isOpenInitially={true}/></ThemeCtx>)
    expect(await screen.findByRole('dialog')).toBeVisible()
    fireEvent.click(screen.getByTestId('button-close-dialog-title'))
    // Still in the page while the exit transition runs.
    expect(document.querySelector('.MuiDialog-root')).not.toBeNull()
    await waitFor(() => expect(document.querySelector('.MuiDialog-root')).toBeNull())
  })

  it('mounted closed, draws nothing until opened; reopens after a close', async () => {
    render(<ThemeCtx><Controlled isOpenInitially={false}/></ThemeCtx>)
    expect(document.querySelector('.MuiDialog-root')).toBeNull()
    fireEvent.click(screen.getByText('open'))
    expect(await screen.findByRole('dialog')).toBeVisible()
    fireEvent.click(screen.getByTestId('button-close-dialog-title'))
    await waitFor(() => expect(document.querySelector('.MuiDialog-root')).toBeNull())
    fireEvent.click(screen.getByText('open'))
    expect(await screen.findByRole('dialog')).toBeVisible()
  })
})
