# News: major and minor updates, and the social calendar

Every News post (`content/blog/*.mdx`) says how big its news is and what it
says on social. The site and the social calendar both read the same two
frontmatter fields, so a post is classified once.

```yaml
update: "major"        # or "minor"; unset reads as minor
social:
  hook: "One line for social: the number or the moment that makes someone click."
```

## Major or minor

**Major** is a release a user would notice without being told: a new way of
working (export, the assistant and the new interface once they launch) or a step change in speed
across the product. There's about one a month at most. **Minor** is
everything else: a format, a control, a fix worth telling, a measured win on
one path. When unsure, it's minor. The pin is worth more when it's rare.

On the site, `/blog` pins major updates at the top: the newest as a wide
card, older majors under it. Minor updates follow, grouped by year. Each
card's meta line says *Major update* when it is one.

## The calendar

`bun run social-plan` (from `marketing/`) prints the calendar from today;
`-- --start YYYY-MM-DD` picks another start and `-- --json` gives the raw
events. The rules (`scripts/socialPlan.mjs`, tested by
`tools/marketing/socialPlan.test.js`):

- **Pin.** A major update is posted and pinned on its date, or on the
  calendar's start day if it is the newest major from before then. It stays
  pinned for 14 days (`PIN_DAYS`), or until the next major takes the pin.
- **Drip.** Everything else is posted one at a time, every 3 days
  (`DRIP_DAYS`), oldest first, on weekdays only (a weekend slot moves to
  Monday). The first drip post waits one slot after an opening pin, so the
  pin has a few days to itself. An older major in the drip goes out
  unpinned.
- A post with no `social.hook` is left out (the two pre-2026 posts), and so
  is a draft (`draft: true`): a post about a feature that hasn't launched
  stays off the site and the calendar until the line is deleted.

The December 2026 catch-up: the newest published major
(`2026-11-17-render-on-demand-engine-workers-and-a-new-look`) is pinned on
the start day, and the other back-dated posts drip out under it, each
linking to its own page. The assistant post is a draft until the assistant
launches; the new interface gets its own major post when it launches. Posting itself is manual for
now: the calendar says what to post, when, with which hook, hashtags and URL.

## Writing a hook

- Lead with the number or the moment, not with "We're excited". For example:
  *"Parse to first mesh on a big IFC: 315,903 ms → 266 ms."*
- Leave room for the URL: under about 250 characters.
- No prices or internal costs (CLAUDE.md "Costs and pricing").
- No private model names, paths or customer names. Our sample and test
  models (Snowdon, PSB, Schependomlaan, Momentum, Arty Z7…) are fine.
