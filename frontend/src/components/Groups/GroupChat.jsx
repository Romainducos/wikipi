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
import ChatAttachment from "./ChatAttachment"
import linkify from "./linkify"

const EDIT_WINDOW_MS = 15 * 60 * 1000
const MAX_MESSAGE_LENGTH = 2000
const MAX_FILES = 5
const MAX_FILE_SIZE = 10 * 1024 * 1024
const ACCEPTED_FILES = ".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx,.pptx,.txt,.md,image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/markdown"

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
const GroupChat = ({ groupId, title = "Discussion", variant = "card", onMessagesChanged, onOpenPanel }) => {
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
  const [selectedFiles, setSelectedFiles] = useState([])
  const [draggingFiles, setDraggingFiles] = useState(false)
  const fileInputRef = useRef(null)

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
      onMessagesChanged?.()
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
      onMessagesChanged?.()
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
  }, [groupId, onMessagesChanged])

  const lastReadMessageId = messages.at(-1)?.id

  // Nouveau message en bas (envoyé ou reçu) : on descend jusqu'à lui.
  // Charger les messages précédents ne change pas le dernier id, donc ne fait pas sauter la liste.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [lastReadMessageId])

  // Une image qui finit de charger agrandit son message après le défilement :
  // si on était en bas du fil, on y reste ; si on était remonté lire, on ne bouge pas.
  const stickToBottom = useRef(true)
  useEffect(() => {
    const list = listRef.current
    if (!list) return undefined
    const onScroll = () => {
      stickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 120
    }
    // « load » ne remonte pas jusqu'à la liste : on l'écoute en phase de capture
    const onMediaLoad = () => {
      if (stickToBottom.current) list.scrollTop = list.scrollHeight
    }
    list.addEventListener("scroll", onScroll)
    list.addEventListener("load", onMediaLoad, true)
    return () => {
      list.removeEventListener("scroll", onScroll)
      list.removeEventListener("load", onMediaLoad, true)
    }
  }, [loading])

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

  const addFiles = (incomingFiles) => {
    const incoming = Array.from(incomingFiles || [])
    if (incoming.length === 0) return

    setError(null)
    setSelectedFiles((existing) => {
      const combined = [...existing, ...incoming]
      if (combined.length > MAX_FILES) {
        setError(`Vous pouvez joindre au maximum ${MAX_FILES} fichiers par message.`)
        return combined.slice(0, MAX_FILES)
      }
      const oversized = combined.find((file) => file.size > MAX_FILE_SIZE)
      if (oversized) {
        setError(`« ${oversized.name} » dépasse la limite de 10 Mo.`)
        return combined.filter((file) => file.size <= MAX_FILE_SIZE)
      }
      return combined
    })
  }

  const removeSelectedFile = (index) => {
    setSelectedFiles((existing) => existing.filter((_, itemIndex) => itemIndex !== index))
  }

  const submitMessage = async (event) => {
    event.preventDefault()
    const body = draft.trim()
    if ((!body && selectedFiles.length === 0) || body.length > MAX_MESSAGE_LENGTH || busy) return
    if (selectedFiles.length > MAX_FILES) {
      setError(`Vous pouvez joindre au maximum ${MAX_FILES} fichiers par message.`)
      return
    }
    const oversized = selectedFiles.find((file) => file.size > MAX_FILE_SIZE)
    if (oversized) {
      setError(`« ${oversized.name} » dépasse la limite de 10 Mo.`)
      return
    }

    setBusy(true)
    setError(null)
    try {
      const { message } = await postMessage(groupId, body, selectedFiles)
      setMessages((existing) => upsertMessage(existing, message))
      setDraft("")
      setSelectedFiles([])
      if (fileInputRef.current) fileInputRef.current.value = ""
      onMessagesChanged?.()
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
      onMessagesChanged?.()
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
        <header className={isPage ? "flex items-start justify-between gap-3 border-b border-base-300 pb-3" : "flex items-start justify-between gap-3"}>
          <div>
            <h2 className={isPage ? "text-xl font-bold" : "card-title"}>{title}</h2>
            <p className="text-xs text-base-content/60">
              Les modérateurs et administrateurs peuvent lire cette discussion.
            </p>
          </div>
          {onOpenPanel && (
            <button type="button" className="btn btn-sm btn-ghost xl:hidden" onClick={onOpenPanel}>
              Fichiers & liens
            </button>
          )}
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
            onDragOver={(event) => {
              event.preventDefault()
              setDraggingFiles(true)
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setDraggingFiles(false)
            }}
            onDrop={(event) => {
              event.preventDefault()
              setDraggingFiles(false)
              addFiles(event.dataTransfer.files)
            }}
          >
            {draggingFiles && (
              <div className="sticky top-0 z-10 rounded-lg border border-dashed border-primary bg-base-100/90 p-3 text-center text-sm">
                Déposer les fichiers ici
              </div>
            )}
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
                  {!message.deleted && (
                    // Une seule bulle : la grille de daisyUI (« chat ») n'a qu'une case
                    // pour la bulle, deux bulles s'y superposeraient
                    <div className="chat-bubble flex flex-col gap-2 max-w-[min(36rem,85%)]">
                      {message.body && (
                        <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                          {linkify(message.body)}
                        </div>
                      )}
                      {message.attachments?.length > 0 && (
                        <div className="flex flex-col gap-2">
                          {message.attachments.map((attachment) => (
                            <ChatAttachment
                              key={attachment.id}
                              groupId={groupId}
                              attachment={attachment}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {message.deleted && (
                    <div className="chat-bubble">Message supprimé</div>
                  )}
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
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_FILES}
            className="hidden"
            onChange={(event) => {
              addFiles(event.target.files)
              event.target.value = ""
            }}
            aria-label="Ajouter des pièces jointes"
          />
          {selectedFiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {selectedFiles.map((file, index) => (
                <span key={`${file.name}-${file.size}-${index}`} className="badge badge-lg gap-2 max-w-64">
                  <span className="truncate">{file.name}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs btn-circle"
                    onClick={() => removeSelectedFile(index)}
                    aria-label={`Retirer ${file.name}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-sm btn-ghost btn-circle"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy || selectedFiles.length >= MAX_FILES}
                aria-label="Ajouter des pièces jointes"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="m21.44 11.05-8.49 8.49a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 1 1 5.66 5.66l-9.2 9.19a2 2 0 1 1-2.83-2.83l8.49-8.48" />
                </svg>
              </button>
              <span className={`text-sm ${draft.length >= 1800 ? "text-warning" : "text-base-content/60"}`}>
                {draft.length >= 1800 ? `${draft.length}/2000 caractères` : "Entrée pour envoyer · Maj+Entrée pour une nouvelle ligne"}
              </span>
            </div>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={(!draft.trim() && selectedFiles.length === 0) || draft.length > MAX_MESSAGE_LENGTH || busy}
            >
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
