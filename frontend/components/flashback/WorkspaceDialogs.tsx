"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Inbox,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  UserCircle2,
  X,
  Zap,
} from "lucide-react";
import type {
  CourseMode,
  CourseRecord,
  SubjectColorToken,
  WorkspaceSnapshot,
} from "@/lib/flashback/localFirstStore";
import type { ThemeId } from "@/lib/flashback/themes";
import { AccessibleDialog } from "./AccessibleDialog";
import styles from "./StudioShell.module.css";
import { ThemePicker } from "./ThemePicker";

const PRESET_SUBJECTS: ReadonlyArray<{ name: string; color: SubjectColorToken }> = [
  { name: "Mathématiques", color: "cobalt" },
  { name: "Physique & Ingénierie", color: "amber" },
  { name: "Chimie", color: "emerald" },
  { name: "Informatique & Algorithmique", color: "iris" },
  { name: "Biologie & SVT", color: "emerald" },
  { name: "Histoire-Géographie", color: "amber" },
  { name: "Français & Littérature", color: "rose" },
  { name: "Philosophie", color: "iris" },
  { name: "Économie, Gestion & SES", color: "cobalt" },
  { name: "Droit & Sciences Politiques", color: "rose" },
  { name: "Langues Vivantes", color: "coral" },
];

export interface StudioTopbarProps {
  sync: WorkspaceSnapshot["syncStatus"];
  userNativeLang: string;
  trashedCount: number;
  inboxActiveCount?: number;
  inboxFailedCount?: number;
  themeId: ThemeId;
  sidebarToggle?: React.ReactNode;
  leftExtra?: React.ReactNode;
  centerSlot?: React.ReactNode;
  rightExtra?: React.ReactNode;
  onBrandClick?: () => void;
  onOpenInbox?: () => void;
  onOpenProfile: () => void;
  onOpenTrash: () => void;
  onSelectTheme: (next: ThemeId) => void;
  onOpenClairBridges?: () => void;
  onLogout?: () => void;
  onCloseStudio?: () => void;
  closeStudioLabel?: string;
}

export function StudioTopbar({
  sync,
  userNativeLang,
  trashedCount,
  inboxActiveCount = 0,
  inboxFailedCount = 0,
  themeId,
  sidebarToggle,
  leftExtra,
  centerSlot,
  rightExtra,
  onBrandClick,
  onOpenInbox,
  onOpenProfile,
  onOpenTrash,
  onSelectTheme,
  onOpenClairBridges,
  onLogout,
  onCloseStudio,
  closeStudioLabel,
}: StudioTopbarProps) {
  const syncLabel =
    sync.kind === "saved"
      ? "Sauvegardé (Local + BDD)"
      : sync.kind === "saving"
        ? `Synchronisation en cours (${sync.pendingCount})`
        : sync.kind === "offline_queued"
          ? `Protégé hors-ligne (${sync.pendingCount})`
          : `Gardé en local (${sync.pendingCount})`;

  const resolvedCloseLabel = closeStudioLabel ?? "Fermer le Studio Cours";

  return (
    <header className={styles.topbar}>
      <div className={styles.brandGroup}>
        {sidebarToggle}
        <button
          type="button"
          className={styles.brandMarkBtn}
          onClick={onBrandClick}
          title="Mes Cours — Retour au catalogue"
          aria-label="Mes Cours — Retour au catalogue"
        >
          <span className={styles.brandMark}>
            <Zap size={14} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
          </span>
          {!leftExtra && <h1 className={styles.brandTitle}>Mes Cours</h1>}
        </button>
        {leftExtra}
      </div>

      {centerSlot && <div className={styles.topbarCenter}>{centerSlot}</div>}

      <div className={styles.topbarActions} style={{ flexWrap: "nowrap" }}>
        {rightExtra}

        <span
          className={`${styles.syncBadge} ${
            sync.kind === "saved"
              ? styles.syncSaved
              : sync.kind === "sync_error"
                ? styles.syncError
                : styles.syncPending
          }`}
          aria-live="polite"
          title={syncLabel}
          aria-label={syncLabel}
        >
          <span className={styles.syncDot} aria-hidden="true" />
          {sync.kind === "saved" && <CheckCircle2 size={13} strokeWidth={2} aria-hidden="true" />}
          {sync.kind === "saving" && (
            <RefreshCw size={13} strokeWidth={2} className={styles.spinIcon} aria-hidden="true" />
          )}
          {sync.kind === "offline_queued" && <CloudOff size={13} strokeWidth={2} aria-hidden="true" />}
          {sync.kind === "sync_error" && <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />}
          {sync.kind !== "saved" && <span className="tabular-nums">{sync.pendingCount}</span>}
        </span>

        <ThemePicker themeId={themeId} onSelectTheme={onSelectTheme} compact />

        {onOpenClairBridges && (
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
            onClick={onOpenClairBridges}
            aria-label="Ponts monClair, Famille & Sauvegarde ZIP"
            title="Ponts monClair, Famille & Sauvegarde ZIP"
          >
            <Share2 size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>Ponts</span>
          </button>
        )}

        {onOpenInbox && (
          <button
            type="button"
            className={`${inboxActiveCount > 0 ? styles.btnPrimary : styles.btnGhost} ${styles.iconBtnCompact}`}
            onClick={onOpenInbox}
            aria-label={`Ouvrir l'Inbox des processus en cours (${inboxActiveCount} actif)`}
            title="Inbox des imports et processus en cours"
          >
            {inboxActiveCount > 0 ? (
              <Loader2 size={14} strokeWidth={2.1} className={styles.spinIcon} aria-hidden="true" />
            ) : (
              <Inbox size={14} strokeWidth={1.85} aria-hidden="true" />
            )}
            {(inboxActiveCount > 0 || inboxFailedCount > 0) && (
              <span className="tabular-nums" style={{ fontWeight: 700 }}>
                {inboxActiveCount > 0 ? inboxActiveCount : `!${inboxFailedCount}`}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
          onClick={onOpenProfile}
          aria-label={`Mon profil (${userNativeLang.toUpperCase()})`}
          title={`Profil (${userNativeLang.toUpperCase()}) · Passions & analogies IA`}
        >
          <UserCircle2 size={14} strokeWidth={1.85} aria-hidden="true" />
        </button>

        <button
          type="button"
          className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
          onClick={onOpenTrash}
          aria-label={`Ouvrir la corbeille de sécurité (${trashedCount} cours)`}
          title={`Corbeille restaurable 30 jours (${trashedCount})`}
        >
          <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
          {trashedCount > 0 && <span className="tabular-nums">{trashedCount}</span>}
        </button>

        {onLogout && (
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
            onClick={onLogout}
            aria-label="Se déconnecter"
            title="Déconnexion"
          >
            <LogOut size={14} strokeWidth={1.85} aria-hidden="true" />
          </button>
        )}

        {onCloseStudio && (
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
            onClick={onCloseStudio}
            title={resolvedCloseLabel}
            aria-label={resolvedCloseLabel}
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
}

/**
 * Composant neutralisé dans monClair : l'authentification est intégralement gérée
 * par la session globale monClair (aucun formulaire ni appel autonome vers /api/auth/*).
 */
export function AuthOnboardingStage({
  bannerError,
  onAuthenticated,
}: {
  themeId?: ThemeId;
  onSelectTheme?: (next: ThemeId) => void;
  bannerError?: string | null;
  onAuthenticated?: () => Promise<void> | void;
  onError?: (msg: string | null) => void;
}) {
  return (
    <div className={styles.authWrapper}>
      <section className={styles.authStage}>
        <div className={styles.brandGroup}>
          <span className={styles.brandMark}>
            <Zap size={18} strokeWidth={2.1} fill="currentColor" aria-hidden="true" />
          </span>
          <h1 className={styles.brandTitle}>Mes Cours</h1>
        </div>
        {bannerError && (
          <div className={styles.bannerError} role="alert">
            <span>{bannerError}</span>
          </div>
        )}
        <p style={{ margin: 0, fontSize: "0.9rem", color: "var(--ink-secondary)" }}>
          Veuillez vous connecter à votre compte monClair pour accéder à l&apos;atelier Mes Cours.
        </p>
        {onAuthenticated && (
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void onAuthenticated()}
          >
            Vérifier ma session monClair
          </button>
        )}
      </section>
    </div>
  );
}

export interface UserProfileDto {
  user_id: string;
  display_name: string;
  native_language: string;
  hobbies: string[];
  interests: string[];
  tastes: string;
}

const COLOR_OPTIONS: ReadonlyArray<{ token: SubjectColorToken; label: string }> = [
  { token: "cobalt", label: "Cobalt" },
  { token: "coral", label: "Corail" },
  { token: "emerald", label: "Émeraude" },
  { token: "amber", label: "Ambre" },
  { token: "iris", label: "Iris" },
  { token: "rose", label: "Rose" },
];

const TARGET_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: "en", label: "Anglais" },
  { code: "es", label: "Espagnol" },
  { code: "de", label: "Allemand" },
  { code: "it", label: "Italien" },
  { code: "ja", label: "Japonais" },
  { code: "zh", label: "Chinois mandarin" },
  { code: "ar", label: "Arabe" },
  { code: "pt", label: "Portugais" },
];

export function ProfileDialog({
  initialProfile,
  onSaved,
  onClose,
  onError,
}: {
  initialProfile: UserProfileDto;
  onSaved: (updated: UserProfileDto) => void;
  onClose: () => void;
  onError: (msg: string | null) => void;
}) {
  const [profName, setProfName] = useState(initialProfile.display_name);
  const [profLang, setProfLang] = useState(initialProfile.native_language || "fr");
  const [profHobbies, setProfHobbies] = useState(initialProfile.hobbies.join(", "));
  const [profInterests, setProfInterests] = useState(initialProfile.interests.join(", "));
  const [profTastes, setProfTastes] = useState(initialProfile.tastes);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) {
      return;
    }
    setSaving(true);
    onError(null);
    try {
      const splitCsv = (raw: string) =>
        raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      const resp = await fetch("/api/flashback/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: profName,
          native_language: profLang,
          hobbies: splitCsv(profHobbies),
          interests: splitCsv(profInterests),
          tastes: profTastes,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Impossible d'enregistrer le profil (HTTP ${resp.status}).`);
      }
      onSaved((await resp.json()) as UserProfileDto);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Erreur lors de la sauvegarde.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AccessibleDialog labelledBy="profile-dialog-title" onClose={onClose}>
      <form className={styles.dialogCard} onSubmit={handleSubmit}>
        <h2 id="profile-dialog-title" className={styles.sectionHeading}>
          Mon Profil & Analogies sur Mesure
        </h2>
        <p>
          Les 4 professeurs IA utiliseront tes passions et tes goûts pour illustrer les concepts
          complexes avec des analogies parlantes, sans jamais inventer un seul fait hors du cours.
        </p>
        <label className={styles.fieldLabel}>
          Prénom / Pseudo
          <input
            className={styles.textInput}
            value={profName}
            onChange={(e) => setProfName(e.target.value)}
          />
        </label>
        <label className={styles.fieldLabel}>
          Ma langue maternelle (pré-remplie lors des imports)
          <select
            className={styles.selectInput}
            value={profLang}
            onChange={(e) => setProfLang(e.target.value)}
          >
            <option value="fr">Français (fr)</option>
            <option value="en">Anglais (en)</option>
            <option value="es">Espagnol (es)</option>
            <option value="de">Allemand (de)</option>
          </select>
        </label>
        <label className={styles.fieldLabel}>
          Loisirs & sports (séparés par des virgules)
          <input
            className={styles.textInput}
            value={profHobbies}
            onChange={(e) => setProfHobbies(e.target.value)}
            placeholder="Ex. Formule 1, guitare électrique, échecs"
          />
        </label>
        <label className={styles.fieldLabel}>
          Centres d&apos;intérêt
          <input
            className={styles.textInput}
            value={profInterests}
            onChange={(e) => setProfInterests(e.target.value)}
            placeholder="Ex. astrophysique, cuisine japonaise"
          />
        </label>
        <label className={styles.fieldLabel}>
          Goûts culturels & univers préférés
          <textarea
            className={styles.textInput}
            rows={3}
            maxLength={500}
            value={profTastes}
            onChange={(e) => setProfTastes(e.target.value)}
            placeholder="Ex. Films de science-fiction, mangas, rock..."
          />
        </label>
        <div className={styles.topbarActions}>
          <button type="submit" className={styles.btnPrimary} disabled={saving}>
            {saving ? "Enregistrement..." : "Enregistrer mon profil"}
          </button>
          <button type="button" className={styles.btnSecondary} onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
}

export interface CreateEntityPayload {
  title: string;
  color: SubjectColorToken;
  courseMode: CourseMode;
  nativeLanguage: string;
  targetLanguage: string;
}

export function CreateEntityDialog({
  kind,
  defaultCourseMode,
  defaultNativeLang,
  defaultTargetLang,
  onSubmitEntity,
  onClose,
}: {
  kind: "subject" | "theme" | "course";
  defaultCourseMode: CourseMode;
  defaultNativeLang: string;
  defaultTargetLang: string;
  onSubmitEntity: (payload: CreateEntityPayload) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [color, setColor] = useState<SubjectColorToken>("cobalt");
  const [courseMode, setCourseMode] = useState<CourseMode>(defaultCourseMode);
  const [targetLang, setTargetLang] = useState(defaultTargetLang);

  return (
    <AccessibleDialog labelledBy="create-entity-dialog-title" onClose={onClose}>
      <form
        className={styles.dialogCard}
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmitEntity({
            title,
            color,
            courseMode,
            nativeLanguage: defaultNativeLang,
            targetLanguage: targetLang,
          });
        }}
      >
        <h2 id="create-entity-dialog-title" className={styles.sectionHeading}>
          {kind === "subject"
            ? "Nouvelle matière"
            : kind === "theme"
              ? "Nouveau thème"
              : "Nouveau cours"}
        </h2>
        <label className={styles.fieldLabel}>
          Titre
          <input
            required
            autoFocus
            className={styles.textInput}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === "subject"
                ? "Ex. Mathématiques, Espagnol..."
                : "Ex. Analyse réelle, Subjonctif B2..."
            }
          />
        </label>

        {kind === "subject" && (
          <div className={styles.fieldLabel}>
            <span>Matières préprogrammées (1 clic)</span>
            <div className={styles.colorSwatches}>
              {PRESET_SUBJECTS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  className={styles.colorChoice}
                  style={{
                    borderWidth: title === preset.name ? "2px" : "1px",
                    borderColor:
                      title === preset.name ? "var(--accent-primary)" : "var(--border-subtle)",
                  }}
                  onClick={() => {
                    setTitle(preset.name);
                    setColor(preset.color);
                  }}
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {kind === "subject" && (
          <div className={styles.fieldLabel}>
            <span>Couleur identitaire</span>
            <div className={styles.colorSwatches}>
              {COLOR_OPTIONS.map((c) => (
                <button
                  key={c.token}
                  type="button"
                  className={styles.colorChoice}
                  style={{
                    borderWidth: color === c.token ? "2px" : "1px",
                    borderColor:
                      color === c.token ? "var(--accent-primary)" : "var(--border-strong)",
                  }}
                  onClick={() => setColor(c.token)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {(kind === "theme" || kind === "course") && (
          <>
            <label className={styles.fieldLabel}>
              Type d&apos;enseignement
              <select
                className={styles.selectInput}
                value={courseMode}
                onChange={(e) => setCourseMode(e.target.value as CourseMode)}
              >
                <option value="standard">Cours normal (disciplinaire)</option>
                <option value="language">
                  Cours de langue (mix langue élève + langue apprise)
                </option>
              </select>
            </label>
            {courseMode === "language" && (
              <label className={styles.fieldLabel}>
                Langue apprise (combinée avec {defaultNativeLang})
                <select
                  className={styles.selectInput}
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                >
                  {TARGET_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.code})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        <div className={styles.topbarActions}>
          <button type="submit" className={styles.btnPrimary}>
            Créer maintenant
          </button>
          <button type="button" className={styles.btnSecondary} onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
}

export function TrashRecoveryDialog({
  trashedCourses,
  onRestore,
  onClose,
}: {
  trashedCourses: CourseRecord[];
  onRestore: (courseId: string) => void;
  onClose: () => void;
}) {
  return (
    <AccessibleDialog labelledBy="trash-recovery-dialog-title" onClose={onClose}>
      <div className={styles.dialogCard}>
        <h2 id="trash-recovery-dialog-title" className={styles.sectionHeading}>
          Corbeille de sécurité (30 jours)
        </h2>
        {trashedCourses.length === 0 ? (
          <p>Aucun cours dans la corbeille.</p>
        ) : (
          <ul className={styles.subjectList}>
            {trashedCourses.map((c) => (
              <li key={c.id} className={styles.subjectPill}>
                <span className={styles.truncateLabel}>{c.title}</span>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => onRestore(c.id)}
                >
                  <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                  Restaurer
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className={styles.btnSecondary} onClick={onClose}>
          Fermer
        </button>
      </div>
    </AccessibleDialog>
  );
}

export interface PendingDeleteTarget {
  kind: "course" | "subject";
  id: string;
  label: string;
  themesCount?: number;
  coursesCount?: number;
}

export function ConfirmDeleteDialog({
  target,
  onConfirm,
  onCancel,
}: {
  target: PendingDeleteTarget;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const isSubject = target.kind === "subject";
  return (
    <AccessibleDialog labelledBy="confirm-delete-title" role="alertdialog" onClose={onCancel}>
      <div className={styles.dialogCard}>
        <h2 id="confirm-delete-title" className={styles.sectionHeading}>
          {isSubject
            ? `Supprimer toute la matière « ${target.label} » ?`
            : `Supprimer le cours « ${target.label} » ?`}
        </h2>
        <p style={{ margin: 0 }}>
          <strong>Es-tu sûr de vouloir continuer ?</strong>{" "}
          {isSubject
            ? `Cette action va supprimer la matière « ${target.label} » ainsi que ses ${
                target.themesCount ?? 0
              } thème(s) et ${target.coursesCount ?? 0} cours associé(s).`
            : `Le cours « ${target.label} » sera retiré de ton espace de travail.`}
        </p>
        <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--ink-secondary)" }}>
          Par sécurité (« Zéro Perte »), les cours supprimés restent récupérables pendant 30 jours
          dans la corbeille.
        </p>
        <div className={styles.topbarActions}>
          <button
            type="button"
            className={styles.btnSecondary}
            autoFocus
            onClick={onCancel}
          >
            Annuler
          </button>
          <button
            type="button"
            className={styles.btnDanger}
            onClick={onConfirm}
          >
            <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
            {isSubject ? "Oui, supprimer la matière" : "Oui, supprimer le cours"}
          </button>
        </div>
      </div>
    </AccessibleDialog>
  );
}
