import {PANEL_PREFIXES, panelsInLinkOrder} from './tabbedPanelsOrder'


describe('Containers/tabbedPanelsOrder', () => {
  const KEYS = ['apps', 'nav', 'notes', 'props', 'bot', 'versions']

  it('names a prefix for each of the tabbed panels', () => {
    expect(Object.keys(PANEL_PREFIXES)).toEqual(KEYS)
  })

  it('adds a link\'s panels in the link\'s order, so its last one is shown', () => {
    expect(panelsInLinkOrder(['apps', 'notes'], '#c:1,2,3;i:;apps:railing')).toEqual(['notes', 'apps'])
    expect(panelsInLinkOrder(['apps', 'notes'], '#apps:railing;c:1,2,3;i:')).toEqual(['apps', 'notes'])
    expect(panelsInLinkOrder(['apps', 'nav', 'notes'], 'apps:;i:4;n:')).toEqual(['apps', 'notes', 'nav'])
  })

  it('does not take one prefix for another that starts the same', () => {
    // `i` (Notes) must not match inside `iso` or another set's value.
    expect(panelsInLinkOrder(['apps', 'notes'], '#i:;d:iso=i;apps:')).toEqual(['notes', 'apps'])
  })

  it('keeps a panel with no token before those the link names, and a lone panel as it is', () => {
    expect(panelsInLinkOrder(['apps', 'notes'], '#apps:')).toEqual(['notes', 'apps'])
    expect(panelsInLinkOrder(['apps', 'notes'], '')).toEqual(['apps', 'notes'])
    expect(panelsInLinkOrder(['props'], '#p:')).toEqual(['props'])
    expect(panelsInLinkOrder([], '#apps:')).toEqual([])
  })
})
