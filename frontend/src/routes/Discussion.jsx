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
      <main className="p-6 m-6 mt-26 flex flex-col gap-6 max-w-3xl">
        <h1 className="text-4xl font-bold">Discussion</h1>

        {error && <div role="alert" className="alert alert-error alert-soft">{error}</div>}
        {group === undefined && !error && <span className="loading loading-spinner loading-lg"></span>}

        {group === null && (
          <div className="card bg-base-100 border border-base-300">
            <div className="card-body gap-4">
              <p>La discussion est réservée aux membres d'un groupe. Vous ne faites partie d'aucun groupe.</p>
              <NavLink to="/group" className="btn btn-primary self-start">Créer ou rejoindre un groupe</NavLink>
            </div>
          </div>
        )}

        {group && <GroupChat key={group.id} groupId={group.id} title={group.name} />}
      </main>
    </AppLayout>
  )
}

export default Discussion
