/**
 * File card in upload queue with progress bar and actions.
 */

import { type FC } from "react"
import { motion, easeOut } from "framer-motion"
import { FaFile, FaPlay, FaStop } from "react-icons/fa6"
import { IoClose } from "react-icons/io5"

import formatBytes from "@shared/utils/formatBytes"
import { useI18n } from "@i18n/context/I18nContext"

export type UploadQueueStatus = "idle" | "uploading" | "paused" | "done" | "error"

interface FileContainerProps {
  file: File
  percent?: number
  status: UploadQueueStatus
  error?: string
  onToggleStartPause: () => void
  onRemove: () => void
}

export const FileContainer: FC<FileContainerProps> = ({
  file,
  percent = 0,
  status,
  error,
  onToggleStartPause,
  onRemove,
}) => {
  const isUploading = status === "uploading"
  const isDone = status === "done"
  const isError = status === "error"
  const { t } = useI18n()

  return (
    <article className="flex flex-col gap-2 rounded-2xl border-2 border-ui-border-muted bg-ui-front p-3 shadow-sm transition-transform duration-100 hover:scale-105 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="shrink-0 rounded-xl border-2 border-ui-border-muted bg-ui-base p-2">
          <FaFile className="text-xl text-ui-primary" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-body text-sm font-semibold tracking-wide text-ui-text">
            {file.name}
          </h3>
          <p className="text-xs font-medium text-ui-text-muted">{formatBytes(file.size)}</p>
        </div>
        <div className="hidden shrink-0 text-xs font-medium text-ui-text-muted sm:block">
          {isError
            ? t("upload.file.error")
            : isDone
              ? t("upload.file.completed")
              : status === "uploading"
                ? `${t("transfers.status.uploading")} · ${Math.round(percent)}%`
                : status === "paused"
                  ? t("transfers.status.paused")
                  : t("transfers.status.idle")}
        </div>
      </div>

      <div className="flex items-center gap-2 sm:shrink-0">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-ui-back sm:w-28">
          <motion.div
            className={isError ? "h-full bg-ui-danger" : "h-full bg-ui-success"}
            initial={{ width: "0%" }}
            animate={{ width: `${percent}%` }}
            transition={{ duration: 0.2, ease: easeOut }}
            aria-valuenow={Math.round(percent)}
            role="progressbar"
          />
        </div>

        <div className="flex gap-1">
          <button
            onClick={onToggleStartPause}
            aria-pressed={isUploading}
            disabled={isDone}
            className="rounded-lg p-1.5 text-ui-primary transition-colors hover:bg-ui-base disabled:opacity-40"
            aria-label={
              isUploading
                ? t("upload.file.pauseUpload")
                : isDone
                  ? t("upload.file.restartNotAvailable")
                  : isError
                    ? t("upload.file.retryUpload")
                    : t("upload.file.startResume")
            }
            title={
              isUploading
                ? t("upload.file.pause")
                : isDone
                  ? t("upload.file.completed")
                  : isError
                    ? t("upload.file.retryUpload")
                    : t("upload.file.startResume")
            }
          >
            {isUploading ? (
              <FaStop className="text-sm" aria-hidden />
            ) : (
              <FaPlay className="text-sm" aria-hidden />
            )}
            <span className="sr-only">
              {isUploading ? t("upload.file.pause") : t("upload.file.start")}
            </span>
          </button>

          <button
            onClick={onRemove}
            className="rounded-lg p-1.5 text-ui-danger transition-colors hover:bg-ui-base"
            aria-label={t("upload.file.remove")}
            title={t("upload.file.remove")}
          >
            <IoClose className="text-sm" aria-hidden />
            <span className="sr-only">{t("upload.file.remove")}</span>
          </button>
        </div>
      </div>

      {isError && error ? (
        <p className="truncate text-xs text-ui-danger" title={error}>
          {error}
        </p>
      ) : null}
    </article>
  )
}

export default FileContainer
