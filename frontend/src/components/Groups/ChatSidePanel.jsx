import { useCallback, useEffect, useState } from "react"
import { listFiles, listLinks } from "../../api/groupMessages"
import ChatAttachment from "./ChatAttachment"

const formatDate = (date) => new Date(date).toLocaleString("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})

const shortenUrl = (url) => {
  try {
    const parsed = new URL(url)
    const label = `${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}`
    return label.length > 42 ? `${label.slice(0, 39)}…` : label
  } catch {
    return url.length > 42 ? `${url.slice(0, 39)}…` : url
  }
}

const ChatSidePanel = ({ groupId, refreshKey = 0, className = "" }) => {
  const [tab, setTab] = useState("files")
  const [files, setFiles] = useState([])
  const [links, setLinks] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)

  const loadFiles = useCallback(async (before) => {
    if (before) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const result = await listFiles(groupId, before ? { before } : {})
      setFiles((existing) => before
        ? [...existing, ...result.files.filter((file) => !existing.some((item) => item.id === file.id))]
        : result.files)
      setHasMore(result.has_more)
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors du chargement des fichiers")
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [groupId])

  const loadLinks = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await listLinks(groupId)
      setLinks(result.links)
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors du chargement des liens")
    } finally {
      setLoading(false)
    }
  }, [groupId])

  useEffect(() => {
    setFiles([])
    setLinks([])
    setHasMore(false)
    setError(null)
    if (tab === "files") loadFiles()
    else loadLinks()
  }, [groupId, refreshKey, tab, loadFiles, loadLinks])

  return (
    <aside className={`flex flex-col min-h-0 bg-base-100 ${className}`}>
      <div role="tablist" className="tabs tabs-border border-b border-base-300 px-3">
        <button type="button" role="tab" className={`tab ${tab === "files" ? "tab-active" : ""}`} onClick={() => setTab("files")}>
          Fichiers
        </button>
        <button type="button" role="tab" className={`tab ${tab === "links" ? "tab-active" : ""}`} onClick={() => setTab("links")}>
          Liens
        </button>
      </div>

      {error && <div role="alert" className="alert alert-error alert-soft m-3">{error}</div>}
      {loading ? (
        <span className="loading loading-spinner loading-md self-center m-4" aria-label="Chargement" />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          {tab === "files" && (
            <div className="flex flex-col gap-3">
              {files.length === 0 && <p className="text-sm text-base-content/60">Aucun fichier partagé.</p>}
              {files.map((file) => (
                <div key={file.id} className="flex flex-col gap-1 border-b border-base-300 pb-3">
                  <ChatAttachment groupId={groupId} attachment={{ ...file, name: file.name }} />
                  <p className="text-xs text-base-content/60">
                    {file.author?.name || "Utilisateur supprimé"} · {formatDate(file.created_at)}
                  </p>
                </div>
              ))}
              {hasMore && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={loadingMore}
                  onClick={() => files.length && loadFiles(files.at(-1).id)}
                >
                  {loadingMore ? "Chargement…" : "Charger plus"}
                </button>
              )}
            </div>
          )}

          {tab === "links" && (
            <div className="flex flex-col gap-2">
              {links.length === 0 && <p className="text-sm text-base-content/60">Aucun lien partagé.</p>}
              {links.map((link, index) => (
                <a
                  key={`${link.message_id}-${link.url}-${index}`}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-base-300 p-3 hover:bg-base-200"
                >
                  <span className="block link link-primary truncate">{shortenUrl(link.url)}</span>
                  <span className="block text-xs text-base-content/60">
                    {link.author?.name || "Utilisateur supprimé"} · {formatDate(link.created_at)}
                  </span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  )
}

export default ChatSidePanel
