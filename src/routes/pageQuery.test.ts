import {pageSearch, SEARCH_QUERY_PARAM} from './pageQuery'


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

    it('matches the key exactly, not a prefix', () => {
      expect(pageSearch('?qa=1&q=Wall')).toBe('?qa=1')
    })

    it('keeps a key it cannot decode, as written, and still drops the search', () => {
      expect(pageSearch('?%FF=1&q=Wall&feature=workspace')).toBe('?%FF=1&feature=workspace')
      expect(pageSearch('?%&q=Wall')).toBe('?%')
    })
  })
})
