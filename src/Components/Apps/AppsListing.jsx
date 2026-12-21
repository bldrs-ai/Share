import React, {ReactElement} from 'react'
import {IconButton, Stack} from '@mui/material'
import AppsList from './AppsList'


const SEARCH_HEIGHT = 40


/**
 * The old shell's apps listing: the shared list (AppsList.jsx, which the
 * new shell's drawer draws too, compact) with this shell's icon button for
 * a row's pin.
 *
 * @return {ReactElement}
 */
export default function AppsListing() {
  return (
    <Stack sx={{gap: 1}} data-testid='AppsListing'>
      <AppsList
        testIdPrefix='AppsListing'
        searchHeight={SEARCH_HEIGHT}
        renderPin={({label, isPressed, children, ...button}) => (
          <IconButton aria-label={label} aria-pressed={isPressed} sx={{m: 0}} {...button}>{children}</IconButton>
        )}
      />
    </Stack>
  )
}
