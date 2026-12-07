import type {Metadata} from 'next'
import {ReactNode} from 'react'
import {Box, Link as MuiLink, Typography} from '@mui/material'
import PageShell from '@/components/PageShell'


// The viewer's assistant settings link here (`src/Components/Bot/BotSettings.tsx`
// ASSISTANT_MODELS_HREF, Share#2509): the background the panel no longer
// carries in its own text. Says how prices work, never an amount; the
// amounts are OpenRouter's and the pricing page's. The design behind each
// statement is design/new/ai-workspace.md §6 (tiers, credits, free models,
// the Pro picker), §8 (a key of your own) and §10 (what leaves the browser).

const TITLE = 'The Assistant’s Models'
const DESCRIPTION =
  'Which models answer in the Bldrs assistant, how credits are charged, what ' +
  'free models trade off, and how your own OpenRouter key is kept.'

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: {canonical: '/help/assistant-models'},
  openGraph: {title: TITLE, description: DESCRIPTION, type: 'article'},
  twitter: {card: 'summary', title: TITLE, description: DESCRIPTION},
}


/**
 * A section heading with an anchor.
 *
 * @param id The anchor
 * @param children Heading text
 */
function Section({id, children}: {id: string, children: ReactNode}) {
  return (
    <Typography id={id} variant="h3" component="h2" sx={{mt: 5, mb: 1.5, scrollMarginTop: '5rem'}}>
      {children}
    </Typography>
  )
}


/** An unordered list in the site's list rhythm (as MdxContent's `ul`). */
function Bullets({children}: {children: ReactNode}) {
  return <Box component="ul" sx={{pl: 3, my: 2, '& li': {mb: 0.75}}}>{children}</Box>
}


/** A list item set in body type. */
function Item({children}: {children: ReactNode}) {
  return <Typography component="li" variant="body1">{children}</Typography>
}


export default function AssistantModelsPage() {
  return (
    <PageShell title={TITLE}>
      <Typography variant="body1">
        The assistant in Share answers through OpenRouter, which reaches many model
        providers. This page explains the choices in the assistant&apos;s settings:
        which model answers, what it costs, and what happens to your prompts.
      </Typography>

      <Section id="default">The standard models</Section>
      <Typography variant="body1">
        Unless you choose otherwise, a model Bldrs picked answers, with two fallbacks
        if it is busy. They are low-cost models chosen for calling the viewer&apos;s
        tools well. Every request asks the provider not to store your prompts or
        train on them, and OpenRouter sends it only to providers it records as
        agreeing.
      </Typography>

      <Section id="credits">Credits</Section>
      <Typography variant="body1">
        Each plan includes AI credits. A request uses credits equal to what it
        actually cost: the provider&apos;s price per token, as OpenRouter lists it,
        for the tokens the request sent and received. Longer conversations and
        larger models use more. When your credits run out, the assistant says so
        and offers the next step for your plan. See{' '}
        <MuiLink href="/pricing">Pricing</MuiLink> for what each plan includes.
      </Typography>

      <Section id="free-models">Free models (experimental)</Section>
      <Typography variant="body1">
        Turning on free models routes your requests to models that cost no credits.
        The trade-offs:
      </Typography>
      <Bullets>
        <Item>They share one pool with every other free-model user, so a request can
          be slowed, rate-limited or refused when the pool is busy.</Item>
        <Item>Replies can be slower or weaker than the standard models&apos;.</Item>
        <Item>Bldrs asks every provider not to store or train on your prompts, but
          free providers set their own terms and change them often. They may log
          your prompts or train on them, so don&apos;t send anything sensitive.</Item>
      </Bullets>
      <Typography variant="body1">
        While free models are on, the model menu waits: your choice there applies
        again when you turn them off.
      </Typography>

      <Section id="choosing">Choosing a model (Pro)</Section>
      <Typography variant="body1">
        Pro adds a menu of models from OpenRouter&apos;s live catalogue. Each shows
        its price per million tokens, input and then output, as OpenRouter lists it,
        rounded up so a shown price never understates one; your credits are charged
        what each request actually costs. Only models that can answer without the
        provider keeping your prompts are listed. If the live list can&apos;t be
        read, the menu shows the standard models only.
      </Typography>

      <Section id="your-key">Your own OpenRouter key</Section>
      <Typography variant="body1">
        A key is optional. Without one, the assistant uses Bldrs&apos; hosted models
        within your plan&apos;s credits. With one:
      </Typography>
      <Bullets>
        <Item>The assistant answers with the standard model on your OpenRouter
          account, and OpenRouter bills that account; your plan&apos;s credits
          aren&apos;t used.</Item>
        <Item>Your OpenRouter privacy settings decide which providers may see your
          prompts: Bldrs can&apos;t set them for your key.</Item>
        <Item>The key is kept in the memory of the browser tab you entered it in,
          and forgotten when you reload. It is sent to OpenRouter and nowhere
          else.</Item>
      </Bullets>
      <Typography variant="body1">
        To go back to the hosted models, clear the key in the assistant&apos;s
        settings.
      </Typography>

      <Section id="what-leaves">What leaves your browser</Section>
      <Typography variant="body1">
        Your model&apos;s files never leave your browser through the assistant. What
        it sends is the conversation and what its tools read from the model:
        element names, types, property values, counts and sizes. The hosted
        assistant passes these through Bldrs&apos; relay without storing them, then
        to OpenRouter and the provider that answers.{' '}
        <MuiLink href="/privacy">Privacy</MuiLink>.
      </Typography>
    </PageShell>
  )
}
