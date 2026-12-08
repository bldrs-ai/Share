'use client'
import {useState} from 'react'
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Container,
  Grid,
  Link,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import CheckIcon from '@mui/icons-material/Check'
import RocketIcon from '@mui/icons-material/Rocket'
import StarIcon from '@mui/icons-material/Star'
import {PLANS} from '@/lib/pricingPlans.mjs'
import {VIEWER_PATH} from '@/lib/site'


/**
 * Pricing cards + monthly/yearly toggle. Client component because the toggle
 * needs React state — the surrounding page (metadata, JSON-LD, layout chrome)
 * stays in a server component.
 *
 * Every plan's copy comes from PLANS (lib/pricingPlans.mjs), whose allowances
 * are built from the enforced quota constants. Keep it that way: copy that
 * states a limit belongs in PLANS, not in this JSX, and the toggle changes
 * only the price.
 */
export default function PricingTiers() {
  const [isYearly, setIsYearly] = useState(false)

  return (
    <Box>
      {/* Toggle */}
      <Container maxWidth="md" sx={{textAlign: 'center', mb: 6}}>
        <Stack direction="row" alignItems="center" justifyContent="center" spacing={1}>
          <Typography variant="body1" sx={{opacity: isYearly ? 0.5 : 1, fontWeight: isYearly ? 400 : 700}}>
            Monthly
          </Typography>
          <Switch
            checked={isYearly}
            onChange={() => setIsYearly(!isYearly)}
            inputProps={{'aria-label': 'Toggle yearly pricing'}}
            sx={{
              '& .MuiSwitch-switchBase.Mui-checked': {color: 'shell.accent'},
              '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': {bgcolor: 'shell.accent'},
            }}
          />
          <Typography variant="body1" sx={{opacity: isYearly ? 1 : 0.5, fontWeight: isYearly ? 700 : 400}}>
            Yearly
          </Typography>
          {isYearly && (
            <Chip label="Save 10%" size="small" sx={{bgcolor: 'shell.accent', color: 'shell.accentContrast', fontWeight: 700, ml: 1}}/>
          )}
        </Stack>
      </Container>

      {/* Plan cards */}
      <Container maxWidth="lg" sx={{pb: 6}}>
        <Grid container spacing={3} alignItems="stretch">
          {PLANS.map((plan) => (
            <Grid item xs={12} md={4} key={plan.name}>
              <Card sx={{
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                bgcolor: 'shell.paper',
                border: plan.highlight ? 2 : 1,
                borderColor: plan.highlight ? 'shell.accent' : 'shell.edge',
                position: 'relative',
                overflow: 'visible',
                transition: 'border-color 0.2s',
                '&:hover': {borderColor: 'shell.accent'},
              }}>
                {plan.badge && (
                  <Chip
                    icon={<StarIcon/>}
                    label={plan.badge}
                    sx={{
                      position: 'absolute',
                      top: -12,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      bgcolor: 'shell.accent',
                      color: 'shell.accentContrast',
                      fontWeight: 700,
                      // The chip's icon takes its own colour by default.
                      '& .MuiChip-icon': {color: 'inherit'},
                    }}
                  />
                )}
                <CardContent sx={{p: 3, flex: 1, display: 'flex', flexDirection: 'column'}}>
                  <Typography variant="h5" sx={{fontWeight: 700, mb: 0.5}}>
                    {plan.name}
                  </Typography>
                  <Typography variant="body2" sx={{opacity: 0.6, mb: 2}}>
                    {plan.description}
                  </Typography>

                  <Box sx={{mb: 3}}>
                    <Stack direction="row" alignItems="baseline" spacing={0.5}>
                      <Typography variant="h3" sx={{fontWeight: 600}}>
                        ${isYearly ? Math.round(plan.yearlyPrice / 12) : plan.monthlyPrice}
                      </Typography>
                      <Typography variant="body2" sx={{opacity: 0.5}}>
                        /{plan.perMember ? 'member/month' : 'month'}
                      </Typography>
                    </Stack>
                    {isYearly && plan.yearlyPrice > 0 && (
                      <Typography variant="caption" sx={{opacity: 0.5}}>
                        ${plan.yearlyPrice}{plan.perMember ? '/member' : ''}/year billed annually
                      </Typography>
                    )}
                  </Box>

                  {plan.sections.map((section, si) => (
                    <Box key={si} sx={{mb: 2}}>
                      {section.heading && (
                        <Typography variant="subtitle2" sx={{fontWeight: 700, mb: 1, opacity: 0.9}}>
                          {section.heading}
                        </Typography>
                      )}
                      <Stack spacing={1}>
                        {section.features.map((feature) => (
                          <Stack
                            key={typeof feature === 'string' ? feature : feature.text}
                            direction="row"
                            spacing={1}
                            alignItems="flex-start"
                          >
                            <CheckIcon sx={{fontSize: 18, color: 'shell.accent', mt: 0.3, flexShrink: 0}}/>
                            {typeof feature === 'string' ?
                              <Typography variant="body2" sx={{opacity: 0.8}}>{feature}</Typography> :
                              <Typography variant="body2" sx={{opacity: 0.8}}>
                                {feature.text} (
                                <Link href={feature.link.href} sx={{color: 'shell.accent'}}>{feature.link.label}</Link>
                                )
                              </Typography>}
                          </Stack>
                        ))}
                      </Stack>
                    </Box>
                  ))}

                  <Box sx={{mt: 'auto', pt: 2}}>
                    <Button
                      href={VIEWER_PATH}
                      variant={plan.ctaVariant}
                      fullWidth
                      startIcon={plan.highlight ? <RocketIcon/> : undefined}
                      sx={plan.ctaVariant === 'contained' ? {
                        bgcolor: 'shell.accent',
                        color: 'shell.accentContrast',
                        fontWeight: 700,
                        '&:hover': {bgcolor: 'shell.accent', opacity: 0.9},
                      } : {
                        borderColor: 'shell.edge',
                        color: 'inherit',
                        fontWeight: 600,
                        '&:hover': {borderColor: 'shell.accent', color: 'shell.accent'},
                      }}
                    >
                      {plan.cta}
                    </Button>
                  </Box>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      </Container>
    </Box>
  )
}
