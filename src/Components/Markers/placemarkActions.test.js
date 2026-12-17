import {selectedMarkerHash, writeSelectedPlaceMarkHash} from './placemarkActions'


describe('placemarkActions', () => {
  const marker = {id: 5, commentId: 9, coordinates: [1, 2, 3, 0, 0, 1]}
  const noTemp = () => false

  it('selectedMarkerHash: coordinates, note, comment and camera', () => {
    expect(selectedMarkerHash(marker, 'c:1,2,3')).toBe('#m:1,2,3,0,0,1;i:5;ic:9;c:1,2,3')
    expect(selectedMarkerHash({id: 5, coordinates: [1, 2, 3]})).toBe('#m:1,2,3;i:5')
  })

  it('writes a note marker\'s hash, matching by note or comment id', () => {
    const location = {hash: ''}
    expect(writeSelectedPlaceMarkHash({
      selectedPlaceMarkId: 9, markers: [marker], isTemporaryMarker: noTemp, location,
    })).toBe(true)
    expect(location.hash).toBe('#m:1,2,3,0,0,1;i:5;ic:9')
  })

  it('writes a temporary marker\'s own id only when the PlaceMark holds it', () => {
    const location = {hash: ''}
    const args = {selectedPlaceMarkId: 'm:7', markers: [marker], location}
    expect(writeSelectedPlaceMarkHash({...args, isTemporaryMarker: noTemp})).toBe(false)
    expect(location.hash).toBe('')
    expect(writeSelectedPlaceMarkHash({...args, isTemporaryMarker: (id) => id === 'm:7'})).toBe(true)
    expect(location.hash).toBe('#m:7')
  })

  it.each([
    ['nothing selected', {selectedPlaceMarkId: null, markers: [marker]}],
    ['no markers', {selectedPlaceMarkId: 5, markers: []}],
  ])('writes nothing with %s', (_name, args) => {
    const location = {hash: ''}
    expect(writeSelectedPlaceMarkHash({...args, isTemporaryMarker: () => true, location})).toBe(false)
    expect(location.hash).toBe('')
  })
})
