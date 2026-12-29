/**
 * TransferDock — floating background transfer tray (downloads & uploads).
 *
 * Uses the same spring animation language and glass-smoked surface as
 * `ActionBar`, docked on the bottom-left on desktop (clear of both the
 * centered ActionBar and bottom-right toasts) and above BottomNav/ActionBar
 * on mobile.
 */
import { useEffect, useMemo, useState, type FC } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { AnimatePresence, motion, easeOut } from "framer-motion"
import {
  FaArrowDown,
  FaArrowUp,
  FaCheck,
  FaChevronDown,
  FaChevronUp,
  FaPause,
  FaPlay,
  FaRotateRight,
  FaTrashCan,
  FaXmark,
} from "react-icons/fa6"
import clsx from "clsx"

import { useI18n } from "@i18n/context/I18nContext"
import formatBytes from "@shared/utils/formatBytes"
import { useTransfers, type DownloadItem, type UploadQueueItem } from "../context/TransferContext"

const SPRING = { type: "spring" as const, damping: 20, stiffness: 300, mass: 1 }

function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return ""
  return `${formatBytes(bytesPerSec, 1)}/s`
}

export const TransferDock: FC = () => {
  const { t } = useI18n()
  const location = useLocation()
  const navigate = useNavigate()
  const {
    uploads,
    downloads,
    activeUploadCount,
    activeDownloadCount,
    pausedUploadCount,
    pausedDownloadCount,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    pauseAllDownloads,
    resumeAllDownloads,
    clearFinishedDownloads,
    toggleUpload,
    removeUpload,
    pauseAllUploads,
    startAllUploads,
    clearCompletedUploads,
  } = useTransfers()

  const [expanded, setExpanded] = useState(false)
  const [dismissedAt, setDismissedAt] = useState<string | null>(null)

  const isOnUploadPage = location.pathname.startsWith("/dashboard/upload")

  // Show uploads in the dock when any upload is active/paused/error, or when
  // away from the upload page and there are completed uploads to surface.
  const visibleUploads = useMemo(() => {
    const interesting = uploads.filter((u) => u.status !== "idle")
    if (isOnUploadPage) {
      return interesting.filter((u) => u.status === "uploading" || u.status === "paused")
    }
    return interesting
  }, [uploads, isOnUploadPage])

  const hasActive = activeDownloadCount > 0 || activeUploadCount > 0
  const hasPaused = pausedDownloadCount > 0 || pausedUploadCount > 0
  const hasItems = downloads.length > 0 || visibleUploads.length > 0

  // Compute a signature so dismissing only hides the current idle/completed set;
  // any new transfer immediately re-shows the dock.
  const signature = useMemo(() => {
    const dlSig = downloads.map((d) => `${d.fileId}:${d.status}`).join(",")
    const ulSig = visibleUploads.map((u) => `${u.key}:${u.status}`).join(",")
    return `${dlSig}|${ulSig}`
  }, [downloads, visibleUploads])

  useEffect(() => {
    if (hasActive && dismissedAt !== null) {
      setDismissedAt(null)
    }
  }, [hasActive, dismissedAt])

  const isVisible = hasItems && (hasActive || dismissedAt !== signature)

  // Collapse automatically when all items are cleared.
  useEffect(() => {
    if (!hasItems && expanded) {
      setExpanded(false)
    }
  }, [hasItems, expanded])

  // Aggregate progress & speed for the collapsed pill.
  const summary = useMemo(() => {
    const tracked = [
      ...downloads.filter((d) => d.status === "downloading" || d.status === "paused"),
      ...visibleUploads.filter((u) => u.status === "uploading" || u.status === "paused"),
    ]
    const avgProgress =
      tracked.length > 0
        ? Math.round(tracked.reduce((sum, item) => sum + item.progress, 0) / tracked.length)
        : 100
    const totalSpeed = downloads
      .filter((d) => d.status === "downloading")
      .reduce((sum, d) => sum + d.speedBytesPerSec, 0)
    const hasErrors =
      downloads.some((d) => d.status === "error") ||
      visibleUploads.some((u) => u.status === "error")
    const hasDone =
      downloads.some((d) => d.status === "done") || visibleUploads.some((u) => u.status === "done")

    return {
      avgProgress,
      totalSpeed,
      hasErrors,
      hasDone,
    }
  }, [downloads, visibleUploads])

  const headerLabel = useMemo(() => {
    const parts: string[] = []
    if (activeDownloadCount > 0) {
      parts.push(t("transfers.downloadingCount", { count: activeDownloadCount }))
    }
    if (activeUploadCount > 0) {
      parts.push(t("transfers.uploadingCount", { count: activeUploadCount }))
    }
    if (parts.length > 0) return parts.join(" · ")
    if (hasPaused) {
      return t("transfers.pausedCount", { count: pausedDownloadCount + pausedUploadCount })
    }
    if (summary.hasErrors) return t("transfers.withErrors")
    return t("transfers.allDone")
  }, [
    activeDownloadCount,
    activeUploadCount,
    pausedDownloadCount,
    pausedUploadCount,
    hasPaused,
    summary.hasErrors,
    t,
  ])

  const handlePauseAll = () => {
    pauseAllDownloads()
    pauseAllUploads()
  }

  const handleResumeAll = () => {
    resumeAllDownloads()
    if (pausedUploadCount > 0 || uploads.some((u) => u.status === "error")) {
      startAllUploads()
    }
  }

  const handleClearFinished = () => {
    clearFinishedDownloads()
    clearCompletedUploads()
  }

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.aside
          data-transfer-dock=""
          initial={{ y: 120, opacity: 0, scale: 0.96 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 120, opacity: 0, scale: 0.96 }}
          transition={SPRING}
          className={clsx(
            "glass-smoked fixed inset-x-3 bottom-[4.75rem] z-40 flex flex-col overflow-hidden rounded-2xl backdrop-blur-lg",
            "md:inset-x-auto md:bottom-6 md:left-[calc(250px+1.5rem)] md:w-[22rem]"
          )}
        >
          {/* Expanded list */}
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
                className="overflow-hidden border-b border-ui-border/60"
              >
                {/* Bulk controls */}
                <div className="flex items-center justify-between gap-2 p-3">
                  <span className="font-heading text-xs font-bold uppercase tracking-wider text-ui-text-muted">
                    {t("transfers.title")}
                  </span>
                  <div className="flex items-center gap-1">
                    {hasActive && (
                      <button
                        type="button"
                        onClick={handlePauseAll}
                        className="rounded-lg p-1.5 text-ui-text-muted transition-colors hover:bg-ui-front hover:text-ui-text"
                        title={t("transfers.pauseAll")}
                        aria-label={t("transfers.pauseAll")}
                      >
                        <FaPause className="h-3 w-3" />
                      </button>
                    )}
                    {hasPaused && (
                      <button
                        type="button"
                        onClick={handleResumeAll}
                        className="rounded-lg p-1.5 text-ui-text-muted transition-colors hover:bg-ui-front hover:text-ui-primary"
                        title={t("transfers.resumeAll")}
                        aria-label={t("transfers.resumeAll")}
                      >
                        <FaPlay className="h-3 w-3" />
                      </button>
                    )}
                    {summary.hasDone && (
                      <button
                        type="button"
                        onClick={handleClearFinished}
                        className="rounded-lg p-1.5 text-ui-text-muted transition-colors hover:bg-ui-front hover:text-ui-text"
                        title={t("transfers.clearDone")}
                        aria-label={t("transfers.clearDone")}
                      >
                        <FaTrashCan className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex max-h-64 flex-col gap-2 overflow-y-auto p-3 scrollbar scrollbar-rounded scrollbar-thin scrollbar-thumb-ui-border scrollbar-track-transparent sm:pr-0">
                  {/* Downloads section */}
                  {downloads.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <span className="px-1 font-body text-[11px] font-semibold uppercase tracking-wider text-ui-text-muted">
                        {t("transfers.downloads")} ({downloads.length})
                      </span>
                      <AnimatePresence initial={false}>
                        {downloads.map((item) => (
                          <DownloadRow
                            key={`dl-${item.fileId}`}
                            item={item}
                            onPause={() => pauseDownload(item.fileId)}
                            onResume={() => resumeDownload(item.fileId)}
                            onCancel={() => cancelDownload(item.fileId)}
                          />
                        ))}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Uploads section */}
                  {visibleUploads.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between px-1">
                        <span className="font-body text-[11px] font-semibold uppercase tracking-wider text-ui-text-muted">
                          {t("transfers.uploads")} ({visibleUploads.length})
                        </span>
                        {!isOnUploadPage && (
                          <button
                            type="button"
                            onClick={() => navigate("/dashboard/upload")}
                            className="font-body text-[11px] font-semibold text-ui-primary hover:underline"
                          >
                            {t("transfers.viewQueue")}
                          </button>
                        )}
                      </div>
                      <AnimatePresence initial={false}>
                        {visibleUploads.map((item) => (
                          <UploadRow
                            key={`ul-${item.key}`}
                            item={item}
                            onToggle={() => toggleUpload(item.key, item.status)}
                            onRemove={() => removeUpload(item.key)}
                          />
                        ))}
                      </AnimatePresence>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact summary bar */}
          <div className="flex items-center gap-3 p-3">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
              aria-expanded={expanded}
            >
              <span
                className={clsx(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white shadow-sm",
                  hasActive
                    ? "bg-ui-primary"
                    : summary.hasErrors
                      ? "bg-ui-danger"
                      : hasPaused
                        ? "bg-ui-warning"
                        : "bg-ui-success"
                )}
              >
                {hasActive ? (
                  activeDownloadCount >= activeUploadCount ? (
                    <FaArrowDown className="h-3.5 w-3.5 animate-bounce" />
                  ) : (
                    <FaArrowUp className="h-3.5 w-3.5 animate-bounce" />
                  )
                ) : hasPaused ? (
                  <FaPause className="h-3 w-3" />
                ) : summary.hasErrors ? (
                  <FaXmark className="h-3.5 w-3.5" />
                ) : (
                  <FaCheck className="h-3.5 w-3.5" />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-heading text-xs font-semibold text-ui-text">
                    {headerLabel}
                  </span>
                  <span className="shrink-0 font-body text-[11px] font-semibold tabular-nums text-ui-text-muted">
                    {hasActive && summary.totalSpeed > 0
                      ? `${formatSpeed(summary.totalSpeed)} · ${summary.avgProgress}%`
                      : `${summary.avgProgress}%`}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-ui-base/80">
                  <motion.div
                    className={clsx(
                      "h-full rounded-full",
                      hasActive
                        ? "bg-ui-primary"
                        : summary.hasErrors
                          ? "bg-ui-danger"
                          : hasPaused
                            ? "bg-ui-warning"
                            : "bg-ui-success"
                    )}
                    initial={{ width: "0%" }}
                    animate={{ width: `${summary.avgProgress}%` }}
                    transition={{ duration: 0.2, ease: easeOut }}
                  />
                </div>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="rounded-full p-1.5 text-ui-text-muted transition-colors hover:bg-ui-front hover:text-ui-text"
                aria-label={expanded ? t("transfers.collapse") : t("transfers.expand")}
                title={expanded ? t("transfers.collapse") : t("transfers.expand")}
              >
                {expanded ? (
                  <FaChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <FaChevronUp className="h-3.5 w-3.5" />
                )}
              </button>
              {!hasActive && (
                <button
                  type="button"
                  onClick={() => {
                    setExpanded(false)
                    setDismissedAt(signature)
                  }}
                  className="rounded-full p-1.5 text-ui-text-muted transition-colors hover:bg-ui-front hover:text-ui-text"
                  aria-label={t("transfers.dismiss")}
                  title={t("transfers.dismiss")}
                >
                  <FaXmark className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}

function DownloadRow({
  item,
  onPause,
  onResume,
  onCancel,
}: {
  item: DownloadItem
  onPause: () => void
  onResume: () => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const isDownloading = item.status === "downloading"
  const isPaused = item.status === "paused"
  const isError = item.status === "error"
  const isDone = item.status === "done"

  const subtitle = isDone
    ? t("transfers.status.done")
    : isError
      ? item.error || t("transfers.status.error")
      : isPaused
        ? `${t("transfers.status.paused")} · ${item.progress}%`
        : `${formatBytes(item.receivedBytes, 1)}${
            item.totalBytes > 0 ? ` / ${formatBytes(item.totalBytes, 1)}` : ""
          }${item.speedBytesPerSec > 0 ? ` · ${formatSpeed(item.speedBytesPerSec)}` : ""}`

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.18 }}
      className="flex flex-col gap-1.5 rounded-xl border border-ui-border/50 bg-ui-front/90 p-2.5 shadow-sm"
    >
      <div className="flex items-center gap-2">
        <FaArrowDown className="h-3 w-3 shrink-0 text-ui-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate font-body text-xs font-semibold text-ui-text" title={item.name}>
            {item.name}
          </p>
          <p
            className={clsx(
              "truncate font-body text-[11px]",
              isError ? "text-ui-danger" : "text-ui-text-muted"
            )}
            title={subtitle}
          >
            {subtitle}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {isDownloading && (
            <button
              type="button"
              onClick={onPause}
              className="rounded-lg p-1.5 text-ui-text-muted transition-colors hover:bg-ui-base hover:text-ui-warning"
              title={t("transfers.pause")}
              aria-label={t("transfers.pause")}
            >
              <FaPause className="h-3 w-3" />
            </button>
          )}
          {(isPaused || isError) && (
            <button
              type="button"
              onClick={onResume}
              className="rounded-lg p-1.5 text-ui-primary transition-colors hover:bg-ui-base"
              title={isError ? t("transfers.retry") : t("transfers.resume")}
              aria-label={isError ? t("transfers.retry") : t("transfers.resume")}
            >
              {isError ? <FaRotateRight className="h-3 w-3" /> : <FaPlay className="h-3 w-3" />}
            </button>
          )}
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1.5 text-ui-text-muted transition-colors hover:bg-ui-base hover:text-ui-danger"
            title={isDone ? t("transfers.dismiss") : t("transfers.cancel")}
            aria-label={isDone ? t("transfers.dismiss") : t("transfers.cancel")}
          >
            <FaXmark className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-ui-back">
        <motion.div
          className={clsx(
            "h-full rounded-full",
            isDone
              ? "bg-ui-success"
              : isError
                ? "bg-ui-danger"
                : isPaused
                  ? "bg-ui-warning"
                  : "bg-ui-primary"
          )}
          initial={{ width: "0%" }}
          animate={{ width: `${item.progress}%` }}
          transition={{ duration: 0.18, ease: easeOut }}
        />
      </div>
    </motion.div>
  )
}

function UploadRow({
  item,
  onToggle,
  onRemove,
}: {
  item: UploadQueueItem
  onToggle: () => void
  onRemove: () => void
}) {
  const { t } = useI18n()
  const isUploading = item.status === "uploading"
  const isPaused = item.status === "paused"
  const isError = item.status === "error"
  const isDone = item.status === "done"

  const subtitle = isDone
    ? t("transfers.status.done")
    : isError
      ? item.error || t("transfers.status.error")
      : isPaused
        ? `${t("transfers.status.paused")} · ${item.progress}%`
        : `${t("transfers.status.uploading")} · ${item.progress}%`

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.18 }}
      className="flex flex-col gap-1.5 rounded-xl border border-ui-border/50 bg-ui-front/90 p-2.5 shadow-sm"
    >
      <div className="flex items-center gap-2">
        <FaArrowUp className="h-3 w-3 shrink-0 text-ui-success" aria-hidden />
        <div className="min-w-0 flex-1">
          <p
            className="truncate font-body text-xs font-semibold text-ui-text"
            title={item.file.name}
          >
            {item.file.name}
          </p>
          <p
            className={clsx(
              "truncate font-body text-[11px]",
              isError ? "text-ui-danger" : "text-ui-text-muted"
            )}
            title={subtitle}
          >
            {subtitle}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {!isDone && (
            <button
              type="button"
              onClick={onToggle}
              className="rounded-lg p-1.5 text-ui-primary transition-colors hover:bg-ui-base"
              title={
                isUploading
                  ? t("transfers.pause")
                  : isError
                    ? t("transfers.retry")
                    : t("transfers.resume")
              }
              aria-label={
                isUploading
                  ? t("transfers.pause")
                  : isError
                    ? t("transfers.retry")
                    : t("transfers.resume")
              }
            >
              {isUploading ? (
                <FaPause className="h-3 w-3" />
              ) : isError ? (
                <FaRotateRight className="h-3 w-3" />
              ) : (
                <FaPlay className="h-3 w-3" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            className="rounded-lg p-1.5 text-ui-text-muted transition-colors hover:bg-ui-base hover:text-ui-danger"
            title={isDone ? t("transfers.dismiss") : t("transfers.cancel")}
            aria-label={isDone ? t("transfers.dismiss") : t("transfers.cancel")}
          >
            <FaXmark className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-ui-back">
        <motion.div
          className={clsx(
            "h-full rounded-full",
            isDone
              ? "bg-ui-success"
              : isError
                ? "bg-ui-danger"
                : isPaused
                  ? "bg-ui-warning"
                  : "bg-ui-success"
          )}
          initial={{ width: "0%" }}
          animate={{ width: `${item.progress}%` }}
          transition={{ duration: 0.18, ease: easeOut }}
        />
      </div>
    </motion.div>
  )
}

export default TransferDock
