"use client";

import { useEffect, useState } from "react";
import {
  BarChart3,
  Check,
  Copy,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Plus,
  Shield,
  SlidersHorizontal,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { api, errorMessage, type AdminUser, type AuthUser } from "@/lib/api";
import { AdminModelsConfigTab } from "@/components/admin-models-config-tab";
import { AdminUsageDashboard } from "@/components/admin-usage-dashboard";

type AdminTab = "usage" | "models" | "users";

export function AdminPanel({
  currentUser,
  onClose,
  initialTab = "usage",
}: {
  currentUser: AuthUser;
  onClose: () => void;
  initialTab?: AdminTab;
}) {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [expanded, setExpanded] = useState(false);

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [invitationUrl, setInvitationUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<AdminUser[]>("/admin/users")
      .then(result => {
        if (active) setUsers(result);
      })
      .catch(reason => {
        if (active) setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function createInvitation() {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const invitation = await api<{ token: string; expires_at: string }>("/admin/invitations", { method: "POST" });
      setInvitationUrl(`${window.location.origin}/#invite=${encodeURIComponent(invitation.token)}`);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(invitationUrl);
      setCopied(true);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  async function toggleUser(user: AdminUser) {
    setBusy(true);
    setError("");
    try {
      const updated = await api<AdminUser>(`/admin/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !user.active }),
      });
      setUsers(old => old.map(item => (item.id === updated.id ? updated : item)));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const panelStyle: React.CSSProperties =
    activeTab === "usage" || activeTab === "models"
      ? expanded
        ? { width: "calc(100vw - 24px)", maxWidth: "none", maxHeight: "calc(100dvh - 24px)" }
        : { width: "min(1180px, calc(100vw - 28px))", maxWidth: "none", maxHeight: "calc(100dvh - 36px)" }
      : { width: "min(560px, calc(100vw - 28px))", maxHeight: "min(760px, calc(100dvh - 36px))" };

  return (
    <div
      className="modal-backdrop admin-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="admin-panel" style={panelStyle} role="dialog" aria-modal="true" aria-labelledby="admin-title">
        <header className="admin-heading">
          <div>
            <span className="eyebrow">ZONE ADMINISTRATION</span>
            <h2 id="admin-title">
              {activeTab === "usage"
                ? "Consommation & Coûts IA"
                : activeTab === "models"
                  ? "Affectation Tâches → Modèles"
                  : "Utilisateurs & Invitations"}
            </h2>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {(activeTab === "usage" || activeTab === "models") && (
              <button
                type="button"
                className="icon-button"
                onClick={() => setExpanded(prev => !prev)}
                aria-label={expanded ? "Réduire" : "Agrandir"}
                title={expanded ? "Taille standard" : "Plein écran"}
              >
                {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
            )}
            <button type="button" className="icon-button" onClick={onClose} aria-label="Fermer">
              <X size={18} />
            </button>
          </div>
        </header>

        <div
          role="tablist"
          aria-label="Sections d'administration"
          style={{
            display: "flex",
            gap: 8,
            marginBottom: 16,
            borderBottom: "1px solid var(--border-subtle, #e2e8f0)",
            paddingBottom: 10,
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "usage"}
            onClick={() => setActiveTab("usage")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "usage" ? "var(--accent-border, #e5c3b2)" : "transparent",
              background: activeTab === "usage" ? "var(--accent-soft, #f6e7df)" : "transparent",
              color: activeTab === "usage" ? "var(--accent-ink, #96411e)" : "var(--ink-secondary, #44403c)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <BarChart3 size={15} />
            Consommation &amp; Coûts IA
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "models"}
            onClick={() => setActiveTab("models")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "models" ? "var(--accent-border, #e5c3b2)" : "transparent",
              background: activeTab === "models" ? "var(--accent-soft, #f6e7df)" : "transparent",
              color: activeTab === "models" ? "var(--accent-ink, #96411e)" : "var(--ink-secondary, #44403c)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <SlidersHorizontal size={15} />
            Modèles &amp; Tâches
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "users"}
            onClick={() => setActiveTab("users")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "users" ? "var(--accent-border, #e5c3b2)" : "transparent",
              background: activeTab === "users" ? "var(--accent-soft, #f6e7df)" : "transparent",
              color: activeTab === "users" ? "var(--accent-ink, #96411e)" : "var(--ink-secondary, #44403c)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <Users size={15} />
            Utilisateurs ({users.length})
          </button>
        </div>

        {activeTab === "usage" ? (
          <AdminUsageDashboard />
        ) : activeTab === "models" ? (
          <AdminModelsConfigTab />
        ) : (
          <>
            <button type="button" className="admin-invite" onClick={() => void createInvitation()} disabled={busy}>
              <Plus size={16} />
              Créer une invitation
            </button>
            {invitationUrl && (
              <div className="invitation-output">
                <label htmlFor="invitation-url">Lien à transmettre (usage unique)</label>
                <div>
                  <input id="invitation-url" readOnly value={invitationUrl} />
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => void copyInvitation()}
                    aria-label="Copier le lien d’invitation"
                    title="Copier le lien"
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                  </button>
                </div>
              </div>
            )}
            {error && (
              <p className="auth-message is-error" role="alert">
                {error}
              </p>
            )}
            <div className="admin-list-heading">
              <span>Comptes</span>
              <span>{users.length}</span>
            </div>
            <ul className="admin-users">
              {users.map(user => (
                <li key={user.id}>
                  <span className="admin-user-icon">{user.is_admin ? <Shield size={16} /> : <UserRound size={16} />}</span>
                  <span className="admin-user-name">
                    <strong>{user.username}</strong>
                    <small>
                      {user.is_admin ? "Administrateur" : "Utilisateur"}
                      {!user.active ? " · suspendu" : ""}
                    </small>
                  </span>
                  {user.id !== currentUser.id && (
                    <button
                      type="button"
                      className="admin-user-action"
                      disabled={busy}
                      onClick={() => void toggleUser(user)}
                    >
                      {user.active ? "Suspendre" : "Réactiver"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {busy && (
              <p className="admin-loading">
                <LoaderCircle className="spin" size={14} />
                Mise à jour…
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
