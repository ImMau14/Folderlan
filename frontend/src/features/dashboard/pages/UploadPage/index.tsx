import { useEffect, type FC } from "react"

import { useAuth } from "@auth/context/AuthContext"
import { useI18n } from "@i18n/context/I18nContext"
import { setPageName } from "@shared/utils/setPageName"

import DropZone from "./DropZone"
import FileQueue from "./FileQueue"
import { useTransfers } from "../../context/TransferContext"

export const UploadPage: FC = () => {
  const { user } = useAuth()
  const { t } = useI18n()
  const {
    uploads,
    addUploadFiles,
    removeUpload,
    toggleUpload,
    startAllUploads,
    pauseAllUploads,
    clearCompletedUploads,
  } = useTransfers()

  useEffect(() => {
    setPageName(t("menu.upload"))
  }, [t])

  return (
    <div className="grid grid-cols-1 gap-6 p-6 lg:h-full lg:min-h-0 lg:grid-cols-2 lg:grid-rows-[1fr]">
      {user && !user.can_upload ? (
        <div className="col-span-full flex flex-col items-center justify-center gap-4 py-16">
          <p className="font-body text-sm text-ui-text-muted">{t("upload.noPermission")}</p>
        </div>
      ) : (
        <>
          <DropZone onFilesChange={addUploadFiles} files={uploads.map((item) => item.file)} />

          <FileQueue
            files={uploads}
            onRemoveFile={removeUpload}
            onToggleFile={toggleUpload}
            onStartAll={startAllUploads}
            onPauseAll={pauseAllUploads}
            onClearCompleted={clearCompletedUploads}
          />
        </>
      )}
    </div>
  )
}

export default UploadPage
