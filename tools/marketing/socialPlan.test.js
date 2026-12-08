import {DRIP_DAYS, PIN_DAYS, planSocial, weekday} from '../../marketing/scripts/socialPlan.mjs'


// The News social calendar's rules (marketing/SOCIAL.md): a major update is
// pinned for PIN_DAYS or until the next major replaces it; everything else
// drips out every DRIP_DAYS on weekdays, oldest first. Posts are synthetic.
const post = (date, update, slug = `${date}-${update}`) => ({slug, date, update, social: {hook: `hook ${slug}`}})


describe('marketing/socialPlan', () => {
  it('pins the newest past major on the start day and drips the rest oldest first', () => {
    const plan = planSocial([
      post('2026-01-05', 'minor'),
      post('2026-02-02', 'major'),
      post('2026-03-02', 'major'),
      post('2026-01-12', 'minor'),
    ], {start: '2026-03-09'}) // a Monday
    expect(plan[0]).toEqual({date: '2026-03-09', action: 'pin', slug: '2026-03-02-major'})
    const posts = plan.filter((e) => e.action === 'post').map((e) => e.slug)
    // The older major goes out in the drip, unpinned.
    expect(posts).toEqual(['2026-01-05-minor', '2026-01-12-minor', '2026-02-02-major'])
    expect(plan.find((e) => e.action === 'unpin')).toEqual(
      {date: '2026-03-23', action: 'unpin', slug: '2026-03-02-major'})
  })

  it('spaces drip posts by DRIP_DAYS and moves a weekend slot to Monday', () => {
    const plan = planSocial([post('2026-01-01', 'minor', 'a'), post('2026-01-02', 'minor', 'b')], {start: '2026-03-04'})
    const dates = plan.filter((e) => e.action === 'post').map((e) => e.date)
    // Wed + 3 = Sat → Mon 03-09; Mon + 3 = Thu 03-12.
    expect(dates).toEqual(['2026-03-09', '2026-03-12'])
    expect(DRIP_DAYS).toBe(3)
  })

  it('lets a later major take the pin on its own date, without an unpin in between', () => {
    const plan = planSocial(
      [post('2026-03-01', 'major', 'first'), post('2026-03-10', 'major', 'second')],
      {start: '2026-03-02'})
    expect(plan.filter((e) => e.action !== 'post')).toEqual([
      {date: '2026-03-02', action: 'pin', slug: 'first'},
      {date: '2026-03-10', action: 'pin', slug: 'second'},
      {date: `2026-03-${10 + PIN_DAYS}`, action: 'unpin', slug: 'second'},
    ])
  })

  it('holds a future minor until its own date, and leaves out drafts and posts with no hook', () => {
    const plan = planSocial(
      [
        post('2026-04-01', 'minor', 'future'),
        {slug: 'old', date: '2025-01-01'},
        {...post('2026-02-01', 'major', 'unlaunched'), draft: true},
      ],
      {start: '2026-03-02'})
    expect(plan).toEqual([{date: weekday('2026-04-01'), action: 'post', slug: 'future'}])
  })
})
