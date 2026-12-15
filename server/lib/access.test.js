// Tests des règles d'accès centralisées (lib/access.js).
// Fonctions pures : pas besoin de base de données ni de serveur.
// Lancer avec `npm test` dans server/.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isAdminRole,
  visibleProjectsCondition,
  canManageProject,
  canCreateDocumentation,
  canEditDocumentation,
  canDeleteDocumentation,
  canReviewProposal,
  reviewableProposalsCondition,
  canManageGroup,
  canReadGroupMessages,
  canPostGroupMessage,
  canEditGroupMessage,
  canDeleteGroupMessage,
} from "./access.js";

// --- Utilisateurs types (même forme que req.user après verifyToken) ---
const user = (id, role, group_id = null, group_role = null) => ({ id, role, group_id, group_role });

const superadmin = user(1, "superadmin");
const admin = user(2, "admin");
const modo = user(3, "modo");
const owner = user(4, "member", 1, "owner");
const membre = user(5, "member", 1, "member");
const autreGroupe = user(6, "member", 2, "member");
const sansGroupe = user(7, "member");
const ownerAutreGroupe = user(8, "member", 2, "owner");

const tous = { superadmin, admin, modo, owner, membre, autreGroupe, sansGroupe, ownerAutreGroupe };

// Vérifie une règle pour chaque utilisateur : `autorises` = noms attendus à true,
// tous les autres doivent être à false.
const verifierMatrice = (regle, autorises) => {
  for (const [nom, u] of Object.entries(tous)) {
    assert.equal(regle(u), autorises.includes(nom), `${nom} : attendu ${autorises.includes(nom)}`);
  }
};

// --- Projets et docs types ---
const projetGroupe1 = { id: 10, created_by: membre.id, group_id: 1, visibility: "group" };
const projetPublicSansGroupe = { id: 11, created_by: sansGroupe.id, group_id: null, visibility: "public" };
const projetPublicDeMembre = { id: 12, created_by: membre.id, group_id: null, visibility: "public" };

// Doc telle que renvoyée par findVisibleDocumentation
const doc = (created_by, projet) => ({
  created_by,
  project_group_id: projet.group_id,
  project_created_by: projet.created_by,
});

describe("isAdminRole", () => {
  it("admin et superadmin seulement", () => {
    assert.equal(isAdminRole("admin"), true);
    assert.equal(isAdminRole("superadmin"), true);
    assert.equal(isAdminRole("modo"), false);
    assert.equal(isAdminRole("member"), false);
    assert.equal(isAdminRole(undefined), false);
  });
});

describe("visibleProjectsCondition", () => {
  it("les admins voient tout", () => {
    assert.deepEqual(visibleProjectsCondition(admin), { sql: "1 = 1", params: [] });
    assert.deepEqual(visibleProjectsCondition(superadmin), { sql: "1 = 1", params: [] });
  });

  it("les autres : public, créés par eux, ou de leur groupe", () => {
    const { sql, params } = visibleProjectsCondition(membre, "pr");
    assert.match(sql, /pr\.visibility = 'public'/);
    assert.match(sql, /pr\.created_by = \?/);
    assert.match(sql, /pr\.group_id = \?/);
    assert.deepEqual(params, [membre.id, 1]);
  });

  it("sans groupe : group_id à null (ne matche aucun projet de groupe)", () => {
    assert.deepEqual(visibleProjectsCondition(sansGroupe).params, [sansGroupe.id, null]);
  });

  it("les modos n'ont pas d'accès étendu aux projets privés", () => {
    assert.notEqual(visibleProjectsCondition(modo).sql, "1 = 1");
  });
});

describe("canManageProject", () => {
  it("projet de groupe : créateur, owner du groupe, admins", () => {
    verifierMatrice((u) => canManageProject(u, projetGroupe1), ["superadmin", "admin", "owner", "membre"]);
  });

  it("projet sans groupe : créateur et admins seulement", () => {
    verifierMatrice((u) => canManageProject(u, projetPublicSansGroupe), ["superadmin", "admin", "sansGroupe"]);
  });
});

describe("canCreateDocumentation", () => {
  it("projet de groupe : admins et membres du groupe", () => {
    verifierMatrice((u) => canCreateDocumentation(u, projetGroupe1), ["superadmin", "admin", "owner", "membre"]);
  });

  it("projet public créé par un utilisateur sans groupe : admins seulement", () => {
    verifierMatrice((u) => canCreateDocumentation(u, projetPublicSansGroupe), ["superadmin", "admin"]);
  });

  it("projet public créé par un membre de groupe : admins et son créateur", () => {
    verifierMatrice((u) => canCreateDocumentation(u, projetPublicDeMembre), ["superadmin", "admin", "membre"]);
  });

  it("les modos ne créent pas hors de leur groupe", () => {
    assert.equal(canCreateDocumentation(modo, projetGroupe1), false);
  });
});

describe("canEditDocumentation", () => {
  it("doc écrite par le membre dans le projet du groupe 1", () => {
    verifierMatrice(
      (u) => canEditDocumentation(u, doc(membre.id, projetGroupe1)),
      ["superadmin", "admin", "modo", "owner", "membre"]
    );
  });

  it("doc écrite par l'owner : un simple membre (créateur du projet) peut aussi la modifier", () => {
    verifierMatrice(
      (u) => canEditDocumentation(u, doc(owner.id, projetGroupe1)),
      ["superadmin", "admin", "modo", "owner", "membre"]
    );
  });

  it("un membre du groupe qui n'est ni auteur ni créateur ni owner : non", () => {
    const projetDeLOwner = { ...projetGroupe1, created_by: owner.id };
    verifierMatrice(
      (u) => canEditDocumentation(u, doc(owner.id, projetDeLOwner)),
      ["superadmin", "admin", "modo", "owner"]
    );
  });

  it("auteur qui a quitté le groupe : il ne peut plus modifier", () => {
    const exMembre = user(9, "member");
    assert.equal(canEditDocumentation(exMembre, doc(exMembre.id, projetGroupe1)), false);
  });

  it("projet public d'un utilisateur sans groupe : admins et modos seulement", () => {
    verifierMatrice(
      (u) => canEditDocumentation(u, doc(sansGroupe.id, projetPublicSansGroupe)),
      ["superadmin", "admin", "modo"]
    );
  });
});

describe("canDeleteDocumentation", () => {
  it("ajoute ceux qui gèrent le projet à ceux qui peuvent modifier", () => {
    const d = doc(sansGroupe.id, projetPublicSansGroupe);
    // sansGroupe ne peut pas modifier, mais il a créé le projet : il peut supprimer
    assert.equal(canEditDocumentation(sansGroupe, d), false);
    verifierMatrice(
      (u) => canDeleteDocumentation(u, d, projetPublicSansGroupe),
      ["superadmin", "admin", "modo", "sansGroupe"]
    );
  });
});

describe("canReviewProposal", () => {
  it("suit exactement canEditDocumentation", () => {
    const docs = [
      doc(membre.id, projetGroupe1),
      doc(owner.id, { ...projetGroupe1, created_by: owner.id }),
      doc(sansGroupe.id, projetPublicSansGroupe),
      doc(membre.id, projetPublicDeMembre),
    ];
    for (const d of docs) {
      for (const u of Object.values(tous)) {
        assert.equal(canReviewProposal(u, d), canEditDocumentation(u, d));
      }
    }
  });
});

describe("canManageGroup", () => {
  it("owner de ce groupe et admins", () => {
    verifierMatrice((u) => canManageGroup(u, 1), ["superadmin", "admin", "owner"]);
    verifierMatrice((u) => canManageGroup(u, 2), ["superadmin", "admin", "ownerAutreGroupe"]);
  });
});

// --- Messagerie de groupe ---

// Message type du groupe 1, tel que lu dans group_messages
const maintenant = new Date("2026-12-15T16:30:00.000Z");
const ilYa = (minutes) => new Date(maintenant.getTime() - minutes * 60 * 1000);
const message = (author_id, { group_id = 1, created_at = ilYa(5), deleted_at = null } = {}) => ({
  id: 42,
  group_id,
  author_id,
  created_at,
  deleted_at,
});

// Auteur d'un message du groupe 1 qui a quitté le groupe depuis
const exMembre = user(9, "member");

describe("canReadGroupMessages", () => {
  it("groupe 1 : ses membres, modos et admins", () => {
    verifierMatrice((u) => canReadGroupMessages(u, 1), ["superadmin", "admin", "modo", "owner", "membre"]);
  });

  it("groupe 2 : ses membres, modos et admins", () => {
    verifierMatrice(
      (u) => canReadGroupMessages(u, 2),
      ["superadmin", "admin", "modo", "autreGroupe", "ownerAutreGroupe"]
    );
  });

  it("auteur qui a quitté le groupe : il ne lit plus", () => {
    assert.equal(canReadGroupMessages(exMembre, 1), false);
  });
});

describe("canPostGroupMessage", () => {
  it("membres du groupe uniquement, pas les admins ni les modos", () => {
    verifierMatrice((u) => canPostGroupMessage(u, 1), ["owner", "membre"]);
    verifierMatrice((u) => canPostGroupMessage(u, 2), ["autreGroupe", "ownerAutreGroupe"]);
  });

  it("auteur qui a quitté le groupe : il n'écrit plus", () => {
    assert.equal(canPostGroupMessage(exMembre, 1), false);
  });
});

describe("canEditGroupMessage", () => {
  it("message récent du membre : son auteur seulement", () => {
    verifierMatrice((u) => canEditGroupMessage(u, message(membre.id), maintenant), ["membre"]);
  });

  it("message récent de l'owner : l'owner seulement (pas les admins ni les modos)", () => {
    verifierMatrice((u) => canEditGroupMessage(u, message(owner.id), maintenant), ["owner"]);
  });

  it("message de plus de 15 min : personne", () => {
    verifierMatrice((u) => canEditGroupMessage(u, message(membre.id, { created_at: ilYa(16) }), maintenant), []);
  });

  it("limite des 15 min : 14 min 59 s oui, 15 min non", () => {
    const presque = new Date(maintenant.getTime() - (15 * 60 - 1) * 1000);
    assert.equal(canEditGroupMessage(membre, message(membre.id, { created_at: presque }), maintenant), true);
    assert.equal(canEditGroupMessage(membre, message(membre.id, { created_at: ilYa(15) }), maintenant), false);
  });

  it("created_at en chaîne ISO (format JSON) : même résultat", () => {
    const m = message(membre.id, { created_at: ilYa(5).toISOString() });
    assert.equal(canEditGroupMessage(membre, m, maintenant), true);
  });

  it("message déjà supprimé : personne", () => {
    verifierMatrice(
      (u) => canEditGroupMessage(u, message(membre.id, { deleted_at: ilYa(1) }), maintenant),
      []
    );
  });

  it("auteur qui a quitté le groupe : il ne modifie plus", () => {
    assert.equal(canEditGroupMessage(exMembre, message(exMembre.id), maintenant), false);
  });

  it("message d'un compte supprimé (author_id NULL) : personne", () => {
    verifierMatrice((u) => canEditGroupMessage(u, message(null), maintenant), []);
  });
});

describe("canDeleteGroupMessage", () => {
  it("message du membre : auteur, owner du groupe, modos, admins", () => {
    verifierMatrice(
      (u) => canDeleteGroupMessage(u, message(membre.id)),
      ["superadmin", "admin", "modo", "owner", "membre"]
    );
  });

  it("message de l'owner : un simple membre ne le supprime pas", () => {
    verifierMatrice(
      (u) => canDeleteGroupMessage(u, message(owner.id)),
      ["superadmin", "admin", "modo", "owner"]
    );
  });

  it("message du groupe 2 : l'owner du groupe 1 n'y touche pas", () => {
    verifierMatrice(
      (u) => canDeleteGroupMessage(u, message(autreGroupe.id, { group_id: 2 })),
      ["superadmin", "admin", "modo", "autreGroupe", "ownerAutreGroupe"]
    );
  });

  it("pas de limite de temps pour supprimer", () => {
    assert.equal(canDeleteGroupMessage(membre, message(membre.id, { created_at: ilYa(60 * 24) })), true);
  });

  it("message déjà supprimé : personne", () => {
    verifierMatrice((u) => canDeleteGroupMessage(u, message(membre.id, { deleted_at: ilYa(1) })), []);
  });

  it("auteur qui a quitté le groupe : il ne supprime plus", () => {
    assert.equal(canDeleteGroupMessage(exMembre, message(exMembre.id)), false);
  });

  it("message d'un compte supprimé : owner du groupe, modos, admins", () => {
    verifierMatrice((u) => canDeleteGroupMessage(u, message(null)), ["superadmin", "admin", "modo", "owner"]);
  });
});

// --- Cohérence entre le filtre SQL et le contrôle JS des propositions ---

// Évalue une condition produite par reviewableProposalsCondition sur une ligne
// factice. Petit interpréteur limité aux formes écrites dans access.js :
// `alias.colonne = ?`, `1 = 1`, `1 = 0`, AND, OR, parenthèses. Respecte la
// logique SQL : une comparaison avec NULL est fausse.
const evaluerSql = ({ sql, params }, ligne) => {
  let i = 0;
  const valeur = (terme) => {
    if (terme === "?") return params[i++];
    if (/^\d+$/.test(terme)) return Number(terme);
    if (!(terme in ligne)) throw new Error(`Colonne inconnue dans le test : ${terme}`);
    return ligne[terme];
  };
  const js = sql
    .replace(/([\w.?]+)\s*=\s*([\w.?]+)/g, (_, a, b) => {
      const va = valeur(a);
      const vb = valeur(b);
      return va != null && vb != null && va === vb ? "true" : "false";
    })
    .replace(/\bAND\b/g, "&&")
    .replace(/\bOR\b/g, "||");
  assert.match(js, /^[\s()&|truefals]+$/, `Condition non reconnue : ${sql}`);
  return Function(`return (${js});`)();
};

describe("reviewableProposalsCondition", () => {
  it("admins et modos : toutes les propositions", () => {
    for (const u of [superadmin, admin, modo]) {
      assert.deepEqual(reviewableProposalsCondition(u), { sql: "1 = 1", params: [] });
    }
  });

  it("sans groupe : aucune", () => {
    assert.deepEqual(reviewableProposalsCondition(sansGroupe), { sql: "1 = 0", params: [] });
  });

  it("utilise les alias demandés", () => {
    const { sql } = reviewableProposalsCondition(membre, "doc", "proj");
    assert.match(sql, /doc\.created_by/);
    assert.match(sql, /proj\.group_id/);
  });

  it("le filtre SQL donne le même résultat que canReviewProposal", () => {
    const projets = [
      projetGroupe1,
      { ...projetGroupe1, created_by: owner.id },
      { ...projetGroupe1, group_id: 2, created_by: autreGroupe.id },
      projetPublicSansGroupe,
      projetPublicDeMembre,
      // Projet public créé par un owner, hors de son groupe
      { id: 13, created_by: owner.id, group_id: null, visibility: "public" },
    ];
    const auteurs = [membre.id, owner.id, autreGroupe.id, sansGroupe.id];

    for (const projet of projets) {
      for (const auteur of auteurs) {
        const d = doc(auteur, projet);
        const ligne = { "d.created_by": auteur, "p.group_id": projet.group_id, "p.created_by": projet.created_by };
        for (const [nom, u] of Object.entries(tous)) {
          assert.equal(
            evaluerSql(reviewableProposalsCondition(u), ligne),
            canReviewProposal(u, d),
            `${nom}, auteur ${auteur}, projet ${JSON.stringify(projet)}`
          );
        }
      }
    }
  });
});
