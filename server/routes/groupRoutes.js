import express from "express";
import { verifyToken } from "../middleware/auth.js";
import { validateIdParam } from "../middleware/validates.js";
import { groupMessageLimiter } from "../middleware/groupMessageLimiter.js";
import { validateGroup } from "../validators/groupValidators.js";
import { validateGroupMessage } from "../validators/groupMessageValidators.js";
import {
  getMyGroup,
  countMyInvitations,
  getGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  inviteMember,
  cancelInvitation,
  acceptInvitation,
  declineInvitation,
  removeMember,
  updateMemberRole,
} from "../controllers/groupController.js";
import {
  listMessages,
  postMessage,
  updateMessage,
  deleteMessage,
} from "../controllers/groupMessageController.js";
import {
  getUnreadCount,
  markAsRead,
} from "../controllers/groupMessageReadController.js";

const router = express.Router();

router.use(verifyToken);
router.param("id", validateIdParam);
router.param("userId", validateIdParam);
router.param("invitationId", validateIdParam);
router.param("messageId", validateIdParam);

// Mon groupe et mes invitations
router.get("/me", getMyGroup);
router.get("/me/invitations/count", countMyInvitations);
router.get("/me/messages/unread-count", getUnreadCount);
router.post("/invitations/:invitationId/accept", acceptInvitation);
router.post("/invitations/:invitationId/decline", declineInvitation);

// Gestion d'un groupe
router.post("/", validateGroup, createGroup);
router.get("/:id", getGroup);
router.put("/:id", validateGroup, updateGroup);
router.delete("/:id", deleteGroup);
router.post("/:id/invitations", inviteMember);
router.delete("/:id/invitations/:invitationId", cancelInvitation);
router.put("/:id/members/:userId", updateMemberRole);
router.delete("/:id/members/:userId", removeMember);
router.put("/:id/messages/read", markAsRead);
router.get("/:id/messages", listMessages);
router.post("/:id/messages", groupMessageLimiter, validateGroupMessage, postMessage);
router.put("/:id/messages/:messageId", validateGroupMessage, updateMessage);
router.delete("/:id/messages/:messageId", deleteMessage);

export default router;
