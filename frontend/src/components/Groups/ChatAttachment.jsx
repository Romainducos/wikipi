import { useEffect, useState } from "react"
import { downloadAttachment } from "../../api/groupMessages"

const readableSize = (size) => {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} Ko`
  return `${(size / (1024 * 1024)).toFixed(1).replace(".0", "")} Mo`
}

const ChatAttachment = ({ groupId, attachment }) => {
  const [imageUrl, setImageUrl] = useState(null)
  const [loading, setLoading] = useState(false)
  const isImage = attachment.kind === "image"

  useEffect(() => {
    if (!isImage) return undefined

    let active = true
    let objectUrl = null
    setLoading(true)
    downloadAttachment(groupId, attachment.id)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setImageUrl(objectUrl)
      })
      .catch(() => {
        if (active) setImageUrl(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [groupId, attachment.id, isImage])

  const download = async () => {
    try {
      setLoading(true)
      const blob = await downloadAttachment(groupId, attachment.id)
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = objectUrl
      link.download = attachment.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(objectUrl)
    } finally {
      setLoading(false)
    }
  }

  if (isImage) {
    return (
      <button
        type="button"
        className="block max-w-64 rounded-lg overflow-hidden border border-base-300 bg-base-200"
        onClick={() => {
          if (imageUrl) window.open(imageUrl, "_blank", "noopener,noreferrer")
        }}
        disabled={!imageUrl || loading}
        aria-label={`Ouvrir l'image ${attachment.name}`}
      >
        {imageUrl ? (
          <img src={imageUrl} alt={attachment.name} className="max-h-64 w-full object-cover" />
        ) : (
          <span className="loading loading-spinner loading-sm m-3" aria-label="Chargement de l'image" />
        )}
      </button>
    )
  }

  return (
    <button
      type="button"
      className="flex items-center gap-3 min-w-0 max-w-72 rounded-lg border border-base-300 bg-base-100 p-3 text-left"
      onClick={download}
      disabled={loading}
      aria-label={`Télécharger ${attachment.name}`}
    >
      <svg xmlns="http://www.w3.org/2000/svg" className="h-7 w-7 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 3h7l4 4v14H7V3zm7 0v5h5M9 13h6m-6 4h6" />
      </svg>
      <span className="min-w-0">
        <span className="block truncate font-medium">{attachment.name}</span>
        <span className="block text-xs opacity-60">{readableSize(attachment.size)}</span>
      </span>
    </button>
  )
}

export default ChatAttachment
