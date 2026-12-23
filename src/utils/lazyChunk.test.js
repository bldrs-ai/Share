import {LAZY_CHUNK_ALERT, isLazyChunkError, lazyChunkAlert} from './lazyChunk'


describe('utils/lazyChunk', () => {
  it.each([
    ['Chromium', 'Failed to fetch dynamically imported module: https://bldrs.ai/spark.module-47UZAOGV.js'],
    ['Firefox', 'error loading dynamically imported module: https://bldrs.ai/spark.module-47UZAOGV.js'],
    ['Safari', 'Importing a module script failed.'],
  ])('recognises %s\'s message', (_, message) => {
    expect(isLazyChunkError(new TypeError(message))).toBe(true)
  })

  it.each([
    ['a failed model download', new TypeError('Failed to fetch')],
    ['a parse failure', new Error('Unexpected token')],
    ['null', null],
    ['undefined', undefined],
  ])('is not %s', (_, error) => {
    expect(isLazyChunkError(error)).toBe(false)
  })

  it('tells the user to refresh', () => {
    expect(lazyChunkAlert()).toEqual({type: LAZY_CHUNK_ALERT, message: expect.stringContaining('Refresh the page')})
  })
})
