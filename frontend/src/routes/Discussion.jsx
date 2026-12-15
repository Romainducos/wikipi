import { useEffect, useRef, useState } from "react"
import { NavLink } from "react-router-dom"
import AppLayout from "../components/Layout/AppLayout"
import GroupChat from "../components/Groups/GroupChat"
import ChatSidePanel from "../components/Groups/ChatSidePanel"
import { useAuthProtection } from "../hooks/useAuthProtection"
import { api } from "../api"
import { subscribe, GROUPS_CHANGED } from "../events"

// Page dédiée à la discussion du groupe, ouverte depuis l'onglet de la barre du haut
const Discussion = () => {
  useAuthProtection()
  const [group, setGroup] = useState(undefined) // undefined = chargement, null = pas de groupe
  const [error, setError] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const panelDialogRef = useRef(null)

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
          <>
            <div className="flex-1 min-h-0 flex">
              <div className="flex-1 min-w-0 min-h-0">
                <GroupChat
                  key={group.id}
                  groupId={group.id}
                  title={group.name}
                  variant="page"
                  onMessagesChanged={() => setRefreshKey((key) => key + 1)}
                  onOpenPanel={() => panelDialogRef.current?.showModal()}
                />
              </div>
              <ChatSidePanel
                groupId={group.id}
                refreshKey={refreshKey}
                className="hidden xl:flex w-80 border-l border-base-300"
              />
            </div>
            <dialog ref={panelDialogRef} className="modal">
              <div className="modal-box w-[min(90vw,380px)] h-[min(80vh,720px)] p-0 flex flex-col">
                <div className="flex items-center justify-between border-b border-base-300 px-3 py-2">
                  <h3 className="font-bold">Fichiers & liens</h3>
                  <form method="dialog">
                    <button type="submit" className="btn btn-sm btn-ghost btn-circle" aria-label="Fermer">
                      ×
                    </button>
                  </form>
                </div>
                <ChatSidePanel groupId={group.id} refreshKey={refreshKey} className="flex-1" />
              </div>
              <form method="dialog" className="modal-backdrop">
                <button aria-label="Fermer">Fermer</button>
              </form>
            </dialog>
          </>
        )}
      </main>
    </AppLayout>
  )
}

export default Discussion
