import React, {ReactElement, useRef} from 'react'
import {Button, Dialog as MuiDialog, DialogActions, DialogContent, DialogTitle, Typography} from '@mui/material'
import useStore from '../store/useStore'
import {assertDefined, assertString} from '../utils/assert'
import {slugify} from '../utils/strings'
import {CloseButton} from './Buttons'
import {useIsMobile} from './Hooks'


// Bottom inset, roughly the height of the collapsed snackbar band (one line
// of content plus its action). The snackbar renders ABOVE dialogs
// (Theme.jsx `zIndex.snackbar`, #1838), so without this the two would share
// the same pixels and the message would land on top of the dialog's action
// buttons. Paired with the maxHeight below, which keeps a tall dialog
// scrolling inside itself rather than growing into the band.
//
// On every form factor: the snackbar is bottom-centred on desktop too. It
// was mobile-only until the About dialog's Cancel/OK became the analytics
// consent (design/new/analytics-consent.md): at 1280×800 the tall About
// dialog ran under "Loaded …" and those two buttons were half covered.
const SNACKBAR_BAND = '4em'
// MUI's default paper margin, which we keep at the top.
const DIALOG_MARGIN = '2em'


/**
 * A generic base dialog component.
 *
 * @property {object} headerIcon Leading icon above header description
 * @property {string} headerText Short message describing the operation
 * @property {boolean} isDialogDisplayed React var
 * @property {Function} setIsDialogDisplayed React setter
 * @property {ReactElement} children Content of the dialog
 * @property {string|ReactElement} [actionTitle] Title for the action button, or Component
 * @property {Function} [actionCb] Callback for action button
 * @property {boolean} [actionDisabled] If true, the action button is disabled and won't fire actionCb
 * @property {object} [actionButtonProps] Extra props spread onto the action Button after its
 *   defaults (e.g. `{color: 'accent', sx: {textTransform: 'none'}}`), for a caller that wants the
 *   button in the theme's active colour instead of every other dialog's default. Leaving it unset
 *   keeps that default, so other dialogs are unaffected.
 * @property {object} [contentSx] Extra `sx` merged onto DialogContent, for a caller that needs to
 *   retune its own gap to a custom action row without changing the default `pb: 2` every other
 *   dialog gets.
 * @return {ReactElement}
 */
export default function Dialog({
  headerText,
  isDialogDisplayed,
  setIsDialogDisplayed,
  children,
  headerIcon,
  actionTitle,
  actionCb,
  actionDisabled = false,
  actionButtonProps,
  contentSx,
  ...props
}) {
  assertDefined(headerText, isDialogDisplayed, setIsDialogDisplayed, children)
  assertString(headerText)
  if (props['data-testid']) {
    throw new Error(`data-testid is not allowed on Dialog component`)
  }
  const setAlert = useStore((state) => state.setAlert)
  // Used eg for SaveModelControl's exceptions, on saveFile, to handle error from
  // GitHub.
  const wrappedCb = () => {
    try {
      actionCb()
    } catch (e) {
      console.error(e)
      setAlert(e)
    }
  }
  const onCloseClick = () => setIsDialogDisplayed(false)
  const dataTestIdSuffix = slugify(headerText)
  const isMobile = useIsMobile()
  // Whether MUI's transition has started an enter that it has not yet
  // reported exited. Only then will MUI's Modal unmount itself on a close.
  //
  // The Modal starts its `exited` state as `!open`, and its portal draws
  // the transition one commit after the Modal mounts. A dialog that mounts
  // open and is closed before that commit (a store flag cleared from an
  // effect on mount: store changes render synchronously, so the close
  // lands in the render that would have drawn the transition) mounts its
  // transition already exited. No exit is ever reported, `exited` stays
  // false, and the Modal's root stays in the page for good: full screen,
  // invisible, on top, taking every click (#2539, where the landing page
  // closed the first-visit About this way).
  //
  // So a closed dialog whose enter never started is not drawn at all.
  // That changes nothing else: a closed MuiDialog draws nothing, and one
  // that did enter still plays its exit, since the ref clears only when
  // MUI reports it.
  const hasEnteredRef = useRef(false)
  if (!isDialogDisplayed && !hasEnteredRef.current) {
    return null
  }
  return (
    <MuiDialog
      open={isDialogDisplayed}
      onClose={onCloseClick}
      fullWidth
      maxWidth='xs'
      // There's a warning without this due to a bug in MUI Dialog. When the dialog
      // is closed, the transition animation is not played.
      closeAfterTransition={false}
      TransitionProps={{
        onEnter: () => {
          hasEnteredRef.current = true
        },
        onExited: () => {
          hasEnteredRef.current = false
        },
      }}
      PaperProps={{
        sx: {
          marginBottom: SNACKBAR_BAND,
          maxHeight: `calc(100% - ${SNACKBAR_BAND} - ${DIALOG_MARGIN})`,
        },
      }}
      // don't use data-testid, use getByRole('dialog') instead
    >
      <DialogTitle
        variant='h1'
        sx={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '1em',
        }}
      >
        {headerIcon && headerIcon}
      </DialogTitle>
      <Typography variant='h2' className='dialog-header-text' sx={{margin: isMobile ? '0 0 1em 0' : '1em 0'}}>{headerText}</Typography>
      <CloseButton onCloseClick={onCloseClick} data-testid={`button-close-dialog-${dataTestIdSuffix}`}/>
      <DialogContent sx={{pb: 2, ...contentSx}}>{children}</DialogContent>
      {actionTitle === undefined ? null :
        <DialogActions>
          {typeof actionTitle === 'string' ?
            <Button
              variant='contained'
              onClick={wrappedCb}
              disabled={actionDisabled}
              aria-label='action-button'
              data-testid='button-dialog-main-action'
              {...actionButtonProps}
            >
              {actionTitle}
            </Button> :
            <>{actionTitle}</>
          }
        </DialogActions>
      }
    </MuiDialog>
  )
}
