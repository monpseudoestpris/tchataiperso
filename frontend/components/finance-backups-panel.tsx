"use client";

import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  History,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createFinanceBackupSnapshot,
  createWarehouseOnlineSnapshot,
  downloadFinanceBackupZip,
  fetchFinanceBackupStatus,
  previewFinanceBackupRestore,
  restoreFinanceBackupArchive,
  restoreFinanceHistorySnapshot,
  type FinanceBackupPreviewResponse,
  type FinanceBackupStatusResponse,
} from "@/lib/finance-backups-api";
import {
  collectFinanceBrowserPreferences,
  restoreFinanceBrowserPreferences,
  summarizeFinanceBrowserPreferences,
} from "@/lib/finance-browser-prefs-io";

import styles from "./finance-backups-panel.module.css";

const SECTION_LABELS: Record<string, string> = {
  portfolios: "Portefeuilles",
  holdings: "Positions détenues",
  watchlists: "Listes de suivi",
  watchlist_items: "Actions suivies",
  saved_screeners: "Filtres Screener persos",
  custom_indicators: "Indicateurs graphiques custom",
  backtest_strategies: "Stratégies Backtest",
  backtest_runs: "Historique runs Backtest",
  ai_analyses: "Analyses IA (Dossiers/Experts)",
  moats: "Analyses MOAT",
  stock_news: "Veilles Actualités",
  quarterly_reports: "Rapports trimestriels",
  slide_decks: "Fiches Slides",
  game_rounds: "Parties Replay",
  debug_checks: "Vérifications Uncle Stock",
};

const REASON_LABELS: Record<string, string> = {
  auto: "Auto (mutation)",
  manual: "Manuel",
  daily_04h: "Quotidien 04h",
  pre_sync: "Pré-synchro",
  pre_restore: "Sécurité pré-restauration",
  post_restore: "Post-restauration",
  shutdown: "Arrêt propre",
  saved_screener: "Filtre Screener",
  sync_preferences: "Réglages Synchro",
  chat_watchlist: "Tchat Watchlist",
  ops_script: "Script Ops",
};

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "0 o";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

function formatIsoDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type FinanceBackupsPanelProps = {
  onRestored?: () => void;
};

export function FinanceBackupsPanel({ onRestored }: FinanceBackupsPanelProps) {
  const [status, setStatus] = useState<FinanceBackupStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingIntegrity, setCheckingIntegrity] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [includeFiles, setIncludeFiles] = useState(true);
  const [includeBrowserPrefs, setIncludeBrowserPrefs] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<FinanceBackupPreviewResponse | null>(null);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");
  const [confirmHistoryId, setConfirmHistoryId] = useState<string | null>(null);

  const browserSummary = useMemo(() => summarizeFinanceBrowserPreferences(), []);

  const loadStatus = useCallback(async (checkIntegrity = false) => {
    if (checkIntegrity) setCheckingIntegrity(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await fetchFinanceBackupStatus(checkIntegrity);
      setStatus(data);
      if (checkIntegrity) {
        setNotice(
          data.warehouse_health.ok
            ? "Intégrité SQLite (PRAGMA quick_check) vérifiée : base saine."
            : "Alerte : PRAGMA quick_check a signalé une anomalie sur finance_warehouse.db.",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de chargement des sauvegardes.");
    } finally {
      setLoading(false);
      setCheckingIntegrity(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchFinanceBackupStatus(false)
      .then((data) => {
        if (!cancelled) {
          setStatus(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Erreur de chargement des sauvegardes.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleManualSnapshot = async () => {
    setBusyAction("snapshot");
    setError(null);
    setNotice(null);
    try {
      await createFinanceBackupSnapshot("manual");
      setNotice("Point de sauvegarde serveur créé et vérifié (SHA-256).");
      await loadStatus(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de création du point de sauvegarde.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportZip = async () => {
    setBusyAction("export");
    setError(null);
    setNotice(null);
    try {
      const browserPreferences = includeBrowserPrefs ? collectFinanceBrowserPreferences() : undefined;
      const { blob, filename } = await downloadFinanceBackupZip({
        includeFiles,
        browserPreferences,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Archive complète téléchargée (${filename}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'export complet.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleFileChosen = async (file: File | null) => {
    setPendingFile(null);
    setPreview(null);
    setError(null);
    setNotice(null);
    if (!file) return;
    setBusyAction("preview");
    try {
      const res = await previewFinanceBackupRestore(file);
      setPendingFile(file);
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fichier de sauvegarde non reconnu.");
    } finally {
      setBusyAction(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingFile) return;
    setBusyAction("restore");
    setError(null);
    setNotice(null);
    try {
      const res = await restoreFinanceBackupArchive(pendingFile, restoreMode);
      const prefsCount = res.browser_preferences
        ? restoreFinanceBrowserPreferences(res.browser_preferences)
        : 0;
      setPendingFile(null);
      setPreview(null);
      setNotice(
        `Restauration (${restoreMode === "replace" ? "Remplacement" : "Fusion"}) terminée avec succès` +
          (prefsCount > 0 ? ` · ${prefsCount} réglage(s) navigateur restauré(s).` : "."),
      );
      await loadStatus(false);
      onRestored?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la restauration.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreHistory = async (snapshotId: string) => {
    setBusyAction(`history:${snapshotId}`);
    setError(null);
    setNotice(null);
    try {
      await restoreFinanceHistorySnapshot(snapshotId, "merge", false);
      setConfirmHistoryId(null);
      setNotice(`Point d'historique ${snapshotId} restauré (un snapshot pre_restore a été conservé).`);
      await loadStatus(false);
      onRestored?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de restauration depuis l'historique.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleWarehouseSnapshot = async () => {
    setBusyAction("warehouse");
    setError(null);
    setNotice(null);
    try {
      const res = await createWarehouseOnlineSnapshot();
      setNotice(
        `Instantané SQLite à chaud créé : ${res.filename} (${formatBytes(res.size_bytes)}, intégrité ${
          res.integrity_ok ? "OK" : "Alerte"
        }).`,
      );
      await loadStatus(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de créer le snapshot SQLite.");
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !status) {
    return (
      <div className={styles.loadingState}>
        <LoaderCircle size={18} className="spin" />
        <span>Chargement de l&apos;état de sécurité et des sauvegardes…</span>
      </div>
    );
  }

  const latestOk = Boolean(status?.latest?.exists && status.latest.integrity_ok !== false);

  return (
    <div className={styles.root}>
      {error && (
        <div className={styles.errorBanner} role="alert">
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className={styles.noticeBanner} role="status">
          <CheckCircle2 size={15} />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. État de santé & Actions rapides */}
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div className={styles.titleBlock}>
            <ShieldCheck size={18} />
            <div>
              <h3>Santé &amp; Protection des Données Finance</h3>
              <p className={styles.sub}>
                Sauvegarde automatique vérifiée par empreinte SHA-256 à chaque modification, chaque nuit à 04h
                (même hors-ligne) et avant chaque arrêt propre.
              </p>
            </div>
          </div>
          <span className={latestOk ? styles.statusOk : styles.statusWarn}>
            {latestOk ? "Protégé · SHA-256 OK" : "Aucun snapshot récent"}
          </span>
        </div>

        <div className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Dernier snapshot auto</span>
            <strong className={styles.metaVal}>{formatIsoDate(status?.latest?.exported_at)}</strong>
            <span className={styles.metaHint}>
              {status?.latest?.reason
                ? REASON_LABELS[status.latest.reason] || status.latest.reason
                : "En attente de première sauvegarde"}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Entrepôt SQLite</span>
            <strong className={styles.metaVal}>{formatBytes(status?.warehouse_health?.size_bytes)}</strong>
            <span className={styles.metaHint}>
              {status?.warehouse_health?.ok === true
                ? "PRAGMA quick_check : Sain ✓"
                : status?.warehouse_health?.ok === false
                  ? "Anomalie détectée !"
                  : "Non vérifié sur cette session"}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Historique serveur</span>
            <strong className={styles.metaVal}>{status?.history?.length ?? 0} / 30 versions</strong>
            <span className={styles.metaHint}>Rotation automatique sur disque hôte</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Réglages navigateur</span>
            <strong className={styles.metaVal}>
              {browserSummary.drawingsSymbols} tracé(s) · {browserSummary.whiteboardCount} Tableau libre
            </strong>
            <span className={styles.metaHint}>Inclus dans l&apos;export `.zip` complet</span>
          </div>
        </div>

        <div className={styles.actionsRow}>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={busyAction !== null}
            onClick={() => void handleManualSnapshot()}
          >
            {busyAction === "snapshot" ? <LoaderCircle size={13} className="spin" /> : <Archive size={13} />}
            <span>Créer un point de sauvegarde maintenant</span>
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={checkingIntegrity || busyAction !== null}
            onClick={() => void loadStatus(true)}
          >
            {checkingIntegrity ? <LoaderCircle size={13} className="spin" /> : <Database size={13} />}
            <span>Vérifier l&apos;intégrité SQLite</span>
          </button>
          <button
            type="button"
            className={styles.ghostBtn}
            disabled={busyAction !== null}
            onClick={() => void handleWarehouseSnapshot()}
            title="Crée une copie cohérente à chaud (.backup()) de finance_warehouse.db (réservé aux administrateurs)"
          >
            {busyAction === "warehouse" ? <LoaderCircle size={13} className="spin" /> : <HardDrive size={13} />}
            <span>Snapshot SQLite complet (Admin)</span>
          </button>
        </div>
      </section>

      {/* 2. Export complet .zip & Restauration avec aperçu diff */}
      <div className={styles.twoCols}>
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.titleBlock}>
              <Download size={17} />
              <div>
                <h3>Exporter tout mon espace Finance (.zip)</h3>
                <p className={styles.sub}>
                  Archive portable vérifiée par SHA-256 : portefeuilles, watchlists, filtres Screener, stratégies
                  Backtest, indicateurs custom, analyses IA, rapports, slides et tracés graphiques.
                </p>
              </div>
            </div>
          </div>

          <div className={styles.countsPills}>
            {Object.entries(status?.counts || {})
              .filter(([, cnt]) => cnt > 0)
              .map(([key, cnt]) => (
                <span key={key} className={styles.countPill}>
                  {SECTION_LABELS[key] || key} : <strong>{cnt}</strong>
                </span>
              ))}
          </div>

          <div className={styles.checkList}>
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={includeFiles}
                onChange={(e) => setIncludeFiles(e.target.checked)}
              />
              <span>Inclure les fichiers PDF des rapports et images des Fiches Slides</span>
            </label>
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={includeBrowserPrefs}
                onChange={(e) => setIncludeBrowserPrefs(e.target.checked)}
              />
              <span>Inclure mes tracés graphiques, onglets, Tableau libre et colonnes personnalisées</span>
            </label>
          </div>

          <button
            type="button"
            className={styles.primaryBtn}
            disabled={busyAction !== null}
            onClick={() => void handleExportZip()}
          >
            {busyAction === "export" ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
            <span>Télécharger la sauvegarde complète (.zip)</span>
          </button>
        </section>

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.titleBlock}>
              <Upload size={17} />
              <div>
                <h3>Restaurer depuis une archive (.zip ou .json)</h3>
                <p className={styles.sub}>
                  Analyse sans écriture (dry-run) avant toute modification, puis création automatique d&apos;un
                  snapshot de sécurité <code>pre_restore</code>.
                </p>
              </div>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.json,application/zip,application/json"
            style={{ display: "none" }}
            onChange={(e) => void handleFileChosen(e.target.files?.[0] || null)}
          />

          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={busyAction !== null}
            onClick={() => fileInputRef.current?.click()}
          >
            {busyAction === "preview" ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />}
            <span>Choisir un fichier (.zip ou .json) à analyser…</span>
          </button>

          {preview && pendingFile && (
            <div className={styles.previewBox}>
              <div className={styles.previewHead}>
                <strong>{pendingFile.name}</strong>
                <span className={styles.statusOk}>SHA-256 vérifié ✓</span>
              </div>
              <div className={styles.previewMeta}>
                Exporté le {formatIsoDate(preview.exported_at)} · Format {preview.format}
                {preview.files_count > 0 ? ` · ${preview.files_count} fichier(s)` : ""}
                {preview.has_browser_preferences ? " · Préférences navigateur incluses" : ""}
              </div>

              <div className={styles.diffTable}>
                <div className={styles.diffHead}>
                  <span>Données</span>
                  <span>Actuel</span>
                  <span>Dans l&apos;archive</span>
                </div>
                {Object.entries(preview.sections)
                  .filter(([, v]) => v.incoming > 0 || v.current > 0)
                  .map(([k, v]) => (
                    <div key={k} className={styles.diffRow}>
                      <span>{SECTION_LABELS[k] || k}</span>
                      <span className={styles.num}>{v.current}</span>
                      <strong className={styles.num}>{v.incoming}</strong>
                    </div>
                  ))}
              </div>

              <div className={styles.modeRow}>
                <label className={styles.radioLabel}>
                  <input
                    type="radio"
                    name="fin-restore-mode"
                    checked={restoreMode === "merge"}
                    onChange={() => setRestoreMode("merge")}
                  />
                  <span>Fusionner (ajouter sans supprimer l&apos;existant)</span>
                </label>
                <label className={styles.radioLabel}>
                  <input
                    type="radio"
                    name="fin-restore-mode"
                    checked={restoreMode === "replace"}
                    onChange={() => setRestoreMode("replace")}
                  />
                  <span>Remplacer mon espace Finance (snapshot pre_restore créé avant)</span>
                </label>
              </div>

              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={busyAction !== null}
                  onClick={() => void handleConfirmRestore()}
                >
                  {busyAction === "restore" ? (
                    <LoaderCircle size={13} className="spin" />
                  ) : (
                    <RotateCcw size={13} />
                  )}
                  <span>Confirmer la restauration</span>
                </button>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => {
                    setPendingFile(null);
                    setPreview(null);
                  }}
                >
                  Annuler
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 3. Historique des sauvegardes automatiques serveur */}
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div className={styles.titleBlock}>
            <History size={17} />
            <div>
              <h3>Historique des sauvegardes automatiques serveur (30 versions)</h3>
              <p className={styles.sub}>
                Chaque point restaure uniquement les données de votre compte (isolation stricte) et crée
                préalablement un point de retour <code>pre_restore</code>.
              </p>
            </div>
          </div>
        </div>

        {!status?.history?.length ? (
          <p className={styles.emptyText}>
            Aucun point d&apos;historique enregistré pour le moment. Cliquez sur « Créer un point de sauvegarde
            maintenant » pour initialiser l&apos;historique.
          </p>
        ) : (
          <div className={styles.historyList}>
            {status.history.slice(0, 15).map((item) => (
              <div key={item.id} className={styles.historyRow}>
                <div className={styles.historyMain}>
                  <strong>{formatIsoDate(item.exported_at)}</strong>
                  <span className={styles.reasonBadge}>
                    {REASON_LABELS[item.reason || "auto"] || item.reason || "Auto"}
                  </span>
                  <span className={styles.historyMeta}>
                    {item.user_counts.portfolios} poche(s) · {item.user_counts.holdings} position(s) ·{" "}
                    {item.user_counts.watchlists} liste(s) · {formatBytes(item.size_bytes)}
                  </span>
                </div>
                <div className={styles.historyActions}>
                  {confirmHistoryId === item.id ? (
                    <>
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={busyAction !== null}
                        onClick={() => void handleRestoreHistory(item.id)}
                      >
                        {busyAction === `history:${item.id}` ? (
                          <LoaderCircle size={12} className="spin" />
                        ) : (
                          <RotateCcw size={12} />
                        )}
                        <span>Confirmer fusion</span>
                      </button>
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        onClick={() => setConfirmHistoryId(null)}
                      >
                        Annuler
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={busyAction !== null || item.integrity_ok === false}
                      onClick={() => setConfirmHistoryId(item.id)}
                    >
                      <RotateCcw size={12} />
                      <span>Restaurer</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
