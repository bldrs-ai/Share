import React, {ReactElement} from 'react'
import {Box, CardContent, InputBase, Stack} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {NOTE_COMPOSER_PAD} from '../../Containers/Shell/shellLayout'


/**
 * A card with a TextEditor and submit button for editing notes.
 *
 * @property {Function} handleTextUpdate Called when content changes
 * @property {string} [value] The content of the note.  Default: empty string.
 * @property {boolean} [isHosted] Drawn in the new shell's Notes panel
 *   (NoteRow): the field in the mocks' composer box instead of a card
 * @return {ReactElement}
 */
export default function EditCardBody({handleTextUpdate, value = '', isHosted = false}) {
  const theme = useTheme()
  if (isHosted) {
    return (
      <Box
        sx={{
          padding: NOTE_COMPOSER_PAD,
          borderRadius: `${theme.shape.borderRadius}px`,
          backgroundColor: theme.palette.background.paper,
          boxShadow: `inset 0 0 0 1px ${theme.palette.action.disabled}`,
        }}
      >
        <InputBase
          value={value}
          onChange={handleTextUpdate}
          fullWidth
          multiline
          placeholder={'Note body'}
          inputProps={{'aria-label': 'Edit text'}}
          sx={{px: '6px', font: 'inherit'}}
          data-testid='note-edit-body'
        />
      </Box>
    )
  }
  return (
    <CardContent>
      <Stack
        spacing={1}
        direction="column"
        justifyContent="center"
        alignItems="flex-end"
      >
        <InputBase
          value={value}
          onChange={handleTextUpdate}
          fullWidth
          multiline
          placeholder={'Note body'}
        />
      </Stack>
    </CardContent>
  )
}
