import PropTypes from 'prop-types'
import React, {ReactElement} from 'react'
import {reifyName} from '@bldrs-ai/ifclib'
import {useTheme} from '@mui/material/styles'
import HideToggleButton from '../HideToggleButton'
import {
  KeyboardArrowDown as NodeOpenIcon,
  KeyboardArrowRight as NodeClosedIcon,
} from '@mui/icons-material'


/**
 * @property {number} [minHeight] The least the row is tall (the new shell's
 *   phone tree, NavTreePanel's `rowMinHeight`). The label is stretched to
 *   it and its text centred, so the whole row height is the label's target.
 *   Without it the row is drawn as it always was.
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
}
