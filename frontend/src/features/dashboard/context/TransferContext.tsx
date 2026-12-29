/**
 * TransferContext — dashboard-wide state manager for uploads and downloads.
 *
 * Keeps upload/download queues alive across route changes inside `/dashboard`
 * so navigating away never loses progress or hides background transfers.
 *
 * - Uploads use `ApiClient` (axios) with cancel tokens for pause/cancel.
 * - Downloads use streaming `fetch` + `ReadableStream` + `AbortController`
 *   with HTTP `Range` requests so downloads show real-time progress, speed,
 *   and support true pause/resume against Actix-web's `NamedFile`.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { CancelTokenSource } from "axios"

import { useAuth } from "@auth/context/AuthContext"
import { useToast } from "@toast/context/ToastContext"
import { useI18n } from "@i18n/context/I18nContext"
import { envConfig } from "@shared/config/env"
import ApiClient from "@shared/utils/ApiClient"
import type { FileItem } from "@shared/utils/ApiClient/types"

export type UploadQueueStatus = "idle" | "uploading" | "paused" | "done" | "error"
export type DownloadStatus = "downloading" | "paused" | "done" | "error"

export interface UploadQueueItem {
  key: string
  file: File
  progress: number
  status: UploadQueueStatus
  error?: string
}

export interface DownloadItem {
  fileId: number
  name: string
  mimeType: string | null
  totalBytes: number
  receivedBytes: number
  progress: number
  speedBytesPerSec: number
  status: DownloadStatus
  error?: string
}

interface DownloadChunkState {
  chunks: BlobPart[]
  receivedBytes: number
  totalBytes: number
  mimeType: string | null
  filename: string
}

interface UploadBatchState {
  inFlight: Set<string>
  success: number
  failed: number
}

interface TransferContextValue {
  // Uploads
  uploads: UploadQueueItem[]
  activeUploadCount: number
  pausedUploadCount: number
  addUploadFiles: (files: File[]) => void
  removeUpload: (key: string) => void
  pauseUpload: (key: string) => void
  startUpload: (key: string) => void
  toggleUpload: (key: string, status: UploadQueueStatus) => void
  startAllUploads: () => void
  pauseAllUploads: () => void
  clearCompletedUploads: () => void

  // Downloads
  downloads: DownloadItem[]
  activeDownloadCount: number
  pausedDownloadCount: number
  getDownload: (fileId: number) => DownloadItem | undefined
  startDownload: (file: FileItem) => void
  startDownloads: (files: FileItem[]) => void
  pauseDownload: (fileId: number) => void
  resumeDownload: (fileId: number) => void
  cancelDownload: (fileId: number) => void
  dismissDownload: (fileId: number) => void
  pauseAllDownloads: () => void
  resumeAllDownloads: () => void
  clearFinishedDownloads: () => void
}

const TransferContext = createContext<TransferContextValue | undefined>(undefined)

const getFileKey = (file: File) => `${file.name}-${file.size}-${file.lastModified}`

const createUploadItem = (file: File): UploadQueueItem => ({
  key: getFileKey(file),
  file,
  progress: 0,
  status: "idle",
})

function parseFilenameFromHeader(header: string | null): string | undefined {
  if (!header) return undefined
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim())
    } catch {
      // Fall back to standard filename
    }
  }
  const match = header.match(/filename\s*=\s*"([^"]+)"/i) ?? header.match(/filename\s*=\s*([^;]+)/i)
  return match?.[1]?.trim() || undefined
}

function parseTotalFromContentRange(header: string | null): number | undefined {
  if (!header) return undefined
  const match = header.match(/\/(\d+)\s*$/)
  if (!match?.[1]) return undefined
  const total = Number(match[1])
  return Number.isFinite(total) && total > 0 ? total : undefined
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // Delay revocation so browsers finish initiating the save stream on large files.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function TransferProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth()
  const { toast } = useToast()
  const { t } = useI18n()

  const apiClient = useMemo(() => {
    const client = new ApiClient()
    if (token) client.setToken(token)
    return client
  }, [token])

  // ── Upload state & refs ───────────────────────────────────────────────
  const [uploads, setUploads] = useState<UploadQueueItem[]>([])
  const uploadsRef = useRef<UploadQueueItem[]>(uploads)
  uploadsRef.current = uploads

  const uploadCancelMapRef = useRef<Map<string, CancelTokenSource>>(new Map())
  const uploadGenRef = useRef<Map<string, number>>(new Map())
  const uploadBatchRef = useRef<UploadBatchState>({
    inFlight: new Set(),
    success: 0,
    failed: 0,
  })

  // ── Download state & refs ─────────────────────────────────────────────
  const [downloads, setDownloads] = useState<DownloadItem[]>([])
  const downloadsRef = useRef<DownloadItem[]>(downloads)
  downloadsRef.current = downloads

  const downloadControllersRef = useRef<Map<number, AbortController>>(new Map())
  const downloadChunksRef = useRef<Map<number, DownloadChunkState>>(new Map())
  const downloadGenRef = useRef<Map<number, number>>(new Map())

  const updateUpload = useCallback((key: string, patch: Partial<UploadQueueItem>) => {
    setUploads((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }, [])

  const updateDownload = useCallback((fileId: number, patch: Partial<DownloadItem>) => {
    setDownloads((prev) =>
      prev.map((item) => (item.fileId === fileId ? { ...item, ...patch } : item))
    )
  }, [])

  // Cancel everything cleanly if the user logs out or loses auth token.
  useEffect(() => {
    if (token) return

    uploadCancelMapRef.current.forEach((source) => source.cancel("Session ended"))
    uploadCancelMapRef.current.clear()
    uploadGenRef.current.clear()
    uploadBatchRef.current = { inFlight: new Set(), success: 0, failed: 0 }
    setUploads([])

    downloadControllersRef.current.forEach((controller) => controller.abort())
    downloadControllersRef.current.clear()
    downloadChunksRef.current.clear()
    downloadGenRef.current.clear()
    setDownloads([])
  }, [token])

  // Abort active requests if the provider itself unmounts (e.g. leaving dashboard).
  useEffect(() => {
    const uploadCancels = uploadCancelMapRef.current
    const downloadControllers = downloadControllersRef.current
    return () => {
      uploadCancels.forEach((source) => source.cancel("Unmounted"))
      uploadCancels.clear()
      downloadControllers.forEach((controller) => controller.abort())
      downloadControllers.clear()
    }
  }, [])

  // ── Upload actions ────────────────────────────────────────────────────

  const flushUploadBatchSummary = useCallback(() => {
    const batch = uploadBatchRef.current
    if (batch.inFlight.size > 0) return

    const total = batch.success + batch.failed
    if (total === 0) return

    if (batch.failed === 0) {
      toast({
        type: "success",
        title: t("upload.toast.uploadSummary"),
        description: t("upload.toast.uploadSummaryAll", { count: batch.success }),
        duration: 5000,
      })
    } else {
      toast({
        type: batch.failed === total ? "error" : "warning",
        title: t("upload.toast.uploadSummary"),
        description: t("upload.toast.uploadSummaryPartial", {
          success: String(batch.success),
          total: String(total),
          failed: String(batch.failed),
        }),
        duration: 6000,
      })
    }

    batch.success = 0
    batch.failed = 0
  }, [toast, t])

  const addUploadFiles = useCallback((incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return
    setUploads((prev) => {
      const next = [...prev]
      for (const file of incomingFiles) {
        const key = getFileKey(file)
        if (!next.some((item) => item.key === key)) {
          next.push(createUploadItem(file))
        }
      }
      return next
    })
  }, [])

  const removeUpload = useCallback(
    (key: string) => {
      uploadGenRef.current.set(key, (uploadGenRef.current.get(key) ?? 0) + 1)
      const source = uploadCancelMapRef.current.get(key)
      if (source) {
        source.cancel("Upload cancelled by user")
        uploadCancelMapRef.current.delete(key)
      }
      uploadBatchRef.current.inFlight.delete(key)
      setUploads((prev) => prev.filter((item) => item.key !== key))
      flushUploadBatchSummary()
    },
    [flushUploadBatchSummary]
  )

  const pauseUpload = useCallback(
    (key: string) => {
      const source = uploadCancelMapRef.current.get(key)
      if (source) {
        uploadGenRef.current.set(key, (uploadGenRef.current.get(key) ?? 0) + 1)
        source.cancel("Upload paused by user")
        uploadCancelMapRef.current.delete(key)
      }
      uploadBatchRef.current.inFlight.delete(key)
      updateUpload(key, { status: "paused" })
      flushUploadBatchSummary()
    },
    [updateUpload, flushUploadBatchSummary]
  )

  const startUpload = useCallback(
    async (key: string) => {
      const item = uploadsRef.current.find((u) => u.key === key)
      if (!item || item.status === "done" || item.status === "uploading") return

      if (!token) {
        toast({
          type: "error",
          title: t("upload.toast.authRequired"),
          description: t("upload.toast.authRequiredDesc"),
          duration: 4000,
        })
        updateUpload(key, { status: "idle" })
        return
      }

      const gen = (uploadGenRef.current.get(key) ?? 0) + 1
      uploadGenRef.current.set(key, gen)

      const source = apiClient.createCancelToken()
      uploadCancelMapRef.current.set(key, source)
      uploadBatchRef.current.inFlight.add(key)

      updateUpload(key, { status: "uploading", progress: 0, error: undefined })

      let lastReportAt = 0
      const result = await apiClient.uploadFile(item.file, {
        cancelToken: source.token,
        onUploadProgress: (event) => {
          if (uploadGenRef.current.get(key) !== gen || !event.total) return
          const now = performance.now()
          const pct = Math.min(100, Math.round((event.loaded / event.total) * 100))
          if (pct === 100 || now - lastReportAt >= 80) {
            lastReportAt = now
            updateUpload(key, { progress: pct })
          }
        },
      })

      // Ignore stale responses from cancelled/paused/restarted attempts.
      if (uploadGenRef.current.get(key) !== gen) return

      uploadCancelMapRef.current.delete(key)
      uploadBatchRef.current.inFlight.delete(key)

      if (result.success) {
        updateUpload(key, { status: "done", progress: 100, error: undefined })
        uploadBatchRef.current.success += 1
        flushUploadBatchSummary()
        return
      }

      if (result.error?.code === 499) {
        updateUpload(key, { status: "paused" })
        flushUploadBatchSummary()
        return
      }

      updateUpload(key, {
        status: "error",
        error: result.error?.message ?? t("upload.toast.uploadErrorDesc", { name: item.file.name }),
      })
      uploadBatchRef.current.failed += 1
      flushUploadBatchSummary()
    },
    [apiClient, token, toast, t, updateUpload, flushUploadBatchSummary]
  )

  const toggleUpload = useCallback(
    (key: string, status: UploadQueueStatus) => {
      if (status === "uploading") {
        pauseUpload(key)
      } else {
        void startUpload(key)
      }
    },
    [pauseUpload, startUpload]
  )

  const startAllUploads = useCallback(() => {
    const pending = uploadsRef.current.filter(
      (item) => item.status !== "done" && item.status !== "uploading"
    )
    pending.forEach((item) => {
      void startUpload(item.key)
    })
  }, [startUpload])

  const pauseAllUploads = useCallback(() => {
    uploadsRef.current.forEach((item) => {
      if (item.status === "uploading") {
        pauseUpload(item.key)
      }
    })
  }, [pauseUpload])

  const clearCompletedUploads = useCallback(() => {
    setUploads((prev) => prev.filter((item) => item.status !== "done"))
  }, [])

  // ── Download actions (streaming + Range pause/resume) ─────────────────

  const runDownloadStream = useCallback(
    async (fileId: number, resume: boolean) => {
      if (!token) {
        toast({
          type: "error",
          title: t("upload.toast.authRequired"),
          description: t("upload.toast.authRequiredDesc"),
          duration: 4000,
        })
        return
      }

      const existingMeta = downloadsRef.current.find((d) => d.fileId === fileId)
      let chunkState = downloadChunksRef.current.get(fileId)
      if (!resume || !chunkState) {
        chunkState = {
          chunks: [],
          receivedBytes: 0,
          totalBytes: existingMeta?.totalBytes ?? 0,
          mimeType: existingMeta?.mimeType ?? null,
          filename: existingMeta?.name ?? `file-${fileId}`,
        }
        downloadChunksRef.current.set(fileId, chunkState)
      }

      // Bump generation so any superseded stream cleanly exits.
      const gen = (downloadGenRef.current.get(fileId) ?? 0) + 1
      downloadGenRef.current.set(fileId, gen)

      const controller = new AbortController()
      downloadControllersRef.current.set(fileId, controller)

      const startByte = resume ? chunkState.receivedBytes : 0
      const headers: HeadersInit = {
        Authorization: `Bearer ${token}`,
      }
      if (startByte > 0) {
        headers.Range = `bytes=${startByte}-`
      }

      updateDownload(fileId, {
        status: "downloading",
        error: undefined,
        speedBytesPerSec: 0,
        receivedBytes: startByte,
        progress:
          chunkState.totalBytes > 0
            ? Math.min(100, Math.round((startByte / chunkState.totalBytes) * 100))
            : 0,
      })

      try {
        const response = await fetch(`${envConfig.API_URL}/api/files/download/${fileId}`, {
          method: "GET",
          headers,
          signal: controller.signal,
        })

        if (downloadGenRef.current.get(fileId) !== gen) return

        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent("auth:expired"))
          throw new Error("HTTP 401")
        }

        // If we resumed at the exact end of the file, finalize it right away.
        if (response.status === 416 && startByte > 0 && startByte >= chunkState.totalBytes) {
          const blob = new Blob(chunkState.chunks, {
            type: chunkState.mimeType || "application/octet-stream",
          })
          triggerBlobDownload(blob, chunkState.filename)
          downloadChunksRef.current.delete(fileId)
          downloadControllersRef.current.delete(fileId)
          updateDownload(fileId, {
            status: "done",
            progress: 100,
            receivedBytes: chunkState.totalBytes,
            speedBytesPerSec: 0,
          })
          toast({
            type: "success",
            title: t("download.toast.downloadComplete"),
            description: t("download.toast.downloadCompleteDesc", { name: chunkState.filename }),
            duration: 3500,
          })
          return
        }

        if (!response.ok) {
          let message = `HTTP ${response.status}`
          const contentType = response.headers.get("content-type") ?? ""
          if (contentType.includes("application/json")) {
            try {
              const json = (await response.json()) as { message?: string }
              if (json.message) message = json.message
            } catch {
              // Keep HTTP status fallback
            }
          }
          throw new Error(message)
        }

        // Parse server metadata.
        const headerFilename = parseFilenameFromHeader(response.headers.get("content-disposition"))
        if (headerFilename) chunkState.filename = headerFilename

        const contentType = response.headers.get("content-type")
        if (contentType && !contentType.includes("application/octet-stream")) {
          chunkState.mimeType = contentType
        }

        if (response.status === 206) {
          const totalFromRange = parseTotalFromContentRange(response.headers.get("content-range"))
          if (totalFromRange) chunkState.totalBytes = totalFromRange
        } else {
          // Server sent full body (200 OK): reset buffer if we had attempted a resume.
          if (startByte > 0) {
            chunkState.chunks = []
            chunkState.receivedBytes = 0
          }
          const contentLength = Number(response.headers.get("content-length") ?? "0")
          if (Number.isFinite(contentLength) && contentLength > 0) {
            chunkState.totalBytes = contentLength
          }
        }

        const reader = response.body?.getReader()
        if (!reader) {
          const blob = await response.blob()
          if (downloadGenRef.current.get(fileId) !== gen) return
          triggerBlobDownload(blob, chunkState.filename)
          downloadChunksRef.current.delete(fileId)
          downloadControllersRef.current.delete(fileId)
          updateDownload(fileId, {
            status: "done",
            progress: 100,
            receivedBytes: blob.size,
            totalBytes: chunkState.totalBytes || blob.size,
            speedBytesPerSec: 0,
            name: chunkState.filename,
          })
          toast({
            type: "success",
            title: t("download.toast.downloadComplete"),
            description: t("download.toast.downloadCompleteDesc", { name: chunkState.filename }),
            duration: 3500,
          })
          return
        }

        let lastTickAt = performance.now()
        let lastTickBytes = chunkState.receivedBytes
        let smoothedSpeed = 0

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          if (downloadGenRef.current.get(fileId) !== gen) {
            void reader.cancel()
            return
          }

          if (value) {
            // Keep chunks as Uint8Array slices; Blob accepts them directly.
            chunkState.chunks.push(value)
            chunkState.receivedBytes += value.byteLength

            const now = performance.now()
            const elapsedSec = (now - lastTickAt) / 1000
            if (elapsedSec >= 0.12) {
              const instantSpeed = (chunkState.receivedBytes - lastTickBytes) / elapsedSec
              smoothedSpeed =
                smoothedSpeed === 0 ? instantSpeed : smoothedSpeed * 0.65 + instantSpeed * 0.35
              lastTickAt = now
              lastTickBytes = chunkState.receivedBytes

              const total = chunkState.totalBytes
              const progress =
                total > 0 ? Math.min(99, Math.round((chunkState.receivedBytes / total) * 100)) : 0

              updateDownload(fileId, {
                name: chunkState.filename,
                totalBytes: total,
                receivedBytes: chunkState.receivedBytes,
                progress,
                speedBytesPerSec: smoothedSpeed,
              })
            }
          }
        }

        if (downloadGenRef.current.get(fileId) !== gen) return

        const blob = new Blob(chunkState.chunks, {
          type: chunkState.mimeType || "application/octet-stream",
        })
        triggerBlobDownload(blob, chunkState.filename)

        const finalBytes = chunkState.receivedBytes || blob.size
        const finalName = chunkState.filename
        downloadChunksRef.current.delete(fileId)
        downloadControllersRef.current.delete(fileId)

        updateDownload(fileId, {
          name: finalName,
          status: "done",
          progress: 100,
          receivedBytes: finalBytes,
          totalBytes: chunkState.totalBytes || finalBytes,
          speedBytesPerSec: 0,
        })

        toast({
          type: "success",
          title: t("download.toast.downloadComplete"),
          description: t("download.toast.downloadCompleteDesc", { name: finalName }),
          duration: 3500,
        })
      } catch (error: unknown) {
        if (downloadGenRef.current.get(fileId) !== gen) return

        downloadControllersRef.current.delete(fileId)

        if (error instanceof DOMException && error.name === "AbortError") {
          // Status (paused or removed) was already updated by the caller.
          return
        }

        const message = error instanceof Error ? error.message : t("download.toast.fetchError")
        updateDownload(fileId, {
          status: "error",
          speedBytesPerSec: 0,
          error: message,
        })
        toast({
          type: "error",
          title: t("download.toast.downloadError"),
          description: message,
          duration: 4000,
        })
      }
    },
    [token, toast, t, updateDownload]
  )

  const startDownload = useCallback(
    (file: FileItem) => {
      const existing = downloadsRef.current.find((d) => d.fileId === file.id)
      if (existing?.status === "downloading") return
      if (existing?.status === "paused") {
        void runDownloadStream(file.id, true)
        return
      }

      const item: DownloadItem = {
        fileId: file.id,
        name: file.name,
        mimeType: file.mime_type ?? null,
        totalBytes: file.size_bytes ?? 0,
        receivedBytes: 0,
        progress: 0,
        speedBytesPerSec: 0,
        status: "downloading",
      }

      downloadChunksRef.current.set(file.id, {
        chunks: [],
        receivedBytes: 0,
        totalBytes: file.size_bytes ?? 0,
        mimeType: file.mime_type ?? null,
        filename: file.name,
      })

      setDownloads((prev) => {
        const idx = prev.findIndex((d) => d.fileId === file.id)
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = item
          return next
        }
        return [item, ...prev]
      })

      void runDownloadStream(file.id, false)
    },
    [runDownloadStream]
  )

  const startDownloads = useCallback(
    (filesToDownload: FileItem[]) => {
      filesToDownload.forEach((file) => startDownload(file))
    },
    [startDownload]
  )

  const pauseDownload = useCallback(
    (fileId: number) => {
      const controller = downloadControllersRef.current.get(fileId)
      if (controller) {
        downloadGenRef.current.set(fileId, (downloadGenRef.current.get(fileId) ?? 0) + 1)
        controller.abort()
        downloadControllersRef.current.delete(fileId)
      }
      updateDownload(fileId, { status: "paused", speedBytesPerSec: 0 })
    },
    [updateDownload]
  )

  const resumeDownload = useCallback(
    (fileId: number) => {
      const existing = downloadsRef.current.find((d) => d.fileId === fileId)
      if (!existing || existing.status === "downloading" || existing.status === "done") return
      const hasChunks = downloadChunksRef.current.has(fileId)
      void runDownloadStream(fileId, existing.status === "paused" && hasChunks)
    },
    [runDownloadStream]
  )

  const cancelDownload = useCallback((fileId: number) => {
    downloadGenRef.current.set(fileId, (downloadGenRef.current.get(fileId) ?? 0) + 1)
    const controller = downloadControllersRef.current.get(fileId)
    if (controller) {
      controller.abort()
      downloadControllersRef.current.delete(fileId)
    }
    downloadChunksRef.current.delete(fileId)
    setDownloads((prev) => prev.filter((item) => item.fileId !== fileId))
  }, [])

  const dismissDownload = useCallback(
    (fileId: number) => {
      cancelDownload(fileId)
    },
    [cancelDownload]
  )

  const pauseAllDownloads = useCallback(() => {
    downloadsRef.current.forEach((d) => {
      if (d.status === "downloading") pauseDownload(d.fileId)
    })
  }, [pauseDownload])

  const resumeAllDownloads = useCallback(() => {
    downloadsRef.current.forEach((d) => {
      if (d.status === "paused" || d.status === "error") resumeDownload(d.fileId)
    })
  }, [resumeDownload])

  const clearFinishedDownloads = useCallback(() => {
    setDownloads((prev) => prev.filter((d) => d.status !== "done"))
  }, [])

  const getDownload = useCallback(
    (fileId: number) => downloads.find((d) => d.fileId === fileId),
    [downloads]
  )

  const activeUploadCount = useMemo(
    () => uploads.filter((u) => u.status === "uploading").length,
    [uploads]
  )
  const pausedUploadCount = useMemo(
    () => uploads.filter((u) => u.status === "paused").length,
    [uploads]
  )
  const activeDownloadCount = useMemo(
    () => downloads.filter((d) => d.status === "downloading").length,
    [downloads]
  )
  const pausedDownloadCount = useMemo(
    () => downloads.filter((d) => d.status === "paused").length,
    [downloads]
  )

  const value = useMemo<TransferContextValue>(
    () => ({
      uploads,
      activeUploadCount,
      pausedUploadCount,
      addUploadFiles,
      removeUpload,
      pauseUpload,
      startUpload,
      toggleUpload,
      startAllUploads,
      pauseAllUploads,
      clearCompletedUploads,
      downloads,
      activeDownloadCount,
      pausedDownloadCount,
      getDownload,
      startDownload,
      startDownloads,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      dismissDownload,
      pauseAllDownloads,
      resumeAllDownloads,
      clearFinishedDownloads,
    }),
    [
      uploads,
      activeUploadCount,
      pausedUploadCount,
      addUploadFiles,
      removeUpload,
      pauseUpload,
      startUpload,
      toggleUpload,
      startAllUploads,
      pauseAllUploads,
      clearCompletedUploads,
      downloads,
      activeDownloadCount,
      pausedDownloadCount,
      getDownload,
      startDownload,
      startDownloads,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      dismissDownload,
      pauseAllDownloads,
      resumeAllDownloads,
      clearFinishedDownloads,
    ]
  )

  return <TransferContext.Provider value={value}>{children}</TransferContext.Provider>
}

export function useTransfers(): TransferContextValue {
  const ctx = useContext(TransferContext)
  if (!ctx) throw new Error("useTransfers must be used within TransferProvider")
  return ctx
}
