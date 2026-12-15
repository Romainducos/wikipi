import express from "express";
import { verifyToken } from "../middleware/auth.js";
import { validateIdParam } from "../middleware/validates.js";
import { groupMessageLimiter } from "../middleware/groupMessageLimiter.js";
import { uploadMessageFiles } from "../middleware/uploadMessageFiles.js";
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
  downloadAttachment,
  listFiles,
  listLinks,
} from "../controllers/groupAttachmentController.js";
import {
  getUnreadCount,
  markAsRead,
} from "../controllers/groupMessageReadController.js";

const router = express.Router();

// Validation habituelle (texte obligatoire, 2000 caractères max), appelable
// comme un seul middleware
const requireMessageText = express.Router().use(validateGroupMessage);

// Envoi d'un message : avec au moins un fichier, le texte devient facultatif
// (seule la longueur est vérifiée) ; sans fichier, il reste obligatoire.
// Passe après uploadMessageFiles, qui remplit req.files et req.body.
const validatePostedMessage = (req, res, next) => {
  if (!req.files?.length) return requireMessageText(req, res, next);
  const { body } = req.body;
  if (body != null && typeof body !== "string") {
    return res.status(400).json({ message: "Le message doit être un texte" });
  }
  const text = (body ?? "").trim();
  if (text.length > 2000) {
    return res.status(400).json({ message: "Le message doit faire 2000 caractères au plus" });
  }
  req.body.body = text;
  next();
};

router.use(verifyToken);
router.param("id", validateIdParam);
router.param("userId", validateIdParam);
router.param("invitationId", validateIdParam);
router.param("messageId", validateIdParam);
router.param("attachmentId", validateIdParam);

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
router.post(
  "/:id/messages",
  groupMessageLimiter,
  uploadMessageFiles,
  validatePostedMessage,
  postMessage
);
router.put("/:id/messages/:messageId", validateGroupMessage, updateMessage);
router.delete("/:id/messages/:messageId", deleteMessage);
router.get("/:id/attachments/:attachmentId", downloadAttachment);
router.get("/:id/files", listFiles);
router.get("/:id/links", listLinks);

export default router;
