import { useCallback, useEffect, useState } from "react"
import { assetUrl } from "../../api"
import defaultAvatar from "../../assets/default-user-icon.webp"
import { useAuth } from "../../hooks/useAuth"
import {
  deleteMessage,
  listMessages,
  postMessage,
  updateMessage,
} from "../../api/groupMessages"

const EDIT_WINDOW_MS = 15 * 60 * 1000
const MAX_MESSAGE_LENGTH = 2000

const formatTime = (date) =>
  new Date(date).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })

const GroupChat = ({ groupId }) => {
  const { user: authUser } = useAuth()
  const currentUserId = authUser?.user?.id
  const [messages, setMessages] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [draft, setDraft] = useState("")
  const [editingId, setEditingId] = useState(null)
  const [editBody, setEditBody] = useState("")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const loadLatest = useCallback(async () => {
    try {
      const result = await listMessages(groupId)
      setMessages((existing) => {
        const byId = new Map(existing.map((message) => [message.id, message]))
        result.messages.forEach((message) => byId.set(message.id, message))
        return [...byId.values()].sort((a, b) => a.id - b.id)
      })
      setHasMore(result.has_more)
      setError(null)
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors du chargement des messages")
    } finally {
      setLoading(false)
    }
  }, [groupId])

  useEffect(() => {
    setMessages([])
    setHasMore(false)
    setLoading(true)
    loadLatest()
  }, [loadLatest])

  useEffect(() => {
    let intervalId
    const stopRefresh = () => {
      window.clearInterval(intervalId)
      intervalId = undefined
    }
    const startRefresh = () => {
      stopRefresh()
      if (document.visibilityState === "visible") {
        intervalId = window.setInterval(loadLatest, 5000)
      }
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") loadLatest()
      startRefresh()
    }

    startRefresh()
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      stopRefresh()
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [loadLatest])

  const loadPrevious = async () => {
    if (!messages.length || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await listMessages(groupId, { before: messages[0].id })
      setMessages((existing) => {
        const byId = new Map(result.messages.map((message) => [message.id, message]))
        existing.forEach((message) => byId.set(message.id, message))
        return [...byId.values()].sort((a, b) => a.id - b.id)
      })
      setHasMore(result.has_more)
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors du chargement des anciens messages")
    } finally {
      setBusy(false)
    }
  }

  const submitMessage = async (event) => {
    event.preventDefault()
    const body = draft.trim()
    if (!body || body.length > MAX_MESSAGE_LENGTH || busy) return

    setBusy(true)
    setError(null)
    try {
      const { message } = await postMessage(groupId, body)
      setMessages((existing) => [...existing.filter((item) => item.id !== message.id), message].sort((a, b) => a.id - b.id))
      setDraft("")
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors de l'envoi du message")
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async (message) => {
    const body = editBody.trim()
    if (!body || body.length > MAX_MESSAGE_LENGTH || busy) return

    setBusy(true)
    setError(null)
    try {
      const result = await updateMessage(groupId, message.id, body)
      setMessages((existing) => existing.map((item) => item.id === message.id ? result.message : item))
      setEditingId(null)
      setEditBody("")
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors de la modification du message")
    } finally {
      setBusy(false)
    }
  }

  const removeMessage = async (message) => {
    setBusy(true)
    setError(null)
    try {
      const result = await deleteMessage(groupId, message.id)
      setMessages((existing) => existing.map((item) => item.id === message.id ? result.message : item))
    } catch (err) {
      setError(err.response?.data?.message || "Erreur lors de la suppression du message")
    } finally {
      setBusy(false)
    }
  }

  const handleComposerKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      submitMessage(event)
    }
  }

  return (
    <section className="card bg-base-100 border border-base-300">
      <div className="card-body gap-4">
        <h2 className="card-title">Discussion</h2>
        <p className="text-xs text-base-content/60">
          Les modérateurs et administrateurs peuvent lire cette discussion.
        </p>
        {error && <div role="alert" className="alert alert-error alert-soft">{error}</div>}
        {hasMore && (
          <button type="button" className="btn btn-sm btn-ghost self-center" onClick={loadPrevious} disabled={busy}>
            Charger les messages précédents
          </button>
        )}
        {loading ? (
          <span className="loading loading-spinner loading-md self-center" aria-label="Chargement des messages" />
        ) : (
          <div className="flex flex-col gap-3" aria-live="polite">
            {messages.map((message) => {
              const isOwnMessage = currentUserId != null && message.author?.id === currentUserId
              const messageAge = Date.now() - new Date(message.created_at).getTime()
              const canEdit = isOwnMessage &&
                !message.deleted &&
                messageAge >= 0 &&
                messageAge < EDIT_WINDOW_MS
              const avatar = assetUrl(message.author?.avatar_url) || defaultAvatar

              return (
                <div key={message.id} className={`chat ${isOwnMessage ? "chat-end" : "chat-start"}`}>
                  <div className="chat-image avatar">
                    <div className="w-10 rounded-full">
                      <img src={avatar} alt="" className="object-cover" />
                    </div>
                  </div>
                  <div className="chat-header flex-wrap">
                    {message.author?.name || "Utilisateur supprimé"}
                    <time className="text-xs opacity-60">{formatTime(message.created_at)}</time>
                    {message.edited_at && !message.deleted && (
                      <span className="text-xs opacity-60">modifié</span>
                    )}
                  </div>
                  <div className="chat-bubble whitespace-pre-wrap break-words">
                    {message.deleted ? "Message supprimé" : message.body}
                  </div>
                  {(message.can_delete || canEdit) && !message.deleted && (
                    <div className="chat-footer flex gap-1">
                      {canEdit && (
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() => {
                            setEditingId(message.id)
                            setEditBody(message.body)
                          }}
                          disabled={busy}
                        >
                          Modifier
                        </button>
                      )}
                      {message.can_delete && (
                        <button type="button" className="btn btn-xs btn-ghost" onClick={() => removeMessage(message)} disabled={busy}>
                          Supprimer
                        </button>
                      )}
                    </div>
                  )}
                  {editingId === message.id && (
                    <form
                      className="chat-footer w-full max-w-xl flex flex-col gap-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        saveEdit(message)
                      }}
                    >
                      <textarea
                        className="textarea w-full"
                        value={editBody}
                        onChange={(event) => setEditBody(event.target.value)}
                        aria-label="Modifier le message"
                      />
                      <div className="flex gap-2">
                        <button type="submit" className="btn btn-xs btn-primary" disabled={!editBody.trim() || editBody.length > MAX_MESSAGE_LENGTH || busy}>
                          Enregistrer
                        </button>
                        <button type="button" className="btn btn-xs btn-ghost" onClick={() => setEditingId(null)}>
                          Annuler
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )
            })}
            {messages.length === 0 && <p className="text-sm text-base-content/70">Aucun message pour le moment.</p>}
          </div>
        )}

        <form className="flex flex-col gap-2" onSubmit={submitMessage}>
          <textarea
            className="textarea w-full"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Écrire un message…"
            aria-label="Écrire un message"
            rows={3}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-sm ${draft.length >= 1800 ? "text-warning" : "text-base-content/60"}`}>
              {draft.length >= 1800 ? `${draft.length}/2000 caractères` : "Entrée pour envoyer · Maj+Entrée pour une nouvelle ligne"}
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!draft.trim() || draft.length > MAX_MESSAGE_LENGTH || busy}>
              Envoyer
            </button>
          </div>
        </form>
      </div>
    </section>
  )
}

export default GroupChat
