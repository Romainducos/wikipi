// Règles d'accès centralisées : qui voit quoi, qui peut modifier quoi.
// Toutes les requêtes et vérifications de droits passent par ici.
// `user` vient de verifyToken : id, role, group_id, group_role.

// Le super admin a tous les droits d'un admin
export const isAdminRole = (role) => role === "admin" || role === "superadmin";
const isAdmin = (user) => isAdminRole(user.role);
const isModerator = (user) => user.role === "modo";

// Owner du groupe auquel appartient le projet
const isGroupOwnerOf = (user, projectGroupId) =>
  user.group_role === "owner" &&
  projectGroupId != null &&
  projectGroupId === user.group_id;

// Condition SQL des projets visibles par l'utilisateur :
// publics, créés par lui, ou partagés avec son groupe.
// `alias` = alias de la table projects dans la requête.
export const visibleProjectsCondition = (user, alias = "p") => {
  if (isAdmin(user)) {
    return { sql: "1 = 1", params: [] };
  }
  return {
    sql: `(${alias}.visibility = 'public'
          OR ${alias}.created_by = ?
          OR (${alias}.visibility = 'group' AND ${alias}.group_id = ?))`,
    params: [user.id, user.group_id ?? null],
  };
};

// Modifier / supprimer un projet : créateur, owner du groupe du projet, admin
export const canManageProject = (user, project) =>
  isAdmin(user) ||
  project.created_by === user.id ||
  isGroupOwnerOf(user, project.group_id);

// Membre du groupe auquel appartient le projet
const isMemberOfProjectGroup = (user, projectGroupId) =>
  user.group_id != null &&
  projectGroupId != null &&
  projectGroupId === user.group_id;

// Créateur du projet, à condition d'être dans un groupe : couvre les projets
// publics / privés, qui n'ont pas de groupe
const isCreatorInGroup = (user, projectCreatorId) =>
  user.group_id != null && projectCreatorId === user.id;

// Créer une documentation : admin partout, sinon membre du groupe du projet
// ou créateur du projet (s'il est dans un groupe)
export const canCreateDocumentation = (user, project) =>
  isAdmin(user) ||
  isMemberOfProjectGroup(user, project.group_id) ||
  isCreatorInGroup(user, project.created_by);

// Modifier directement une documentation : admin et modo (modération), sinon
// créateur du projet (dans un groupe), ou membre du groupe du projet en tant
// qu'auteur ou owner du groupe.
// `documentation.project_group_id` / `project_created_by` = infos du projet.
export const canEditDocumentation = (user, documentation) =>
  isAdmin(user) ||
  isModerator(user) ||
  isCreatorInGroup(user, documentation.project_created_by) ||
  (isMemberOfProjectGroup(user, documentation.project_group_id) &&
    (documentation.created_by === user.id ||
      isGroupOwnerOf(user, documentation.project_group_id)));

// Supprimer une documentation : ceux qui peuvent la modifier + qui gère le projet
export const canDeleteDocumentation = (user, documentation, project) =>
  canEditDocumentation(user, documentation) || canManageProject(user, project);

// Valider / refuser une proposition : ceux qui peuvent modifier la doc
export const canReviewProposal = (user, documentation) =>
  canEditDocumentation(user, documentation);

// Condition SQL des propositions que l'utilisateur peut traiter.
// `docAlias` / `projectAlias` = alias des tables documentations / projects.
export const reviewableProposalsCondition = (user, docAlias = "d", projectAlias = "p") => {
  if (isAdmin(user) || isModerator(user)) {
    return { sql: "1 = 1", params: [] };
  }
  if (user.group_id == null) {
    return { sql: "1 = 0", params: [] };
  }
  if (user.group_role === "owner") {
    return {
      sql: `(${projectAlias}.group_id = ? OR ${projectAlias}.created_by = ?)`,
      params: [user.group_id, user.id],
    };
  }
  return {
    sql: `((${docAlias}.created_by = ? AND ${projectAlias}.group_id = ?) OR ${projectAlias}.created_by = ?)`,
    params: [user.id, user.group_id, user.id],
  };
};

// Gérer un groupe (modifier, inviter, retirer des membres) : owner ou admin
export const canManageGroup = (user, groupId) =>
  isAdmin(user) || (user.group_role === "owner" && user.group_id === groupId);

// --- Messagerie de groupe ---
// Être membre d'un groupe = même test que pour le groupe d'un projet.

// Durée pendant laquelle l'auteur peut modifier son message
const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

// Lire le fil d'un groupe : membres du groupe, plus admins et modos
// (modération, c'est affiché en haut du fil)
export const canReadGroupMessages = (user, groupId) =>
  isAdmin(user) ||
  isModerator(user) ||
  isMemberOfProjectGroup(user, groupId);

// Écrire dans le fil : membres du groupe uniquement. Un admin ou un modo
// hors du groupe lit mais n'écrit pas.
export const canPostGroupMessage = (user, groupId) =>
  isMemberOfProjectGroup(user, groupId);

// Modifier un message : son auteur, s'il est toujours dans le groupe, tant que
// le message n'est pas supprimé et a été envoyé il y a moins de 15 min.
// `message` = ligne de group_messages ; `now` passé en paramètre pour les tests.
export const canEditGroupMessage = (user, message, now = new Date()) =>
  message.deleted_at == null &&
  message.author_id === user.id &&
  isMemberOfProjectGroup(user, message.group_id) &&
  now.getTime() - new Date(message.created_at).getTime() < MESSAGE_EDIT_WINDOW_MS;

// Supprimer un message (suppression logique) : auteur toujours dans le groupe,
// owner du groupe, modos, admins. Un message déjà supprimé ne l'est pas deux fois.
export const canDeleteGroupMessage = (user, message) =>
  message.deleted_at == null &&
  (isAdmin(user) ||
    isModerator(user) ||
    isGroupOwnerOf(user, message.group_id) ||
    (message.author_id === user.id && isMemberOfProjectGroup(user, message.group_id)));
