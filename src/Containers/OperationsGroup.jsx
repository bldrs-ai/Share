import React, {ReactElement} from 'react'
import {Divider, Stack} from '@mui/material'
import AppsControl from '../Components/Apps/AppsControl'
import CameraControl from '../Components/Camera/CameraControl'
import EarthControl from '../Components/Earth/EarthControl'
import MarkerControl from '../Components/Markers/MarkerControl'
import NotesControl from '../Components/Notes/NotesControl'
import ProfileControl from '../Components/Profile/ProfileControl'
import PropertiesControl from '../Components/Properties/PropertiesControl'
import ShareControl from '../Components/Share/ShareControl'
import useExistInFeature from '../hooks/useExistInFeature'
import useStore from '../store/useStore'


/**
 * OperationsGroup contains tools for profile, sharing, notes and properties
 *
 * @return {ReactElement}
 */
export default function OperationsGroup() {
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const isLoginEnabled = useStore((state) => state.isLoginEnabled)
  const isNotesEnabled = useStore((state) => state.isNotesEnabled)
  const isPropertiesEnabled = useStore((state) => state.isPropertiesEnabled)
  const isShareEnabled = useStore((state) => state.isShareEnabled)
  const selectedElement = useStore((state) => state.selectedElement)
  const isAnElementSelected = selectedElement !== null
  // Under the workspace shell, Profile / Apps / Share close the TopBar
  // instead of heading this column (#1665, #1992).
  const isWorkspaceEnabled = useExistInFeature('workspace')

  // required for MarkerControl
  const viewer = useStore((state) => state.viewer)
  const isModelReady = useStore((state) => state.isModelReady)
  const model = useStore((state) => state.model)

  return (
    <Stack
      sx={{
        pointerEvents: 'none',
        alignItems: 'flex-end',
      }}
    >
      {!isWorkspaceEnabled &&
       <Stack direction='row' sx={{pointerEvents: 'auto'}}>
         {isLoginEnabled && <ProfileControl/>}
         {isAppsEnabled && <AppsControl/>}
         {isShareEnabled && <ShareControl/>}
       </Stack>}
      <Stack sx={{pointerEvents: 'auto', height: '100%'}}>
        <Divider/>
        {isNotesEnabled && <NotesControl/>}
        {isPropertiesEnabled && isAnElementSelected && <PropertiesControl/>}
        {/* Only while the grounded model has the Earth under it (view-310). */}
        <EarthControl/>
        {(viewer && isModelReady) && (
          <MarkerControl
            context={viewer.context ? viewer.context : null}
            oppositeObjects={[model ? model : null]}
            postProcessor={viewer ? viewer.postProcessor : null}
            data-testid='markerControl'
          />
        )}
        {/* Invisible */}
        <CameraControl/>
      </Stack>
    </Stack>
  )
}
