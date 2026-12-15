import { api } from "../api"

export const USE_MOCK = false

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()

const mockMessages = [
  {
    id: 1,
    author: { id: 2, name: "Camille", avatar_url: null },
    body: "Bienvenue dans la discussion du groupe !",
    created_at: minutesAgo(90),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 2,
    author: { id: 1, name: "RomainDucos", avatar_url: null },
    body: "Je peux préparer la structure de la documentation.",
    created_at: minutesAgo(80),
    edited_at: null,
    deleted: false,
    can_delete: true,
  },
  {
    id: 3,
    author: { id: 3, name: "Nora", avatar_url: null },
    body: "Parfait, je relis le plan.",
    created_at: minutesAgo(70),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 4,
    author: { id: 2, name: "Camille", avatar_url: null },
    body: "J'ai ajouté les premières étapes d'installation.",
    created_at: minutesAgo(62),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 5,
    author: { id: 4, name: "Léo", avatar_url: null },
    body: "Merci, je vérifie sur Linux et macOS.",
    created_at: minutesAgo(55),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 6,
    author: { id: 1, name: "RomainDucos", avatar_url: null },
    body: "J'ai corrigé le lien vers le dépôt.",
    created_at: minutesAgo(48),
    edited_at: minutesAgo(46),
    deleted: false,
    can_delete: true,
  },
  {
    id: 7,
    author: { id: 3, name: "Nora", avatar_url: null },
    body: "La section sur les dépendances est claire.",
    created_at: minutesAgo(42),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 8,
    author: { id: 2, name: "Camille", avatar_url: null },
    body: "On garde les commandes dans des blocs séparés ?",
    created_at: minutesAgo(37),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 9,
    author: { id: 4, name: "Léo", avatar_url: null },
    body: "Oui, avec une commande par étape.",
    created_at: minutesAgo(32),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 10,
    author: { id: 1, name: "RomainDucos", avatar_url: null },
    body: "Je mets aussi un exemple de configuration.",
    created_at: minutesAgo(27),
    edited_at: null,
    deleted: false,
    can_delete: true,
  },
  {
    id: 11,
    author: { id: 3, name: "Nora", avatar_url: null },
    body: "Le rendu fonctionne avec le thème sombre.",
    created_at: minutesAgo(22),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 12,
    author: { id: 2, name: "Camille", avatar_url: null },
    body: "J'ai partagé les captures dans le dossier du projet.",
    created_at: minutesAgo(18),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 13,
    author: { id: 4, name: "Léo", avatar_url: null },
    body: "Je vais tester le parcours d'inscription.",
    created_at: minutesAgo(15),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 14,
    author: { id: 1, name: "RomainDucos", avatar_url: null },
    body: "J'ai repris le message pour préciser les prochaines étapes.",
    created_at: minutesAgo(12),
    edited_at: minutesAgo(10),
    deleted: false,
    can_delete: true,
  },
  {
    id: 15,
    author: { id: 3, name: "Nora", avatar_url: null },
    body: "Le guide de démarrage est prêt pour une relecture.",
    created_at: minutesAgo(9),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 16,
    author: null,
    body: "À vérifier avec le compte de test.",
    created_at: minutesAgo(7),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 17,
    author: { id: 4, name: "Léo", avatar_url: null },
    body: "Je peux faire la dernière passe sur les liens.",
    created_at: minutesAgo(5),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 18,
    author: { id: 2, name: "Camille", avatar_url: null },
    body: "Le script doit rester du texte : <script>alert(1)</script>",
    created_at: minutesAgo(4),
    edited_at: null,
    deleted: false,
    can_delete: false,
  },
  {
    id: 19,
    author: { id: 1, name: "RomainDucos", avatar_url: null },
    body: "Pour la mise à jour, voici les étapes :\n- récupérer les changements\n- lancer les tests\n- vérifier le résultat",
    created_at: minutesAgo(3),
    edited_at: null,
    deleted: false,
    can_delete: true,
  },
  {
    id: 20,
    author: { id: 3, name: "Nora", avatar_url: null },
    body: "",
    created_at: minutesAgo(2),
    edited_at: null,
    deleted: true,
    can_delete: true,
  },
  {
    id: 21,
    author: { id: 1, name: "RomainDucos", avatar_url: null },
    body: "La démo est prête.",
    created_at: minutesAgo(1),
    edited_at: null,
    deleted: false,
    can_delete: true,
  },
].map((message) => ({ ...message, group_id: 1 }))

let nextMessageId = mockMessages.at(-1).id + 1

const copyMessage = (message, groupId) => ({
  ...message,
  group_id: groupId,
  author: message.author ? { ...message.author } : null,
})

const mockListMessages = (groupId, before) => {
  const available = mockMessages.filter((message) => before == null || message.id < Number(before))
  const messages = available.slice(-20).map((message) => copyMessage(message, groupId))
  return { messages, has_more: available.length > messages.length }
}

export const listMessages = async (groupId, { before } = {}) => {
  if (USE_MOCK) return mockListMessages(groupId, before)

  const response = await api.get(`/api/groups/${groupId}/messages`, {
    params: before == null ? undefined : { before },
  })
  return response.data
}

export const postMessage = async (groupId, body, files = []) => {
  if (USE_MOCK) {
    const message = {
      id: nextMessageId++,
      group_id: groupId,
      author: { id: 1, name: "RomainDucos", avatar_url: null },
      body: body || "",
      created_at: new Date().toISOString(),
      edited_at: null,
      deleted: false,
      can_delete: true,
      attachments: files.map((file, index) => ({
        id: nextMessageId * 100 + index,
        name: file.name,
        mime: file.type,
        size: file.size,
        kind: file.type.startsWith("image/") ? "image" : "file",
      })),
    }
    mockMessages.push(message)
    return { message: copyMessage(message, groupId) }
  }

  let payload
  const config = undefined
  if (files.length > 0) {
    payload = new FormData()
    if (body) payload.append("body", body)
    files.forEach((file) => payload.append("files", file))
  } else {
    payload = { body }
  }

  const response = await api.post(`/api/groups/${groupId}/messages`, payload, files.length > 0 ? {
    headers: { "Content-Type": "multipart/form-data" },
  } : config)
  return response.data
}

export const listFiles = async (groupId, { before } = {}) => {
  if (USE_MOCK) return { files: [], has_more: false }

  const response = await api.get(`/api/groups/${groupId}/files`, {
    params: before == null ? { limit: 50 } : { before, limit: 50 },
  })
  return response.data
}

export const listLinks = async (groupId) => {
  if (USE_MOCK) return { links: [] }

  const response = await api.get(`/api/groups/${groupId}/links`, {
    params: { limit: 100 },
  })
  return response.data
}

export const downloadAttachment = async (groupId, attachmentId) => {
  const response = await api.get(
    `/api/groups/${groupId}/attachments/${attachmentId}`,
    { responseType: "blob" }
  )
  return response.data
}

export const updateMessage = async (groupId, id, body) => {
  if (USE_MOCK) {
    const message = mockMessages.find((item) => item.id === Number(id))
    if (!message) throw new Error("Message introuvable")
    Object.assign(message, { body, edited_at: new Date().toISOString() })
    return { message: copyMessage(message, groupId) }
  }

  const response = await api.put(`/api/groups/${groupId}/messages/${id}`, { body })
  return response.data
}

export const deleteMessage = async (groupId, id) => {
  if (USE_MOCK) {
    const message = mockMessages.find((item) => item.id === Number(id))
    if (!message) throw new Error("Message introuvable")
    Object.assign(message, { body: "", deleted: true })
    return { message: copyMessage(message, groupId) }
  }

  const response = await api.delete(`/api/groups/${groupId}/messages/${id}`)
  return response.data
}

export const getUnreadCount = async () => {
  if (USE_MOCK) return { count: 0 }

  const response = await api.get("/api/groups/me/messages/unread-count")
  return response.data
}

export const markAsRead = async (groupId, lastReadMessageId) => {
  if (USE_MOCK) return

  await api.put(`/api/groups/${groupId}/messages/read`, {
    last_read_message_id: lastReadMessageId,
  })
}
