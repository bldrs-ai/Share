import PropTypes from 'prop-types'
import React, {ReactElement} from 'react'
import {reifyName} from '@bldrs-ai/ifclib'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {CHAT_TITLE} from '../../Containers/Shell/chatState'
import {canEditInChat, editInChat} from '../../Containers/Shell/editInChat'
import useExistInFeature from '../../hooks/useExistInFeature'
import useStore from '../../store/useStore'
import HideToggleButton from '../HideToggleButton'
import {
  EditOutlined as EditIcon,
  KeyboardArrowDown as NodeOpenIcon,
  KeyboardArrowRight as NodeClosedIcon,
} from '@mui/icons-material'


/**
 * @property {number} [minHeight] The least the row is tall (the new shell's
 *   phone tree, NavTreePanel's `rowMinHeight`). The label is stretched to
 *   it and its text centred, so the whole row height is the label's target.
 *   Without it the row is drawn as it always was.
 * @property {object} [layout] The new shell's row (NavTreePanel's hosted
 *   `rowLayout`, design/new/interface-shell.md §2.2, Follow-up C):
 *   `{indent, caretWidth, iconSize}` in px. With it the row is drawn as the
 *   mocks draw the path dropdown's tree (HostedNavTreeNode); without it, as
 *   it always was.
 * @return {ReactElement}
 */
export default function NavTreeNode({
  node,
  depth,
  isExpanded,
  isSelected,
  hasChildren,
  handleToggle,
  handleSelect,
  hasHideIcon,
  model,
  style,
  minHeight,
  layout,
}) {
  const handleLabelClick = (event) => handleSelect(event)

  const handleExpandClick = (event) => {
    event.stopPropagation()
    handleToggle(event)
  }

  // The HideToggleButton handles the hide/show logic internally
  const handleHideClick = (event) => event.stopPropagation()

  // Determine the label based on whether it's a type node or an element node
  const label = node.label || reifyName({properties: model}, node)
  const paddingLeft = 20 // Indentation for each tree depth

  const theme = useTheme()
  if (layout) {
    return (
      <HostedNavTreeNode
        node={node}
        label={label}
        depth={depth}
        isExpanded={isExpanded}
        isSelected={isSelected}
        hasChildren={hasChildren}
        hasHideIcon={hasHideIcon}
        handleLabelClick={handleLabelClick}
        handleExpandClick={handleExpandClick}
        handleHideClick={handleHideClick}
        style={style}
        minHeight={minHeight}
        layout={layout}
      />
    )
  }
  const hasMinHeight = minHeight !== undefined
  return (
    <div
      data-testid='NavTreeNode'
      // Stable test hooks: the label repeats across a reused part's
      // occurrences and selection is themed via backgroundColor, so e2e
      // asserts against these instead of text/colour. `data-is-selected`
      // is the per-occurrence highlight state (see step-occurrence-selection).
      data-node-label={label}
      // A STEP occurrence's path ('/'-joined NAUO ids), for e2e to find one
      // occurrence's row among a reused part's identically labelled ones.
      data-occurrence-path={Array.isArray(node.occurrencePath) ? node.occurrencePath.join('/') : undefined}
      data-express-id={node.expressID}
      data-is-selected={isSelected ? 'true' : 'false'}
      data-is-expanded={hasChildren ? (isExpanded ? 'true' : 'false') : undefined}
      style={{
        ...style,
        paddingLeft: depth * paddingLeft,
        display: 'flex',
        alignItems: hasMinHeight ? 'stretch' : 'flex-start', // Align items at the top for multiline labels
        ...(hasMinHeight ? {minHeight} : {}),
        backgroundColor: isSelected ? theme.palette.secondary.selected : 'transparent',
        cursor: 'pointer',
        // Rows are controls, not text: shift-click multi-selects, and without
        // this the browser also extends a text selection across the rows
        // (which selection-triggered extensions, e.g. Google Translate, then
        // pop up over). Copyable text stays in the Properties panel.
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      {/* Expand/Collapse Icon */}
      {hasChildren ? (
        <div
          data-testid='NavTreeNodeToggle'
          onClick={handleExpandClick}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              handleExpandClick(event)
            }
          }}
          role='button'
          tabIndex={0}
          style={{
            display: 'flex',
            alignItems: 'center',
          }}
        >
          {isExpanded ? (
            <NodeOpenIcon className='icon-share icon-nav-caret'/>
          ) : (
            <NodeClosedIcon className='icon-share icon-nav-caret'/>
          )}
        </div>
      ) : (
        <div style={{width: 24, marginRight: 8}}/>
      )}

      {/* Label */}
      <div
        id='NavTreeNodeLabelId'
        data-testid='NavTreeNodeLabel'
        onClick={handleLabelClick}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            handleLabelClick(event)
          }
        }}
        role='button'
        tabIndex={0}
        style={{
          flexGrow: 1,
          ...(hasMinHeight ? {display: 'flex', alignItems: 'center'} : {}),
          wordBreak: 'break-word', // Allow breaking long words
          whiteSpace: 'normal', // Enable multiline wrapping
          overflow: 'visible', // Ensure full rendering of the content
        }}
      >
        {label}
      </div>

      {/* Hide Icon */}
      {hasHideIcon && (
        <div
          style={{
            marginLeft: 'auto',
            paddingRight: '0.5rem',
            display: 'flex',
            alignItems: 'center',
          }}
          onClick={handleHideClick}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              handleHideClick(event)
            }
          }}
          role='button'
          tabIndex={0}
        >
          <HideToggleButton
            elementId={parseInt(node.expressID, 10)}
            occurrencePath={node.occurrencePath}
            geometryExpressId={node.ephemeral === true ? parseInt(node.expressID, 10) : null}
          />
        </div>
      )}
    </div>
  )
}

// The most of a hosted row's width its kind takes before it ellipsizes.
const KIND_MAX_WIDTH = '45%'


/**
 * A row of the new shell's tree (the path dropdown, design/new/interface-shell.md
 * §2.2, Follow-up C), drawn as the mocks draw it: the depth's indent, a caret
 * button in a fixed column (a leaf keeps the column empty, so labels line
 * up), then the row itself, one line tall: the name, ellipsized, and the
 * element's kind after it in the secondary ink (the prettified IFC type, or
 * a type group's count in the Type tab). The row's wash is the selection
 * (`secondary.selected`, the mocks' highlight) and the theme's hover.
 *
 * The behaviour and test hooks are NavTreeNode's: the same click, key and
 * hide handlers, the same `data-*` attributes and test ids, and the label
 * keeps `NavTreeNodeLabelId`, which NavTreePanel#RenderRow measures. The
 * eye stays where the element can be hidden; the mocks draw a cube there
 * for "in the scene", and the eye is shown on exactly those rows.
 *
 * The selected row also has the Edit pencil, as the selection's chip does,
 * while the assistant could edit it (Shell/editInChat.js): a click opens
 * the chat with `Edit <mention>: ` ready to finish. It acts on the
 * selection, which this row is, so its ref is the selection's, worked out
 * the one way the chip's is.
 *
 * @return {ReactElement}
 */
function HostedNavTreeNode({
  node,
  label,
  depth,
  isExpanded,
  isSelected,
  hasChildren,
  hasHideIcon,
  handleLabelClick,
  handleExpandClick,
  handleHideClick,
  style,
  minHeight,
  layout,
}) {
  const theme = useTheme()
  const isAssistOn = useExistInFeature('assist')
  const canEdit = useStore((state) => isSelected && canEditInChat(state))
  const {indent, caretWidth, iconSize} = layout
  const rowHeight = minHeight
  const kind = node.kind ?? ''
  const onEnterOrSpace = (handler) => (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      handler(event)
    }
  }
  return (
    <div
      data-testid='NavTreeNode'
      data-node-label={label}
      data-occurrence-path={Array.isArray(node.occurrencePath) ? node.occurrencePath.join('/') : undefined}
      data-express-id={node.expressID}
      data-is-selected={isSelected ? 'true' : 'false'}
      data-is-expanded={hasChildren ? (isExpanded ? 'true' : 'false') : undefined}
      style={{
        ...style,
        paddingLeft: depth * indent,
        display: 'flex',
        alignItems: 'center',
        ...(rowHeight !== undefined ? {minHeight: rowHeight} : {}),
        cursor: 'pointer',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      {hasChildren ? (
        <Box
          data-testid='NavTreeNodeToggle'
          onClick={handleExpandClick}
          onKeyDown={onEnterOrSpace(handleExpandClick)}
          role='button'
          tabIndex={0}
          aria-label={isExpanded ? `Collapse ${label}` : `Expand ${label}`}
          sx={{
            'flex': '0 0 auto',
            'width': caretWidth,
            'height': rowHeight,
            'display': 'flex',
            'alignItems': 'center',
            'justifyContent': 'center',
            'borderRadius': `${theme.shape.borderRadius}px`,
            'color': theme.palette.action.active,
            '&:hover': {backgroundColor: theme.palette.action.hover},
          }}
        >
          {isExpanded ?
            <NodeOpenIcon sx={{fontSize: iconSize}}/> :
            <NodeClosedIcon sx={{fontSize: iconSize}}/>}
        </Box>
      ) : (
        <Box aria-hidden='true' sx={{flex: '0 0 auto', width: caretWidth}}/>
      )}
      <Box
        id='NavTreeNodeLabelId'
        data-testid='NavTreeNodeLabel'
        onClick={handleLabelClick}
        onKeyDown={onEnterOrSpace(handleLabelClick)}
        role='button'
        tabIndex={0}
        title={kind ? `${label}. ${kind}` : label}
        sx={{
          'flex': '1 1 auto',
          'minWidth': 0,
          'height': rowHeight,
          'px': 1,
          'display': 'flex',
          'alignItems': 'center',
          'gap': 1,
          'borderRadius': `${theme.shape.borderRadius}px`,
          'backgroundColor': isSelected ? theme.palette.secondary.selected : 'transparent',
          '&:hover': {backgroundColor: isSelected ? theme.palette.secondary.selected : theme.palette.action.hover},
          ...theme.typography.body2,
        }}
      >
        <Box
          component='span'
          data-testid='NavTreeNodeName'
          sx={{flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}
        >
          {label}
        </Box>
        {kind && (
          <Box
            component='span'
            data-testid='NavTreeNodeKind'
            sx={{
              // The name comes first: the kind gives way past its share of
              // the row, and ellipsizes (the tooltip has both).
              flex: '0 1 auto',
              minWidth: 0,
              maxWidth: KIND_MAX_WIDTH,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: theme.palette.text.secondary,
              ...theme.typography.caption,
            }}
          >
            {kind}
          </Box>
        )}
      </Box>
      {(canEdit && isAssistOn) && (
        <Box
          onClick={(event) => {
            event.stopPropagation()
            editInChat(useStore.getState(), label)
          }}
          onKeyDown={onEnterOrSpace((event) => {
            event.preventDefault()
            event.stopPropagation()
            editInChat(useStore.getState(), label)
          })}
          role='button'
          tabIndex={0}
          aria-label={`Edit ${label} with ${CHAT_TITLE}`}
          title={`Edit with ${CHAT_TITLE}`}
          sx={{
            'flex': '0 0 auto',
            'height': rowHeight,
            'display': 'flex',
            'alignItems': 'center',
            'px': 0.5,
            'borderRadius': `${theme.shape.borderRadius}px`,
            'color': theme.palette.action.active,
            '&:hover': {backgroundColor: theme.palette.action.hover},
          }}
          data-testid='NavTreeNodeEdit'
        >
          <EditIcon sx={{fontSize: iconSize}}/>
        </Box>
      )}
      {hasHideIcon && (
        <Box
          onClick={handleHideClick}
          onKeyDown={onEnterOrSpace(handleHideClick)}
          role='button'
          tabIndex={0}
          sx={{flex: '0 0 auto', display: 'flex', alignItems: 'center', px: 0.5}}
        >
          <HideToggleButton
            elementId={parseInt(node.expressID, 10)}
            occurrencePath={node.occurrencePath}
            geometryExpressId={node.ephemeral === true ? parseInt(node.expressID, 10) : null}
          />
        </Box>
      )}
    </div>
  )
}


NavTreeNode.propTypes = {
  node: PropTypes.object.isRequired,
  depth: PropTypes.number.isRequired,
  isExpanded: PropTypes.bool.isRequired,
  isSelected: PropTypes.bool.isRequired,
  hasChildren: PropTypes.bool.isRequired,
  handleToggle: PropTypes.func.isRequired,
  handleSelect: PropTypes.func.isRequired,
  hasHideIcon: PropTypes.bool.isRequired,
  model: PropTypes.object.isRequired,
  style: PropTypes.object.isRequired,
  isNavTree: PropTypes.bool.isRequired, // Added isNavTree to propTypes
  minHeight: PropTypes.number,
  layout: PropTypes.shape({
    indent: PropTypes.number.isRequired,
    caretWidth: PropTypes.number.isRequired,
    iconSize: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
  }),
}
