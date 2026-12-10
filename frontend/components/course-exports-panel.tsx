"use client";

import { useEffect, useState } from "react";
import { Download, FileCode2, LoaderCircle } from "lucide-react";
import { CourseSlidesPanel } from "@/components/course-slides-panel";
import {
  fetchCourseSuperHtml,
  type CourseArtifactItem,
  type CourseDetail,
} from "@/lib/courses-api";
import { injectSandboxStorageShim } from "@/lib/code-canvas";
import styles from "./course-studio-modal.module.css";

interface CourseExportsPanelProps {
  course: CourseDetail;
  artifacts: CourseArtifactItem[];
  onUpdated: () => Promise<void>;
  onOpenPresentation?: (presentationId: string) => void;
  onPendingChange?: (count: number) => void;
}

export function CourseExportsPanel({
  course,
  artifacts,
  onUpdated,
  onOpenPresentation,
  onPendingChange,
}: CourseExportsPanelProps) {
  const [slidesPending, setSlidesPending] = useState(0);

  const [htmlOpts, setHtmlOpts] = useState<Record<string, boolean>>({
    include_course: true,
    include_documents: true,
    include_comments: true,
    include_mindmap: true,
    include_flashcards: true,
    include_quiz: true,
    include_qa: true,
    include_erroneous_text: true,
  });
  const [htmlPreview, setHtmlPreview] = useState<string | null>(null);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pendingCount = slidesPending + (exportingHtml ? 1 : 0);
  useEffect(() => {
    onPendingChange?.(pendingCount);
  }, [pendingCount, onPendingChange]);

  const slideArtifacts = artifacts.filter((a) => a.kind === "presentation_link");

  async function handleExportHtml(download: boolean) {
    setExportingHtml(true);
    setError(null);
    try {
      const html = await fetchCourseSuperHtml(course.id, htmlOpts);
      setHtmlPreview(html);
      if (download) {
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${course.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50) || "cours"}-super.html`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur export Super HTML.");
    } finally {
      setExportingHtml(false);
    }
  }

  const optLabels: Array<[string, string]> = [
    ["include_course", "Cours complet & sections"],
    ["include_documents", "Documents intégrés lisibles (images + OCR)"],
    ["include_comments", "Annotations & commentaires"],
    ["include_mindmap", "Mind Map interactive"],
    ["include_flashcards", "Flashcards jouables hors-ligne"],
    ["include_quiz", "Quiz QCM interactif"],
    ["include_qa", "Questions / Réponses"],
    ["include_erroneous_text", "Texte erroné & correction"],
  ];

  return (
    <div>
      {error && (
        <div className={styles.errorBanner}>
          <span>{error}</span>
          <button type="button" className={styles.btn} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      {/* Studio Slides complet intégré dans Mode Réviser */}
      <CourseSlidesPanel
        course={course}
        slideArtifacts={slideArtifacts}
        onUpdated={onUpdated}
        onOpenPresentation={onOpenPresentation}
        onPendingChange={setSlidesPending}
      />

      {/* Super HTML autonome */}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <FileCode2 size={16} style={{ display: "inline", marginRight: 6 }} />
            Export « Super HTML » autonome hors-ligne
          </h3>
          <span className={styles.badge}>1 fichier .html complet</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 8, marginBottom: 12 }}>
          {optLabels.map(([key, label]) => (
            <label key={key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={Boolean(htmlOpts[key])}
                onChange={(e) => setHtmlOpts((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              {label}
            </label>
          ))}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={styles.btn}
            disabled={exportingHtml}
            onClick={() => void handleExportHtml(false)}
          >
            {exportingHtml ? <LoaderCircle size={15} className="animate-spin" /> : <FileCode2 size={15} />}
            Prévisualiser
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={exportingHtml}
            onClick={() => void handleExportHtml(true)}
          >
            <Download size={15} /> Télécharger Super HTML
          </button>
        </div>

        {htmlPreview && (
          <iframe
            title="Aperçu Super HTML"
            sandbox="allow-scripts"
            srcDoc={injectSandboxStorageShim(htmlPreview)}
            className={styles.docPreviewFrame}
            style={{ marginTop: 14, height: 520 }}
          />
        )}
      </div>
    </div>
  );
}
