import fs from 'fs'
import path from 'path'
import React from 'react'
import {act, render} from '@testing-library/react'
import useStore from '../store/useStore'
import ViewerLinks from './ViewerLinks'


const mockUseCameraLink = jest.fn()
const mockUsePlacemarks = jest.fn()
jest.mock('../Components/Camera/useCameraLink', () => ({
  __esModule: true, default: () => mockUseCameraLink(),
}))
jest.mock('../Components/Markers/usePlacemarks', () => ({
  __esModule: true, default: (binding) => mockUsePlacemarks(binding),
}))


describe('ViewerLinks', () => {
  const context = {name: 'context'}
  const postProcessor = {name: 'postProcessor'}
  const model = {name: 'model'}

  beforeEach(() => {
    jest.clearAllMocks()
    useStore.setState({viewer: {context, postProcessor}, isModelReady: true, model})
  })

  it('runs the camera link, and the placemarks with the viewer\'s binding once the model is ready', () => {
    const {container} = render(<ViewerLinks/>)
    expect(container.textContent).toBe('')
    expect(mockUseCameraLink).toHaveBeenCalled()
    expect(mockUsePlacemarks).toHaveBeenLastCalledWith({context, postProcessor, oppositeObjects: [model]})
  })

  it('holds the placemarks back while the model loads, and releases them as it starts to', () => {
    render(<ViewerLinks/>)
    act(() => useStore.setState({isModelReady: false}))
    expect(mockUsePlacemarks).toHaveBeenLastCalledWith(null)
    expect(mockUseCameraLink).toHaveBeenCalled()
  })
})


// The link's lifecycle must not depend on which shell draws its controls:
// the connectors are mounted by CadView, once, and by nothing else.
describe('where the viewer links are mounted', () => {
  const SRC = path.resolve(__dirname, '..')
  const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8')

  /**
   * @param {string} dir under src/
   * @param {Array<string>} out
   * @return {Array<string>} non-test source files, relative to src/
   */
  function sources(dir, out = []) {
    for (const entry of fs.readdirSync(path.join(SRC, dir), {withFileTypes: true})) {
      const rel = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') {
          sources(rel, out)
        }
      } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
        out.push(rel)
      }
    }
    return out
  }

  it('CadView mounts <ViewerLinks/> once', () => {
    expect(read('Containers/CadView.jsx').match(/<ViewerLinks\/>/g)).toHaveLength(1)
  })

  it('no other file mounts the camera or placemark connectors, in either shell', () => {
    // An import or a call, not a mention in a comment.
    const mounts = /import [^\n]*\b(use(CameraLink|Placemarks)|ViewerLinks)\b[^\n]* from|\buse(CameraLink|Placemarks)\(/
    const users = sources('.').filter((rel) => mounts.test(read(rel)))
    expect(users.sort()).toEqual([
      'Components/Camera/useCameraLink.js',
      'Components/Markers/usePlacemarks.js',
      'Containers/CadView.jsx',
      'Containers/ViewerLinks.jsx',
    ])
  })
})
