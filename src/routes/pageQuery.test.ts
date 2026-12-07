import {pageSearch, readSearchTerms, SEARCH_QUERY_PARAM, SEARCH_SCOPE_PARAM} from './pageQuery'


describe('routes/pageQuery', () => {
  it('names the search box\'s parameter', () => {
    expect(SEARCH_QUERY_PARAM).toBe('q')
  })

  describe('pageSearch', () => {
    it('is empty for no query', () => {
      expect(pageSearch('')).toBe('')
      expect(pageSearch('?')).toBe('')
    })

    it('keeps the page\'s terms as written', () => {
      expect(pageSearch('?feature=workspace,look&theme=dark')).toBe('?feature=workspace,look&theme=dark')
    })

    // #2453: a search is the model shown's, wherever it sits in the query.
    it('drops the search, first, middle or last', () => {
      expect(pageSearch('?q=Wall&feature=workspace')).toBe('?feature=workspace')
      expect(pageSearch('?feature=workspace&q=Wall&theme=dark')).toBe('?feature=workspace&theme=dark')
      expect(pageSearch('?feature=workspace&q=Wall')).toBe('?feature=workspace')
      expect(pageSearch('?q=')).toBe('')
      expect(pageSearch('?q')).toBe('')
    })

    // #2519: a search's scope is the model shown's too, and goes with it.
    it('drops the search\'s scope with it', () => {
      expect(pageSearch('?q=Wall&in=154&feature=workspace')).toBe('?feature=workspace')
      expect(pageSearch('?feature=workspace&in=o%3A10%2F20')).toBe('?feature=workspace')
    })

    it('matches the key exactly, not a prefix', () => {
      expect(pageSearch('?qa=1&q=Wall')).toBe('?qa=1')
    })

    it('keeps a key it cannot decode, as written, and still drops the search', () => {
      expect(pageSearch('?%FF=1&q=Wall&feature=workspace')).toBe('?%FF=1&feature=workspace')
      expect(pageSearch('?%&q=Wall')).toBe('?%')
    })
  })

  describe('readSearchTerms', () => {
    it('names the scope\'s parameter', () => {
      expect(SEARCH_SCOPE_PARAM).toBe('in')
    })

    it('reads the query and its scope, an IFC id or a STEP occurrence key', () => {
      expect(readSearchTerms('?q=%20Wall%20&in=154')).toEqual({query: 'Wall', scopeKey: '154'})
      expect(readSearchTerms(new URLSearchParams('q=Nut&in=o%3A10%2F20'))).toEqual({query: 'Nut', scopeKey: 'o:10/20'})
    })

    // Break-it: drop the null for a missing `in`, and every `?q=` link reads
    // as scoped to '' or 'null'.
    it('is the whole model without a scope, and nothing without a query', () => {
      expect(readSearchTerms('?q=Wall')).toEqual({query: 'Wall', scopeKey: null})
      expect(readSearchTerms('?q=Wall&in=')).toEqual({query: 'Wall', scopeKey: null})
      expect(readSearchTerms('?in=154')).toEqual({query: null, scopeKey: null})
      expect(readSearchTerms('?q=%20&in=154')).toEqual({query: null, scopeKey: null})
      expect(readSearchTerms('')).toEqual({query: null, scopeKey: null})
    })
  })
})
