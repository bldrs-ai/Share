import {FEATURE_IMPLICATIONS as NON_REACT} from '../FeatureFlags'
import {FEATURE_IMPLICATIONS as REACT} from './useExistInFeature'


// `useExistInFeature` keeps a hand copy of FeatureFlags.js's implication map
// (it has drifted before: glbbatched and glbcollapse, ai-workspace.md D12).
// When the two disagree, the React path and `isFeatureEnabled` disagree on
// whether a flag is on, e.g. `?feature=shell2` turning `workspace` on for
// one and not the other (design/new/interface-shell.md §5).
describe('FEATURE_IMPLICATIONS mirrors', () => {
  it('are the same map in FeatureFlags.js and useExistInFeature.js', () => {
    expect(REACT).toEqual(NON_REACT)
  })

  it('both say shell2 implies workspace', () => {
    expect(NON_REACT.workspace).toContain('shell2')
    expect(REACT.workspace).toContain('shell2')
  })
})
