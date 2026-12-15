// Temps réel de la messagerie de groupe (Socket.io, même serveur HTTP que l'API).
// Chaque socket rejoint la room `group:<id>` de son groupe et la room
// `user:<id>` (pour le retrouver quand il quitte le groupe).
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { pool } from "./db.js";
import { frontendUrls } from "./frontendUrls.js";
import { canReadGroupMessages } from "./access.js";
import { toMessageJson } from "../controllers/groupMessageController.js";

// null tant que attachRealtime n'a pas été appelé (tests d'API sans serveur) :
// les fonctions d'émission ne font alors rien
let io = null;

const groupRoom = (groupId) => `group:${groupId}`;
const userRoom = (userId) => `user:${userId}`;

// Même vérification que le middleware verifyToken : token valide et
// utilisateur rechargé depuis la base avec son groupe
const loadUserFromToken = async (token) => {
  const decoded = jwt.verify(token, process.env.JWT_KEY);
  const [rows] = await pool.query(
    `SELECT u.id, u.name, u.email, u.role,
            gm.group_id, gm.role AS group_role
     FROM users u
     LEFT JOIN group_members gm ON gm.user_id = u.id
     WHERE u.id = ?`,
    [decoded.id]
  );
  return rows[0] ?? null;
};

export const attachRealtime = (httpServer) => {
  io = new Server(httpServer, { cors: { origin: frontendUrls } });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error("Token manquant"));
    }
    try {
      const user = await loadUserFromToken(token);
      if (!user) {
        return next(new Error("Utilisateur non trouvé"));
      }
      socket.data.user = user;
      next();
    } catch {
      next(new Error("Token invalide"));
    }
  });

  io.on("connection", (socket) => {
    const { user } = socket.data;
    socket.join(userRoom(user.id));
    // Les admins et modos hors du groupe lisent par l'API : pas de room en V2
    if (user.group_id != null && canReadGroupMessages(user, user.group_id)) {
      socket.join(groupRoom(user.group_id));
    }
  });

  return io;
};

// Le message est envoyé socket par socket : can_delete dépend du destinataire
const emitMessageToGroup = async (event, groupId, row) => {
  if (!io) return;
  const sockets = await io.in(groupRoom(groupId)).fetchSockets();
  for (const socket of sockets) {
    socket.emit(event, toMessageJson(row, socket.data.user));
  }
};

export const emitMessageNew = (groupId, row) => emitMessageToGroup("message:new", groupId, row);

export const emitMessageUpdated = (groupId, row) =>
  emitMessageToGroup("message:updated", groupId, row);

export const emitMessageDeleted = (groupId, id) => {
  if (!io) return;
  io.to(groupRoom(groupId)).emit("message:deleted", { id, group_id: groupId });
};

// Membre retiré, parti, ou groupe supprimé : ses sockets quittent la room,
// sinon il continuerait à recevoir les messages
export const removeUserFromGroup = async (userId, groupId) => {
  if (!io) return;
  const sockets = await io.in(userRoom(userId)).fetchSockets();
  for (const socket of sockets) {
    socket.leave(groupRoom(groupId));
    if (socket.data.user.group_id === groupId) {
      socket.data.user = { ...socket.data.user, group_id: null, group_role: null };
    }
    socket.emit("group:left", { group_id: groupId });
  }
};
