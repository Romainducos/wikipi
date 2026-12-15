import rateLimit from "express-rate-limit";

export const groupMessageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.MESSAGE_RATE_LIMIT) || 30,
  keyGenerator: (req) => `user-${req.user.id}`,
  message: { message: "Trop de messages, réessayez dans une minute" },
});
