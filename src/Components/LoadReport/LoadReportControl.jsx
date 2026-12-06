import React, {ReactElement, useState} from 'react'
import {Box, Snackbar} from '@mui/material'
import {InfoOutlined as InfoOutlinedIcon} from '@mui/icons-material'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import Dialog from '../Dialog'


const COPY_CONFIRM_MS = 2000


/**
 * Post-load "i" control (conway #301 follow-up): sits next to the "?"
 * Help control once a load has finished and opens the accumulated
 * load-log report (design/new/load-log-format.md) in a dialog the user
 * can copy — the same lines the JS console received during the load.
 * Hidden while a load is running (the snackbar owns the live view) and before
 * any load has produced a report.
 *
 * @return {ReactElement|null}
 */
export default function LoadReportControl() {
  const loadReportLines = useStore((state) => state.loadReportLines)
  const currentLoadLine = useStore((state) => state.currentLoadLine)
  const [isDialogDisplayed, setIsDialogDisplayed] = useState(false)

  const isLoadRunning = currentLoadLine !== null
  if (isLoadRunning || loadReportLines.length === 0) {
    return null
  }

  return (
    <>
      <TooltipIconButton
        title='Load report'
        onClick={() => setIsDialogDisplayed(true)}
        icon={<InfoOutlinedIcon className='icon-share'/>}
        selected={isDialogDisplayed}
        variant='control'
        placement='top'
        dataTestId='control-button-load-report'
      />
      <LoadReportDialog
        reportText={loadReportLines.join('\n')}
        isDialogDisplayed={isDialogDisplayed}
        setIsDialogDisplayed={setIsDialogDisplayed}
      />
    </>
  )
}


/**
 * The load report itself: the dialog with the report's lines and Copy to
 * clipboard, and the copy's confirmation. LoadReportControl's "i" opens it
 * in the old shell; the new shell's format chip does
 * (Containers/Shell/PathCapsule.jsx, design/new/interface-shell.md §2.1).
 *
 * @property {string} reportText The report, one line per load-log line
 * @property {boolean} isDialogDisplayed Whether the dialog is open
 * @property {Function} setIsDialogDisplayed Opens or closes it
 * @return {ReactElement}
 */
export function LoadReportDialog({reportText, isDialogDisplayed, setIsDialogDisplayed}) {
  const [isCopyConfirmVisible, setIsCopyConfirmVisible] = useState(false)

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(reportText)
      setIsCopyConfirmVisible(true)
    } catch {
      // Clipboard unavailable (permissions/insecure context) — the user can
      // still select the <pre> text manually.
    }
  }

  return (
    <>
      <Dialog
        headerIcon={<InfoOutlinedIcon className='icon-share'/>}
        headerText='Load report'
        isDialogDisplayed={isDialogDisplayed}
        setIsDialogDisplayed={setIsDialogDisplayed}
        actionTitle='Copy to clipboard'
        actionCb={onCopy}
      >
        <Box
          component='pre'
          data-testid='LoadReportText'
          sx={{
            fontFamily: 'monospace',
            fontSize: '0.8rem',
            textAlign: 'left',
            overflowX: 'auto',
            userSelect: 'text',
            m: 0,
          }}
        >
          {reportText}
        </Box>
      </Dialog>
      <Snackbar
        open={isCopyConfirmVisible}
        autoHideDuration={COPY_CONFIRM_MS}
        onClose={() => setIsCopyConfirmVisible(false)}
        message='Load report copied'
      />
    </>
  )
}
