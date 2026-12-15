import { io } from "socket.io-client"

export const REALTIME_EVENTS = {
  MESSAGE_NEW: "message:new",
  MESSAGE_UPDATED: "message:updated",
  MESSAGE_DELETED: "message:deleted",
  GROUP_LEFT: "group:left",
}

const connectionListeners = new Set()
let socket = null

const notifyConnectionChange = () => {
  const connected = socket?.connected ?? false
  connectionListeners.forEach((listener) => listener(connected))
}

const getSocket = () => {
  const token = localStorage.getItem("token")
  if (!token) return null

  if (socket && socket.auth.token !== token) {
    socket.disconnect()
    socket = null
  }

  if (!socket) {
    socket = io(import.meta.env.VITE_API_URL || "http://localhost:3000", {
      auth: { token },
      autoConnect: false,
    })
    socket.on("connect", notifyConnectionChange)
    socket.on("disconnect", notifyConnectionChange)
    socket.connect()
  }

  return socket
}

export const subscribeToRealtimeEvent = (eventName, listener) => {
  const activeSocket = getSocket()
  if (!activeSocket) return () => {}

  activeSocket.on(eventName, listener)
  return () => activeSocket.off(eventName, listener)
}

export const onRealtimeConnectionChange = (listener) => {
  connectionListeners.add(listener)
  listener(getSocket()?.connected ?? false)
  return () => connectionListeners.delete(listener)
}

export const disconnectRealtime = () => {
  if (socket) {
    socket.disconnect()
    socket.removeAllListeners()
    socket = null
  }
  notifyConnectionChange()
}
