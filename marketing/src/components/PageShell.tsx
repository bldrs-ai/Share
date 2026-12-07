import {ReactNode} from 'react'
import {Box, Typography} from '@mui/material'
import SiteFooter from './SiteFooter'
import SiteGround from './SiteGround'
import SiteNav from './SiteNav'


/**
 * Standard page chrome for document pages (legal, help): the site ground,
 * nav, a reading column and the footer, in the shell2 landing page's look
 * (SiteGround). Hero/landing pages compose SiteGround + SiteNav +
 * SiteFooter directly so they can run edge-to-edge.
 *
 * @param title Page H1, rendered above children. Omit to render headerless.
 */
export default function PageShell({
  title,
  children,
}: {
  title?: string
  children: ReactNode
}) {
  return (
    <SiteGround>
      <SiteNav/>
      <Box
        component="main"
        sx={{
          flex: '1 0 auto',
          width: '100%',
          maxWidth: 760,
          mx: 'auto',
          px: {xs: 2, sm: 3},
          pt: {xs: 3, md: 6},
          pb: {xs: 6, md: 10},
          boxSizing: 'border-box',
        }}
      >
        {title && (
          <Typography component="h1" sx={{fontSize: {xs: 30, sm: 40}, fontWeight: 500, letterSpacing: '-0.015em', mb: 4}}>
            {title}
          </Typography>
        )}
        {children}
      </Box>
      <SiteFooter/>
    </SiteGround>
  )
}
