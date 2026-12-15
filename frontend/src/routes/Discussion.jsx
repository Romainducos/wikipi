import { useEffect, useState } from "react"
import { NavLink } from "react-router-dom"
import AppLayout from "../components/Layout/AppLayout"
import GroupChat from "../components/Groups/GroupChat"
import { useAuthProtection } from "../hooks/useAuthProtection"
import { api } from "../api"
import { subscribe, GROUPS_CHANGED } from "../events"

// Page dédiée à la discussion du groupe, ouverte depuis l'onglet de la barre du haut
const Discussion = () => {
  useAuthProtection()
  const [group, setGroup] = useState(undefined) // undefined = chargement, null = pas de groupe
  const [error, setError] = useState(null)

  useEffect(() => {
    const load = () => {
      api.get("/api/groups/me")
        .then((res) => {
          setGroup(res.data.group ?? null)
          setError(null)
        })
        .catch((err) => setError(err.response?.data?.message || "Erreur lors du chargement du groupe"))
    }
    load()
    // Groupe rejoint, quitté ou supprimé depuis une autre page
    return subscribe(GROUPS_CHANGED, load)
  }, [])

  return (
    <AppLayout>
      {/* Toute la hauteur sous la barre du haut (82 px) : la conversation remplit l'écran */}
      <main className="pt-[82px] h-screen flex flex-col">
        {error && <div role="alert" className="alert alert-error alert-soft m-6">{error}</div>}
        {group === undefined && !error && <span className="loading loading-spinner loading-lg m-6"></span>}

        {group === null && (
          <div className="card bg-base-100 border border-base-300 m-6 max-w-xl">
            <div className="card-body gap-4">
              <h1 className="card-title">Discussion</h1>
              <p>La discussion est réservée aux membres d'un groupe. Vous ne faites partie d'aucun groupe.</p>
              <NavLink to="/group" className="btn btn-primary self-start">Créer ou rejoindre un groupe</NavLink>
            </div>
          </div>
        )}

        {group && (
          <div className="flex-1 min-h-0">
            <GroupChat key={group.id} groupId={group.id} title={group.name} variant="page" />
          </div>
        )}
      </main>
    </AppLayout>
  )
}

export default Discussion
