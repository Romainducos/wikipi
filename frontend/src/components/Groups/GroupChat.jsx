import { useCallback, useEffect, useRef, useState } from "react"
import { assetUrl } from "../../api"
import defaultAvatar from "../../assets/default-user-icon.webp"
import { useAuth } from "../../hooks/useAuth"
import { emit, GROUPS_CHANGED } from "../../events"
import {
  onRealtimeConnectionChange,
  REALTIME_EVENTS,
  subscribeToRealtimeEvent,
} from "../../realtime"
import {
  deleteMessage,
  listMessages,
  markAsRead,
  postMessage,
  updateMessage,
} from "../../api/groupMessages"

const EDIT_WINDOW_MS = 15 * 60 * 1000
const MAX_MESSAGE_LENGTH = 2000

const formatTime = (date) =>
  new Date(date).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })

const upsertMessage = (messages, message) => {
  const byId = new Map(messages.map((item) => [Number(item.id), item]))
  byId.set(Number(message.id), message)
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

// title : titre affiché en haut du fil (nom du groupe sur la page Discussion)
// variant : "card" (carte dans une page) ou "page" (occupe toute la hauteur
// de son parent : messages qui défilent, saisie collée en bas)
const GroupChat = ({ groupId, title = "Discussion", variant = "card" }) => {
  const isPage = variant === "page"
  const { user: authUser } = useAuth()
  // Liste des messages : elle défile, la zone de saisie reste visible en dessous
  const listRef = useRef(null)
  const currentUserId = authUser?.user?.id
  const leftGroupRef = useRef(false)
  const lastMarkedReadId = useRef(null)
  const [messages, setMessages] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [draft, setDraft] = useState("")
  const [editingId, setEditingId] = useState(null)
  const [editBody, setEditBody] = useState("")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [isSocketConnected, setIsSocketConnected] = useState(false)
  const [isVisible, setIsVisible] = useState(document.visibilityState === "visible")
  const [isGroupLeft, setIsGroupLeft] = useState(false)

  const loadLatest = useCallback(async () => {
    try {
      const result = await listMessages(groupId)
      if (!leftGroupRef.current) {
        setMessages((existing) => result.messages.reduce(upsertMessage, existing))
        setHasMore(result.has_more)
        setError(null)
      }
    } catch (err) {
      if (!leftGroupRef.current) {
        setError(err.response?.data?.message || "Erreur lors du chargement des messages")
      }
    } finally {
      setLoading(false)
    }
  }, [groupId])

  useEffect(() => {
    setMessages([])
    setHasMore(false)
    setLoading(true)
    leftGroupRef.current = false
    lastMarkedReadId.current = null
    setIsGroupLeft(false)
    loadLatest()
  }, [loadLatest])

  useEffect(() => {
    return onRealtimeConnectionChange(setIsSocketConnected)
  }, [])

  useEffect(() => {
    const onVisibilityChange = () => setIsVisible(document.visibilityState === "visible")
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => document.removeEventListener("visibilitychange", onVisibilityChange)
  }, [])

  useEffect(() => {
    if (isSocketConnected || !isVisible || isGroupLeft) return undefined

    const intervalId = window.setInterval(loadLatest, 5000)
    return () => window.clearInterval(intervalId)
  }, [isGroupLeft, isSocketConnected, isVisible, loadLatest])

  useEffect(() => {
    const unsubscribeNew = subscribeToRealtimeEvent(REALTIME_EVENTS.MESSAGE_NEW, (message) => {
      if (Number(message.group_id) !== Number(groupId)) return
      setMessages((existing) => upsertMessage(existing, message))
    })
    const unsubscribeUpdated = subscribeToRealtimeEvent(REALTIME_EVENTS.MESSAGE_UPDATED, (message) => {
      if (Number(message.group_id) !== Number(groupId)) return
      setMessages((existing) => existing.map((item) =>
        Number(item.id) === Number(message.id) ? message : item
      ))
    })
    const unsubscribeDeleted = subscribeToRealtimeEvent(REALTIME_EVENTS.MESSAGE_DELETED, (message) => {
      if (Number(message.group_id) !== Number(groupId)) return
      setMessages((existing) => existing.map((item) =>
        Number(item.id) === Number(message.id)
          ? { ...item, body: "", deleted: true, can_delete: false }
          : item
      ))
    })
    const unsubscribeLeft = subscribeToRealtimeEvent(REALTIME_EVENTS.GROUP_LEFT, (event) => {
      if (Number(event.group_id) !== Number(groupId)) return
      leftGroupRef.current = true
      setMessages([])
      setHasMore(false)
      setEditingId(null)
      setIsGroupLeft(true)
    })

    return () => {
      unsubscribeNew()
      unsubscribeUpdated()
      unsubscribeDeleted()
      unsubscribeLeft()
    }
  }, [groupId])

  const lastReadMessageId = messages.at(-1)?.id

  // Nouveau message en bas (envoyé ou reçu) : on descend jusqu'à lui.
  // Charger les messages précédents ne change pas le dernier id, donc ne fait pas sauter la liste.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [lastReadMessageId])

  useEffect(() => {
    if (!lastReadMessageId || loading || isGroupLeft || !isVisible) return
    if (Number(lastMarkedReadId.current) === Number(lastReadMessageId)) return

    let active = true
    markAsRead(groupId, lastReadMessageId)
      .then(() => {
        if (!active) return
        lastMarkedReadId.current = lastReadMessageId
        emit(GROUPS_CHANGED)
      })
      .catch((err) => {
        if (active) setError(err.response?.data?.message || "Erreur lors de la mise à jour des messages lus")
      })

    return () => {
      active = false
    }
  }, [groupId, isGroupLeft, isVisible, lastReadMessageId, loading])

  const loadPrevious = async () => {
    if (!messages.length || busy || isGroupLeft) return
    setBusy(true)
    setError(null)
    try {
      const result = await listMessages(groupId, { before: messages[0].id })
      setMessages((existing) => result.messages.reduce(upsertMessage, existing))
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
      setMessages((existing) => upsertMessage(existing, message))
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
    <section className={isPage ? "flex flex-col h-full min-h-0 bg-base-100" : "card bg-base-100 border border-base-300"}>
      <div className={isPage ? "flex flex-col gap-3 h-full min-h-0 px-4 py-3 lg:px-6" : "card-body gap-4"}>
        <header className={isPage ? "border-b border-base-300 pb-3" : ""}>
          <h2 className={isPage ? "text-xl font-bold" : "card-title"}>{title}</h2>
          <p className="text-xs text-base-content/60">
            Les modérateurs et administrateurs peuvent lire cette discussion.
          </p>
        </header>
        {error && <div role="alert" className="alert alert-error alert-soft">{error}</div>}
        {isGroupLeft ? (
          <p>Vous ne faites plus partie de ce groupe</p>
        ) : (
          <>
        {hasMore && (
          <button type="button" className="btn btn-sm btn-ghost self-center" onClick={loadPrevious} disabled={busy}>
            Charger les messages précédents
          </button>
        )}
        {loading ? (
          <span className="loading loading-spinner loading-md self-center" aria-label="Chargement des messages" />
        ) : (
          <div
            ref={listRef}
            className={`flex flex-col gap-3 overflow-y-auto pr-1 ${isPage ? "flex-1 min-h-0" : "max-h-[60vh]"}`}
            aria-live="polite"
          >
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
          </>
        )}
      </div>
    </section>
  )
}

export default GroupChat
