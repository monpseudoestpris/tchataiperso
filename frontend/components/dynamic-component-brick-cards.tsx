"use client";

import { ArrowDown, ArrowUp, Check, Trash2 } from "lucide-react";
import { sanitizeComponentOptionLabel } from "@/lib/dynamic-components";
import {
  CAPABILITY_BRICK_SPECS,
  INPUT_BRICK_SPECS,
  TRAVEL_STYLE_OPTIONS,
  UI_BRICK_SPECS,
  type ComponentCapabilityBrick,
  type ComponentCapabilityId,
  type ComponentChatConfig,
  type ComponentInputBrick,
  type ComponentInputType,
  type ComponentUiBrick,
  type ComponentUiBrickKind,
  type DynamicComponentSummary,
} from "@/lib/api";
import styles from "./dynamic-components-modal.module.css";

const INPUT_PROMPT_HINTS: Record<ComponentInputType, string> = {
  text: "Ex : Traiter cette entrée comme la destination principale ; vérifier la saisonnalité et l'orthographe…",
  textarea: "Ex : Extraire toutes les contraintes implicites (budget, rythme, préférences alimentaires)…",
  number: "Ex : Plafond budgétaire strict en euros à ne jamais dépasser dans les propositions…",
  slider: "Ex : Niveau d'intensité physique sur 10 : adapter le dénivelé et la durée des étapes…",
  select: "Ex : Adapter le ton, le niveau de détail et le format des recommandations à ce profil…",
  multiselect: "Ex : Croiser systématiquement chacun des critères cochés dans l'analyse…",
  weighted_mix:
    "Ex : Respecter strictement la proportion en % de chaque style (ex: 80% plages calmes, 20% randonnées courtes)…",
  boolean: "Ex : Si activé, n'inclure que des options accessibles sans voiture / transports doux…",
  file_text: "Ex : S'appuyer en priorité sur les chiffres et clauses exactes du document importé…",
  youtube_url: "Ex : Synthétiser les arguments clés, horodatages et exemples concrets de la vidéo…",
  ticker: "Ex : Analyser la valorisation, le dividende et les catalyseurs récents de cet actif…",
  chat_context: "Ex : Reprendre les décisions déjà prises dans la conversation en cours…",
};

const CAPABILITY_PROMPT_HINTS: Record<ComponentCapabilityId, string> = {
  web_search:
    "Ex : Chercher en priorité les tarifs officiels à jour, horaires de ferry, météo saisonnière et avis locaux…",
  finance_eod:
    "Ex : Comparer le PER, le rendement du dividende et la volatilité sur 6 mois avec le secteur…",
  visual_docs:
    "Ex : Citer les pages pertinentes de mes documents illustrés et croiser les tableaux chiffrés…",
  saved_videos:
    "Ex : Extraire les conseils pratiques et références mentionnés dans mes vidéos sauvegardées…",
  memories:
    "Ex : Tenir compte de mes préférences personnelles, contraintes et projets mémorisés…",
  topics:
    "Ex : Aligner l'analyse sur l'objectif et le contexte de mon espace thématique actif…",
  skills:
    "Ex : Appliquer la grille méthodologique et le niveau d'exigence de mes compétences actives…",
  image_gen:
    "Ex : Illustration éditoriale lumineuse style carnet d'architecte / aquarelle, sans texte incrusté…",
  svg_gen:
    "Ex : Schéma vectoriel épuré avec flèches directionnelles et légende synthétique…",
  audio_gen:
    "Ex : Ambiance sonore apaisante méditerranéenne (vagues douces et guitare acoustique)…",
};

const UI_BRICK_PROMPT_HINTS: Record<ComponentUiBrickKind, string> = {
  map: "Ex : Placer les étapes exactes du circuit dans l'ordre chronologique avec temps de route et incontournable dans chaque point…",
  mind_map:
    "Ex : Structurer autour de 4 branches : Itinéraire, Budget, Logistique, Bonnes adresses secrètes…",
  timeline:
    "Ex : Détailler le programme jour par jour (Matin / Après-midi / Soir) avec durées et conseils horaires…",
  checklist:
    "Ex : Lister précisément les réservations à anticiper, documents et équipements indispensables avec priorités…",
  kanban:
    "Ex : Répartir en 3 colonnes : Avant le départ | Sur place J1-J3 | Sur place J4+…",
  comparison:
    "Ex : Comparer 3 options concrètes (Économique, Équilibrée, Premium) avec score /100, avantages et limites…",
  kpi_cards:
    "Ex : Afficher 4 indicateurs clés : Budget total estimé, Durée idéale, Distance km, Indice météo…",
  bento_cards:
    "Ex : Créer une carte par coup de cœur avec badge thématique, explication concrète et 3 points clés…",
  table:
    "Ex : Colonnes exactes : Étape | Activité | Durée | Coût estimé (€) | Conseil réservation…",
  chart:
    "Ex : Répartition chiffrée par catégorie avec unité explicite…",
  histogram:
    "Ex : Histogramme de distribution (ex: répartition des heures / coûts / fréquences par chapitre ou période)…",
  line_chart:
    "Ex : Courbes d'évolution comparant 2 à 3 scénarios dans le temps avec valeurs chiffrées…",
  radar_chart:
    "Ex : Évaluer 5 à 6 axes sur 100 (ex: Protéines, Fibres, Rapidité, Budget, Satiété) en comparant Actuel vs Cible…",
  progress_bars:
    "Ex : Suivre les objectifs chiffrés avec valeur atteinte, cible et statut (ex: Protéines 135/150 g, Budget 420/600 €)…",
  schedule_grid:
    "Ex : Organiser un planning sur 3 à 7 jours avec créneaux (Petit-déjeuner, Déjeuner, Dîner ou Matin/Après-midi/Soir)…",
  decision_matrix:
    "Ex : Structurer en 4 quadrants (Forces, Opportunités, Vigilances, Risques ou Urgent/Important) avec actions concrètes…",
  accordion:
    "Ex : Présenter chaque recette, procédure ou question fréquente dans une section dépliable avec durée et étapes clés…",
  gauge:
    "Ex : Score de faisabilité globale sur 100 avec justification franche des points de vigilance…",
  quiz:
    "Ex : 6 questions QCM de niveau concours avec pièges réalistes et justification détaillée…",
  flashcards:
    "Ex : 8 cartes recto/verso couvrant définitions, formules clés et repères indispensables…",
  cloze:
    "Ex : 5 phrases à trous portant sur les théorèmes, dates ou mots-clés exacts du cours…",
  study_sheet:
    "Ex : Définitions canoniques, toutes les formules LaTeX avec unités SI, moyens mnémotechniques et erreurs classiques…",
  exam_drill:
    "Ex : 3 questions ouvertes type partiel/concours avec barème sur 20 et corrigé rédigé étape par étape…",
  blank_sheet:
    "Ex : Vérifier que l'étudiant maîtrise les définitions exactes, les démonstrations et les exceptions ; poser des questions socratiques sur les oublis…",
  markdown:
    "Ex : Rédiger une note de synthèse structurée avec recommandations actionnables, astuces locales et pièges à éviter…",
  media_gallery:
    "Ex : Présenter les visuels et ambiances générés avec une légende descriptive précise…",
  chat:
    "Ex : Répondre de façon concise et proposer systématiquement des ajustements concrets selon la météo ou le budget…",
  sub_component:
    "Ex : Intégrer et synthétiser les résultats produits par cette sous-carte spécialisée…",
};

export function InputBrickCard({
  brick,
  index,
  onUpdate,
  onRemove,
}: {
  brick: ComponentInputBrick;
  index: number;
  onUpdate: (index: number, patch: Partial<ComponentInputBrick>) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <div className={styles.brickItemCard}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <strong style={{ fontSize: 12.5 }}>{brick.label}</strong>
          <span className={styles.pill}>{brick.key}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11.5,
              color: "var(--ink-muted)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={brick.required}
              onChange={(ev) => onUpdate(index, { required: ev.target.checked })}
            />
            <span>Requis</span>
          </label>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            style={{ minHeight: 26, padding: "2px 7px" }}
            aria-label={`Supprimer l'entrée ${brick.label}`}
            onClick={() => onRemove(index)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <input
          type="text"
          className={styles.input}
          value={brick.label}
          placeholder="Libellé du champ"
          onChange={(ev) => onUpdate(index, { label: ev.target.value })}
        />
        <select
          className={styles.select}
          value={brick.type}
          onChange={(ev) => {
            const nextType = ev.target.value as ComponentInputType;
            const nextOpts =
              nextType === "weighted_mix" && brick.options.length < 2
                ? [...TRAVEL_STYLE_OPTIONS]
                : brick.options;
            onUpdate(index, { type: nextType, options: nextOpts });
          }}
        >
          {INPUT_BRICK_SPECS.map((sp) => (
            <option key={sp.type} value={sp.type}>
              {sp.label}
            </option>
          ))}
        </select>
      </div>

      <input
        type="text"
        className={styles.input}
        value={brick.placeholder}
        placeholder="Exemple / placeholder affiché dans le champ"
        onChange={(ev) => onUpdate(index, { placeholder: ev.target.value })}
      />

      {(brick.type === "select" ||
        brick.type === "multiselect" ||
        brick.type === "weighted_mix") && (
        <input
          type="text"
          className={styles.input}
          value={brick.options.map((o) => sanitizeComponentOptionLabel(o)).join(", ")}
          placeholder="Options séparées par des virgules"
          onChange={(ev) =>
            onUpdate(index, {
              options: ev.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
        />
      )}

      <div>
        <label className={styles.fieldLabel}>
          Ce que vous voulez précisément pour cette entrée (consigne IA)
        </label>
        <textarea
          className={styles.textarea}
          style={{ minHeight: 62 }}
          value={brick.prompt ?? ""}
          placeholder={INPUT_PROMPT_HINTS[brick.type]}
          onChange={(ev) => onUpdate(index, { prompt: ev.target.value })}
        />
      </div>
    </div>
  );
}

export function ActiveCapabilityBricksConfig({
  capabilityBricks,
  onUpdateCapability,
  onRemoveCapability,
}: {
  capabilityBricks: ComponentCapabilityBrick[];
  onUpdateCapability: (
    id: ComponentCapabilityId,
    patch: Partial<ComponentCapabilityBrick>,
  ) => void;
  onRemoveCapability: (id: ComponentCapabilityId) => void;
}) {
  const activeList = capabilityBricks.filter((c) => c.enabled);
  if (activeList.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 6 }}>
      <div className={styles.legoSectionTitle}>
        <span>Consignes précises par connecteur / média actif ({activeList.length})</span>
      </div>

      {activeList.map((cb) => {
        const spec = CAPABILITY_BRICK_SPECS.find((s) => s.id === cb.id);
        return (
          <div key={cb.id} className={styles.brickItemCard}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong style={{ fontSize: 12.5 }}>{spec?.label ?? cb.id}</strong>
                <span className={styles.pill}>{cb.id}</span>
              </div>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger}`}
                style={{ minHeight: 26, padding: "2px 7px" }}
                aria-label={`Désactiver ${spec?.label ?? cb.id}`}
                onClick={() => onRemoveCapability(cb.id)}
              >
                <Trash2 size={12} />
              </button>
            </div>

            <div>
              <label className={styles.fieldLabel}>
                Décrivez précisément ce que cette brique doit chercher ou produire
              </label>
              <textarea
                className={styles.textarea}
                style={{ minHeight: 62 }}
                value={cb.prompt ?? ""}
                placeholder={CAPABILITY_PROMPT_HINTS[cb.id]}
                onChange={(ev) => onUpdateCapability(cb.id, { prompt: ev.target.value })}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function UiBrickCard({
  brick,
  index,
  reusableComponents,
  savedComponentId,
  onUpdate,
  onMove,
  onRemove,
}: {
  brick: ComponentUiBrick;
  index: number;
  reusableComponents: DynamicComponentSummary[];
  savedComponentId?: string | null;
  onUpdate: (index: number, patch: Partial<ComponentUiBrick>) => void;
  onMove: (index: number, dir: -1 | 1) => void;
  onRemove: (index: number) => void;
}) {
  const spec = UI_BRICK_SPECS.find((s) => s.kind === brick.kind);

  return (
    <div className={styles.brickItemCard}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 12.5 }}>{spec?.label ?? brick.kind}</strong>
          <span className={styles.pill}>{brick.data_key}</span>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 26, padding: "2px 6px" }}
            aria-label="Monter cette brique"
            onClick={() => onMove(index, -1)}
          >
            <ArrowUp size={12} />
          </button>
          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 26, padding: "2px 6px" }}
            aria-label="Descendre cette brique"
            onClick={() => onMove(index, 1)}
          >
            <ArrowDown size={12} />
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            style={{ minHeight: 26, padding: "2px 6px" }}
            aria-label="Retirer cette brique"
            onClick={() => onRemove(index)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 8 }}>
        <input
          type="text"
          className={styles.input}
          value={brick.title}
          placeholder="Titre affiché sur la brique"
          onChange={(ev) => onUpdate(index, { title: ev.target.value })}
        />
        <input
          type="text"
          className={styles.input}
          value={brick.subtitle ?? ""}
          placeholder="Sous-titre court (optionnel)"
          onChange={(ev) => onUpdate(index, { subtitle: ev.target.value })}
        />
      </div>

      {brick.kind === "sub_component" && (
        <select
          className={styles.select}
          value={brick.sub_component_id ?? ""}
          onChange={(ev) =>
            onUpdate(index, { sub_component_id: ev.target.value || null })
          }
        >
          <option value="">-- Choisir une carte réutilisable --</option>
          {reusableComponents
            .filter((rc) => rc.id !== savedComponentId)
            .map((rc) => (
              <option key={rc.id} value={rc.id}>
                {rc.name}
              </option>
            ))}
        </select>
      )}

      <div>
        <label className={styles.fieldLabel}>
          Décrivez précisément ce que vous voulez dans cette brique
        </label>
        <textarea
          className={styles.textarea}
          style={{ minHeight: 68 }}
          value={brick.prompt ?? ""}
          placeholder={UI_BRICK_PROMPT_HINTS[brick.kind]}
          onChange={(ev) => onUpdate(index, { prompt: ev.target.value })}
        />
      </div>
    </div>
  );
}

export function ChatBrickCard({
  chatConfig,
  onUpdateChatConfig,
}: {
  chatConfig: ComponentChatConfig;
  onUpdateChatConfig: (patch: Partial<ComponentChatConfig>) => void;
}) {
  return (
    <div className={styles.brickItemCard}>
      <button
        type="button"
        className={`${styles.btn} ${chatConfig.enabled ? styles.btnPrimary : ""}`}
        style={{ justifyContent: "space-between" }}
        onClick={() => onUpdateChatConfig({ enabled: !chatConfig.enabled })}
      >
        <span>Activer le Tchat multi-tours intégré</span>
        {chatConfig.enabled && <Check size={14} />}
      </button>

      {chatConfig.enabled && (
        <>
          <input
            type="text"
            className={styles.input}
            value={chatConfig.welcome_message}
            placeholder="Message d'accueil du tchat intégré"
            onChange={(ev) => onUpdateChatConfig({ welcome_message: ev.target.value })}
          />
          <div>
            <label className={styles.fieldLabel}>
              Décrivez précisément le rôle et le comportement du tchat intégré
            </label>
            <textarea
              className={styles.textarea}
              style={{ minHeight: 62 }}
              value={chatConfig.prompt ?? ""}
              placeholder={UI_BRICK_PROMPT_HINTS.chat}
              onChange={(ev) => onUpdateChatConfig({ prompt: ev.target.value })}
            />
          </div>
        </>
      )}
    </div>
  );
}
