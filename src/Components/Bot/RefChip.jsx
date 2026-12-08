import React, {ReactElement, createContext, useContext, useMemo} from 'react'
import {Chip, Tooltip} from '@mui/material'
import {ViewInArOutlined as ElementIcon} from '@mui/icons-material'
import modelIdentity from '../../routes/modelIdentity'
import useStore from '../../store/useStore'
import {describeRef, jumpToRef} from '../../tools/refLinks'


/**
 * The model the message a chip sits in was shown with (its bubble's
 * `modelRoute`, assistForward.js#stampModel), given by the new shell's
 * HostedMessage. In a session of several models (interface-shell.md
 * "Follow-up F") a chip from a reply about another model must not resolve
 * its ref in the model on screen: an `e` ref is an express id, which the
 * other model may well have for another element. Undefined (the old shell's
 * chat, one model per chat): the chip resolves against the model open, as before.
 */
export const RefChipModelContext = createContext(undefined)


/**
 * The chip's look beyond MUI's small outlined Chip. Shared with the new
 * shell's composer (MentionInput.jsx), whose inline mention chips are clones
 * of a Chip drawn with it, so a mention looks the same before and after send.
 */
export const REF_CHIP_SX = {
  'maxWidth': '100%',
  'verticalAlign': 'middle',
  'textDecoration': 'none',
  '& .MuiChip-label': {display: 'inline', overflow: 'hidden', textOverflow: 'ellipsis'},
  '&.MuiChip-clickable:hover': {backgroundColor: (theme) => theme.palette.action.selected},
}


/**
 * An element the assistant named, as a chip (#1673): a click selects and
 * frames it in place; it is a real link to the element's permalink, so a
 * middle- or modified click opens it in a tab, and "Copy link address" gives
 * a URL that opens Share on this model with the element selected. A mention
 * the open model can't resolve (the ref was invented, or belongs to another
 * model) renders disabled with the reason, never as a navigation.
 *
 * Resolved against the store at render and again when the viewer, model or
 * tree change, so a chip in a restored conversation enables once its model
 * has loaded.
 *
 * @property {string} refText the ref, as a tool returned it (`e123`…)
 * @property {*} children the label the reply gave it
 * @return {ReactElement}
 */
export default function RefChip({refText, children}) {
  const viewer = useStore((state) => state.viewer)
  const model = useStore((state) => state.model)
  const rootElement = useStore((state) => state.rootElement)
  const isModelReady = useStore((state) => state.isModelReady)
  const modelPath = useStore((state) => state.modelPath)
  // Edits change what resolves: a created element appears, a deleted one goes.
  const editContext = useStore((state) => state.editContext)
  const editLog = useStore((state) => state.editLog)
  const messageModel = useContext(RefChipModelContext)
  const isOtherModel = typeof messageModel === 'string' && messageModel !== (modelPath ? modelIdentity(modelPath) : null)
  // describeRef reads the store itself; these are its re-resolve triggers.
  const link = useMemo(() => (isOtherModel ?
    {ok: false, reason: 'This element is in another model of this session. Open that model to jump to it.'} :
    describeRef(refText)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [refText, viewer, model, rootElement, isModelReady, isOtherModel, editContext, editLog])

  const onClick = (event) => {
    // Let the browser's own handling of a link win for open-in-new-tab.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    try {
      jumpToRef(refText)
    } catch {
      // The model changed under the click (unloaded, ref gone): nothing moved.
    }
  }

  const chip = (
    <Chip
      size='small'
      variant='outlined'
      icon={<ElementIcon/>}
      label={children}
      disabled={!link.ok}
      // A span, not Chip's default div, which can't sit inside a paragraph.
      {...(link.ok ? {component: 'a', href: link.permalink, onClick, clickable: true} : {component: 'span'})}
      data-testid={link.ok ? 'BotChat-RefChip' : 'BotChat-RefChip-Disabled'}
      data-ref={refText}
      sx={REF_CHIP_SX}
    />
  )
  // A disabled control swallows hover; the span carries the tooltip.
  return link.ok ? chip : <Tooltip title={link.reason}><span>{chip}</span></Tooltip>
}
