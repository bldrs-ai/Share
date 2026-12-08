import Link from 'next/link'
import {Button, Typography} from '@mui/material'
import NewsShell from '@/components/news/NewsShell'


export default function BlogPostNotFound() {
  return (
    <NewsShell>
      <Typography component="h1" sx={{fontSize: 32, fontWeight: 500, mb: 2}}>
        Post not found
      </Typography>
      <Typography variant="body1" sx={{mb: 3}}>
        That post isn&apos;t here. It may have been moved or renamed.
      </Typography>
      <Button component={Link} href="/blog" variant="outlined" color="inherit">
        All news
      </Button>
    </NewsShell>
  )
}
