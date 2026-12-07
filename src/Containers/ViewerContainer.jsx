import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {Box} from '@mui/material'
import {useIsMobile} from '../Components/Hooks'
import {PlacemarkHandlers as placemarkHandlers} from '../Components/Markers/MarkerControl'
import useStore from '../store/useStore'
import useQuota from '../hooks/useQuota'
import QuotaLimitDialog from '../Components/Open/QuotaLimitDialog'
import AnonLimitDialog, {AnonLastFreeNotice} from '../Components/Open/AnonLimitDialog'
import {handleFileDrop, handleDragOverOrEnter, handleDragLeave, openTypedUpload} from '../app/dragAndDrop'
import {registerUploadOpener} from '../app/uploadOpener'


/** @return {ReactElement} */
export default function ViewerContainer() {
  const appPrefix = useStore((state) => state.appPrefix)
  const isModelReady = useStore((state) => state.isModelReady)
  const isOpfsAvailable = useStore((state) => state.isOpfsAvailable)
  const setAlert = useStore((state) => state.setAlert)
  const {onSceneSingleTap, onSceneDoubleTap} = placemarkHandlers()
  const vh = useStore((state) => state.vh)
  const isMobile = useIsMobile()

  const [, setIsDragActive] = useState(false)
  // In the store, not local state: OnboardingOverlay raises this same dialog
  // for a drop on it, and unmounts as it does (store/OpenSlice.js).
  const isDropQuotaDialogVisible = useStore((state) => state.isDropQuotaDialogVisible)
  const setIsDropQuotaDialogVisible = useStore((state) => state.setIsDropQuotaDialogVisible)

  const navigate = useNavigate()
  const {tier, record} = useQuota()

  /**
   * Handles file drop into drag-n-drop area
   *
   * @param {Event} event - The drop event
   */
  async function onDrop(event) {
    setIsDragActive(false)
    await handleFileDrop(event, navigate, appPrefix, isOpfsAvailable, setAlert, undefined, undefined, {
      record,
      onExceeded: () => setIsDropQuotaDialogVisible(true),
    })
  }

  // The assistant's `create.fromText` opens what it wrote through here, as a
  // drop on this container would be (app/uploadOpener.js). Registered once;
  // the ref hands it this render's navigate, quota and OPFS state.
  const uploadDeps = useRef(null)
  uploadDeps.current = {navigate, appPrefix, isOpfsAvailable, record, setIsDropQuotaDialogVisible}
  useEffect(() => registerUploadOpener((file, type) => {
    const deps = uploadDeps.current
    return openTypedUpload(file, type, {
      navigate: deps.navigate,
      appPrefix: deps.appPrefix,
      isOpfsAvailable: deps.isOpfsAvailable,
      quotaOptions: {record: deps.record, onExceeded: () => deps.setIsDropQuotaDialogVisible(true)},
    })
  }), [])


  return (
    <>
      <Box
        id='viewer-container'
        sx={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100vw',
          height: isMobile ? `${vh}px` : '100vh',
          margin: 0,
          padding: 0,
          textAlign: 'center',
        }}
        onMouseDown={async (event) => await onSceneSingleTap(event)}
        onDoubleClick={async (event) => await onSceneDoubleTap(event)}
        onDragOver={(event) => handleDragOverOrEnter(event, setIsDragActive)}
        onDragEnter={(event) => handleDragOverOrEnter(event, setIsDragActive)}
        onDragLeave={(event) => handleDragLeave(event, setIsDragActive)}
        onDrop={onDrop}
        data-testid='cadview-dropzone'
        data-model-ready={isModelReady}
      />
      <QuotaLimitDialog
        tier={tier}
        isOpen={isDropQuotaDialogVisible}
        onClose={() => setIsDropQuotaDialogVisible(false)}
      />
      <AnonLimitDialog/>
      <AnonLastFreeNotice/>
    </>
  )
}
