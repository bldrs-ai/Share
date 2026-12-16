import React, {ReactElement} from 'react'
import {useNavigate} from 'react-router-dom'
import useStore from '../../store/useStore'
import useQuota from '../../hooks/useQuota'
import {ControlButton} from '../Buttons'
import OpenModelDialog from './OpenModelDialog'
import QuotaBadge from './QuotaBadge'
import {FolderOpen as FolderOpenIcon} from '@mui/icons-material'


/**
 * Displays Open Model dialog
 *
 * @return {ReactElement}
 */
export default function OpenModelControl() {
  const isOpenModelVisible = useStore((state) => state.isOpenModelVisible)
  const setIsOpenModelVisible = useStore((state) => state.setIsOpenModelVisible)

  const {used, limit, tier} = useQuota()

  const navigate = useNavigate()

  return (
    <ControlButton
      title='Open Models and Samples'
      icon={
        <QuotaBadge used={used} limit={limit} tier={tier}>
          <FolderOpenIcon className='icon-share'/>
        </QuotaBadge>
      }
      isDialogDisplayed={isOpenModelVisible}
      setIsDialogDisplayed={setIsOpenModelVisible}
      dataTestId='control-button-open'
      placement='bottom'
    >
      <OpenModelDialog
        isDialogDisplayed={isOpenModelVisible}
        setIsDialogDisplayed={setIsOpenModelVisible}
        navigate={navigate}
      />
    </ControlButton>
  )
}
