import { body, validationResult } from "express-validator";

const handleValidation = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      message: errors.array()[0].msg,
      errors: errors.array(),
    });
  }
  next();
};

export const validateGroupMessage = [
  body("body")
    .trim()
    .notEmpty()
    .withMessage("Le message est requis")
    .isLength({ min: 1, max: 2000 })
    .withMessage("Le message doit faire entre 1 et 2000 caractères"),
  handleValidation,
];
