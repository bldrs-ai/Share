import React, {Children, ReactElement, cloneElement} from 'react'
import {Badge} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {UNSEEN_NEVER, UNSEEN_NEW} from '../utils/unseen'


/** The largest count drawn; more reads "99+", as MUI's own Badge `max`. */
export const UNSEEN_MAX = 99


/**
 * @param {string} label The child's own name, e.g. "News"
 * @param {{kind: string, count: (number|undefined)}|null} state
 * @return {string} what a screen reader hears for the child: "News",
 *   "News, new" (never seen) or "News, 3 new". The full count, also
 *   past UNSEEN_MAX.
 */
export function unseenLabel(label, state) {
  if (state?.kind === UNSEEN_NEVER) {
    return `${label}, new`
  }
  if (state?.kind === UNSEEN_NEW) {
    return `${label}, ${state.count} new`
  }
  return label
}


/**
 * A badge for what the user hasn't seen in a list that grows (News today;
 * chats and issues later). Three states, from utils/unseen.js#unseenState
 * (most clients get it from hooks/useUnseen.js):
 *
 * - never seen: a dot, no number;
 * - N new: the number, "99+" past UNSEEN_MAX;
 * - nothing new, or no state yet (null): no badge drawn; the root stays,
 *   so the child doesn't move between states.
 *
 * The drawn badge is hidden from screen readers; instead the one child
 * gets `aria-label` from unseenLabel, so the state is part of its name
 * ("News, 3 new"). It knows nothing about any one list.
 *
 * @property {{kind: string, count: (number|undefined)}|null} state The list's state
 * @property {string} label The child's name without the badge
 * @property {string} [color] A palette key with a `main` ('accent',
 *   'primary', 'secondary', 'error', 'success', ...); the text takes
 *   `getContrastText` of it, in light and dark themes alike
 * @property {object} [sx] For the badge's root, applied in every state
 * @property {ReactElement} children One element, which takes the name
 * @return {ReactElement}
 */
export default function UnseenBadge({state, label, color = 'primary', sx = {}, children, ...props}) {
  const theme = useTheme()
  // `data-unseen` says which state was drawn, `none` included, and is
  // absent while there is no state: a test can tell "nothing new" from
  // "not known yet", which look the same.
  const child = cloneElement(Children.only(children), {
    'aria-label': unseenLabel(label, state),
    'data-unseen': state?.kind,
  })
  const isDot = state?.kind === UNSEEN_NEVER
  const isCount = state?.kind === UNSEEN_NEW
  // The root is drawn in every state, the badge hidden (`invisible`) when
  // there is nothing to show, so the child keeps its place and the `sx`
  // margin whether the list is in or not: returning the bare child dropped
  // `sx`, and the link moved once the badge appeared (#2608 review).
  const main = theme.palette[color].main
  return (
    <Badge
      variant={isDot ? 'dot' : 'standard'}
      badgeContent={isCount ? state.count : null}
      invisible={!isDot && !isCount}
      max={UNSEEN_MAX}
      slotProps={{badge: {'aria-hidden': true}}}
      sx={{
        ...sx,
        '& .MuiBadge-badge': {
          backgroundColor: main,
          color: theme.palette.getContrastText(main),
        },
      }}
      {...props}
    >
      {child}
    </Badge>
  )
}
