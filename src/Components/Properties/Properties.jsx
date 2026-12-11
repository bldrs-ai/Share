import React, {ReactElement, useEffect, useState} from 'react'
import {captureException} from '@sentry/react'
import {decodeIFCString} from '@bldrs-ai/ifclib'
import {Box, Button, Paper, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {useIsMobile} from '../Hooks'
import NoContent from '../NoContent'
import Toggle from '../Toggle'
import {isReportedRehydrateFailure} from '../../app/reportRehydrateFailure'
import {panelText} from '../../Containers/Shell/panelText'
import {PANEL_BUTTON_DESKTOP, TOUCH_TARGET} from '../../Containers/Shell/shellLayout'
import useStore from '../../store/useStore'
import {selectReadModel} from '../../store/IFCSlice'
import {hexToRgba} from '../../utils/color'
import ExpansionPanel from './ExpansionPanel'
import {PropertiesLook, createPropertyTable, createPropertyTables} from './itemProperties'


/** Shown in place of a property table that could not be built. */
export const PROPERTIES_UNAVAILABLE_MESSAGE = 'Properties for this element are not available.'


/** The hosted body's line while the first table is still being read */
export const PROPERTIES_LOADING_MESSAGE = 'Loading properties…'


/**
 * The hosted body's monospace (the redesign's "mono for data": property
 * labels and values). The theme names no mono token, so this is the stack the
 * load report card uses (LoadReport/LoadReportCard.jsx).
 */
const MONO = 'monospace'


/**
 * The hosted body's label column, from the mocks: 96px on a desktop, 104px
 * on a phone. The value takes the rest of the panel's width.
 */
const LABEL_WIDTH_DESKTOP = 96
const LABEL_WIDTH_PHONE = 104


/** Between the label and value columns */
const COLUMN_GAP = '12px'


/** The hosted body's padding: 12px, 16px on the left, as Notes' (shellLayout.js NOTES_BODY_PAD) */
export const HOSTED_BODY_PAD = '12px 12px 12px 16px'


/**
 * Properties displays IFC element properties and possibly PropertySets
 *
 * @property {boolean} [isHosted] The new shell's body (`?feature=shell2`,
 *   interface-shell.md "Follow-up AE: Properties in the new look", #2583): the
 *   same table, drawn flat on the host's surface in the shell's own type,
 *   labels and values in mono, sets as labelled sections. The top bar's
 *   dropdown, the pinned panel and the phone sheet all draw this one body.
 *   The old shell's card (false) is unchanged.
 * @return {ReactElement}
 */
export default function Properties({isHosted = false}) {
  // The indexed model while geometry still streams, so a row picked in the
  // tree before the load finishes shows its properties (open-205 #2029).
  const model = useStore(selectReadModel)
  const element = useStore((state) => state.selectedElement)
  // Tracks the GLB cache writer's in-flight state. Set by `Loader.js`'s
  // wrapper around `exportAndCacheGlb` (true before scheduling, false in
  // the writer's `.finally`). When true, the panel renders an affordance
  // explaining why hover-pick / camera-controls may feel slightly laggy
  // immediately after the first load of a fresh source. Cleared on cache
  // hit (no writer fired) so the affordance only shows when actually
  // relevant. See `src/store/IFCSlice.js#isCacheWriteInFlight`.
  const isCacheWriteInFlight = useStore((state) => state.isCacheWriteInFlight)
  // Debounced show flag. Small models' writes complete in well under
  // 250ms; we don't want the affordance to flash briefly for them — only
  // sticky-show it when the wait is actually long enough to be noticed.
  // 250ms is a few frames at 60Hz — under that the user is unlikely to
  // even notice hover-pick lag, so no need to explain it.
  const [showCacheAffordance, setShowCacheAffordance] = useState(false)
  const [propTable, setPropTable] = useState(null)
  const [psetsList, setPsetsList] = useState(null)
  const [expandAll, setExpandAll] = useState(false)

  const theme = useTheme()
  const isMobile = useIsMobile()

  useEffect(() => {
    if (!isCacheWriteInFlight) {
      setShowCacheAffordance(false)
      return undefined
    }
    const NOTICEABLE_LATENCY_MS = 250
    const timer = setTimeout(() => setShowCacheAffordance(true), NOTICEABLE_LATENCY_MS)
    return () => clearTimeout(timer)
  }, [isCacheWriteInFlight])

  useEffect(() => {
    // Guarded against out-of-order resolution: this effect awaits twice
    // (entity fetch, then property-set assembly), and property sets can
    // take far longer for a deep container than for the element clicked
    // after it. Without the guard a slow earlier run resolved last and
    // overwrote the panel — clicking a storey then its parent building
    // left the storey's properties on screen, contradicting the
    // NavTree highlight and the breadcrumb.
    let isStale = false
    ;(async () => {
      if (model && element) {
        // Resolve `element` to the full IFC entity before rendering.
        // `selectedElement` is a spatial-tree node — for cache-miss
        // IFC it carries only Name/LongName/GlobalId handles
        // (CadView loads the tree with Conway's `'names'` mode); for
        // cache-hit GLB it's the slim whitelist {expressID, type,
        // Name, LongName, children} captured by `bldrsSpatialTree.js`.
        // `model.getItemProperties(expressID)` returns the full entity
        // in both cases (wit-three's IFCModel prototype on cache-miss;
        // the cached BLDRS_element_properties closure on cache-hit),
        // so we route through it to keep the panel identical across
        // backends.
        let fullElement = element
        // An element the user created has no entity in the source. Its id
        // is minted clear of the tree's and the geometry's ids only, so it
        // can equal some other source entity's (a shape definition, say),
        // and a read by id would show that entity under this selection.
        // What the selection carries is all there is (editedTree.js
        // #createdElementProperties), and there are no property sets.
        const isCreated = Boolean(
          useStore.getState().editContext?.backend.createdElement?.(element.expressID))
        if (!isCreated &&
            typeof model.getItemProperties === 'function' &&
            element.expressID !== undefined) {
          try {
            const fetched = await model.getItemProperties(element.expressID)
            if (fetched) {
              fullElement = fetched
            }
          } catch (e) {
            // Fall back to the spatial-tree node — better than a
            // crash if the cached payload is missing this id.
            console.warn('Properties: getItemProperties failed; using selected element directly', e)
          }
        }
        if (isStale) {
          return
        }
        let table
        try {
          table = await createPropertyTable(model, fullElement)
        } catch (e) {
          // A table that cannot be built says so, rather than leaving the
          // PREVIOUS element's properties on screen under this selection.
          // (A throw while rendering is PropertiesPanel's ErrorBoundary's.)
          console.warn('Properties: could not build the property table', e)
          // Reported, as the unhandled rejection this used to be was (Sentry's
          // GlobalHandlers), so the next bad reference shape is still heard.
          reportBuildFailure(e, 'table', element)
          table = isHosted ?
            <HostedLine>{PROPERTIES_UNAVAILABLE_MESSAGE}</HostedLine> :
            <NoContent message={PROPERTIES_UNAVAILABLE_MESSAGE}/>
        }
        if (isStale) {
          return
        }
        setPropTable(table)
        let psets = null
        try {
          psets = isCreated ? null : await createPsetsList(model, fullElement, expandAll, isHosted)
        } catch (e) {
          console.warn('Properties: could not build the property sets', e)
          reportBuildFailure(e, 'psets', element)
        }
        if (isStale) {
          return
        }
        setPsetsList(psets)
      }
    })()
    return () => {
      isStale = true
    }
  }, [model, element, expandAll, isHosted])

  if (isHosted) {
    return (
      <HostedProperties
        isMobile={isMobile}
        showCacheAffordance={showCacheAffordance}
        propTable={propTable}
        psetsList={psetsList}
        expandAll={expandAll}
        onToggleExpandAll={() => setExpandAll(!expandAll)}
      />
    )
  }

  const propSeparatorBorderOpacity = 0.3
  const propSeparatorColor = hexToRgba(theme.palette.primary.contrastText, propSeparatorBorderOpacity)
  return (
    <Paper
      elevation={1}
      sx={{
        'padding': '0.5em',
        'paddingBottom': isMobile ? '80px' : '0px',
        '& td': {
          verticalAlign: 'top',
          cursor: 'pointer',
          padding: '3px 0',
          borderBottom: `.2px solid ${propSeparatorColor}`,
        },
        // Members of a list of nested tables (UAxes, ...): spacing and a hairline.
        '& .prop-member + .prop-member': {
          marginTop: '3px',
          paddingTop: '3px',
          borderTop: `.2px solid ${propSeparatorColor}`,
        },
        '& .prop-nested': {
          paddingLeft: '8px',
        },
        '& table': {
          // Auto layout: Row sizes the label column to its content (capped)
          // and gives the rest to the value column (Share#2075).
          tableLayout: 'auto',
          width: '100%',
          overflow: 'hidden',
          borderSpacing: 0,
        },
      }}
    >
      {showCacheAffordance && <CacheWriteAffordance/>}
      {propTable}
      {psetsList && psetsList.length > 0 &&
        <Box sx={{
          marginTop: '10px',
        }}
        >
          <Typography
            variant='h3'
            sx={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            Property sets
            <Toggle
              checked={expandAll}
              onChange={() => setExpandAll(!expandAll)}
            />
          </Typography>
          {psetsList}
        </Box>
      }
    </Paper>
  )
}


/**
 * The new shell's body (see Properties' `isHosted`). No card, no hairline
 * under each row and no "Property sets" heading: the host draws the surface
 * and the title (the redesign README's rule 1). Sets follow the element's
 * own rows, each a section with its label; "Expand all" only where there is
 * more than one set to expand.
 *
 * @property {boolean} isMobile A phone's sizes
 * @property {boolean} showCacheAffordance The cache writer is busy
 * @property {ReactElement|null} propTable The element's own rows, null while read
 * @property {Array<ReactElement>|null} psetsList One panel per set
 * @property {boolean} expandAll Every set open
 * @property {Function} onToggleExpandAll Flips expandAll
 * @return {ReactElement}
 */
function HostedProperties({isMobile, showCacheAffordance, propTable, psetsList, expandAll, onToggleExpandAll}) {
  const theme = useTheme()
  const text = panelText(isMobile)
  const labelWidth = isMobile ? LABEL_WIDTH_PHONE : LABEL_WIDTH_DESKTOP
  const look = {
    labelWidth: `${labelWidth}px`,
    columnGap: COLUMN_GAP,
    labelSx: {
      fontFamily: MONO,
      fontSize: text.smallTextSize,
      lineHeight: `${text.lineHeight}px`,
      fontWeight: 'fontWeightRegular',
      color: 'text.secondary',
    },
    valueSx: {fontFamily: MONO, fontSize: text.textSize, lineHeight: `${text.lineHeight}px`, color: 'text.primary'},
  }
  const setCount = psetsList?.length ?? 0
  return (
    <PropertiesLook.Provider value={look}>
      <Box
        sx={{
          'padding': HOSTED_BODY_PAD,
          'fontSize': text.textSize,
          'lineHeight': `${text.lineHeight}px`,
          '& table': {
            tableLayout: 'auto',
            width: '100%',
            borderSpacing: 0,
          },
          // Rows sit flat, a 4px gap between them and no hairline (rule 2).
          '& td': {
            verticalAlign: 'top',
            padding: '2px 0',
          },
          // Members of a list of nested tables keep one hairline between them,
          // from the theme's divider.
          '& .prop-member + .prop-member': {
            marginTop: '4px',
            paddingTop: '4px',
            borderTop: `1px solid ${theme.palette.divider}`,
          },
          '& .prop-nested': {
            paddingLeft: '8px',
          },
        }}
        data-testid='HostedProperties'
      >
        {showCacheAffordance && <CacheWriteAffordance fontSize={text.smallTextSize}/>}
        {propTable ?? <HostedLine>{PROPERTIES_LOADING_MESSAGE}</HostedLine>}
        {setCount > 0 &&
          <Box sx={{mt: 1}}>
            {setCount > 1 &&
              <Box sx={{display: 'flex', justifyContent: 'flex-end'}}>
                <Button
                  variant='text'
                  size='small'
                  onClick={onToggleExpandAll}
                  aria-pressed={expandAll}
                  sx={{
                    minHeight: isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP,
                    fontSize: text.smallTextSize,
                    textTransform: 'none',
                    color: 'text.secondary',
                  }}
                  data-testid='Properties-ExpandAll'
                >
                  {expandAll ? 'Collapse all' : 'Expand all'}
                </Button>
              </Box>
            }
            {psetsList}
          </Box>
        }
      </Box>
    </PropertiesLook.Provider>
  )
}


/**
 * One line of secondary text in the hosted body: an empty, loading or error
 * state (the redesign README's rule 7: no icon, no card).
 *
 * @property {ReactElement|string} children The line's text
 * @return {ReactElement}
 */
export function HostedLine({children}) {
  const text = panelText(useIsMobile())
  return (
    <Typography variant='body2' sx={{color: 'text.secondary', fontSize: text.textSize, lineHeight: `${text.lineHeight}px`}}>
      {children}
    </Typography>
  )
}


/**
 * Send a failed property build to Sentry. Console output is not captured
 * there (loadProgress.js says why), so the panel's catches must report
 * explicitly or the failure is seen by no one.
 *
 * @param {Error} error
 * @param {string} part 'table' or 'psets'
 * @param {object} element the selected element
 */
function reportBuildFailure(error, part, element) {
  // An evicted engine that could not be reopened (open-t200 slice 4) was
  // reported where it failed, once (session/modelSession.js#ensureEngine).
  if (isReportedRehydrateFailure(error)) {
    return
  }
  captureException(error, {tags: {component: 'Properties', part}, extra: {expressID: element?.expressID}})
}


/**
 * Small status row shown while the GLB cache writer is in flight.
 * Renders inline above the properties table so the user knows why
 * hover-pick / camera-controls may feel slightly laggy immediately
 * after the first load of a fresh source. The writer is fire-and-
 * forget for the rendered model already on screen; it's the next
 * load of the same source that benefits.
 *
 * Kept inline (rather than a child Snackbar / global toast) so the
 * affordance lives where the user naturally looks during initial
 * model exploration — the Properties panel.
 *
 * @return {ReactElement}
 */
function CacheWriteAffordance({fontSize}) {
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 0',
        marginBottom: '4px',
        opacity: 0.7,
      }}
      data-testid='CacheWriteAffordance'
    >
      <Box
        sx={{
          'width': '8px',
          'height': '8px',
          'borderRadius': '50%',
          'backgroundColor': 'currentColor',
          'opacity': 0.5,
          'animation': 'pulseDot 1.2s ease-in-out infinite',
          '@keyframes pulseDot': {
            '0%, 100%': {opacity: 0.3},
            '50%': {opacity: 0.9},
          },
        }}
      />
      <Typography variant='caption' sx={{lineHeight: 1.2, fontSize}}>
        Caching for next load…
      </Typography>
    </Box>
  )
}


/**
 * @param {object} model IFC model
 * @param {object} element IFC element
 * @param {boolean} expandAll React state expansion toggle
 * @param {boolean} [isHosted] the new shell's look, whose first set opens
 * @return {Promise<Array<ReactElement>>} One panel per property set, so an
 *   element with none gives an empty list (and no sets heading)
 */
export async function createPsetsList(model, element, expandAll, isHosted = false) {
  const psets = await model.getPropertySets(element.expressID)
  // One resolve for every set: under the engine worker that is one request,
  // not one per set and one per property in each (Share#2070).
  const tables = await createPropertyTables(model, psets.map((ps) => ({record: ps, isPset: true})))
  // The list itself, not wrapped in another array: wrapped, its length was
  // always 1, so the sets heading showed for an element with none (#2583).
  return psets.map((ps, ndx) => (
    <ExpansionPanel
      key={`pset-${ndx}`}
      summary={decodeIFCString(ps.Name.value) || 'Property Set'}
      detail={tables[ndx]}
      expandState={expandAll}
      isHosted={isHosted}
      isInitiallyOpen={isHosted && ndx === 0}
    />
  ))
}
