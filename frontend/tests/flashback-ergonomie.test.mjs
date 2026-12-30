import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(root, relPath), "utf8");
}

test("T1 — StudioShell expose 5 onglets en français simple, fil d'Ariane et sous-sélecteurs Besoin d'aide / Progression & Médias", () => {
  const shell = readRel("components/flashback/StudioShell.tsx");
  const dialogs = readRel("components/flashback/WorkspaceDialogs.tsx");
  const toolsMenu = readRel("components/flashback/StudioToolsMenu.tsx");

  // 5 onglets principaux en français simple
  assert.match(shell, /Le Cours/);
  assert.match(shell, /S&apos;entraîner/);
  assert.match(shell, /Besoin d&apos;aide/);
  assert.match(shell, /Carte mentale/);
  assert.match(shell, /Progression &amp; Médias/);

  // Fil d'Ariane et sous-sélecteurs 2 choix
  assert.match(shell, /Fil d'Ariane du chapitre/);
  assert.match(shell, /Je n&apos;ai rien compris \(Oscours !\)/);
  assert.match(shell, /Discuter avec un tuteur/);
  assert.match(shell, /Ma progression/);
  assert.match(shell, /Podcast, Diapos &amp; Mémo/);

  // Barre Studio épurée via StudioToolsMenu
  assert.match(dialogs, /<StudioToolsMenu/);
  assert.match(toolsMenu, /Outils et réglages du Studio Cours/);
  assert.match(toolsMenu, /Thème visuel/);
  assert.match(toolsMenu, /Corbeille/);

  // Persistance du dernier chapitre ouvert
  assert.match(shell, /saveLastOpenedChapter/);
});

test("T2 — WorkspaceSidebar arborescente Matière → Chapitres et SubjectCourseCatalog avec bandeau Reprendre", () => {
  const sidebar = readRel("components/flashback/WorkspaceSidebar.tsx");
  const catalog = readRel("components/flashback/SubjectCourseCatalog.tsx");

  assert.match(sidebar, /Arborescence matières et chapitres/);
  assert.match(sidebar, /Nouveau cours/);
  assert.match(sidebar, /Supprimer la matière/);
  assert.doesNotMatch(sidebar, /<FlashbackThemeCloud/);

  assert.match(catalog, /Reprendre où tu en étais/);
  assert.match(catalog, /loadLastOpenedChapter/);
  assert.match(catalog, /Continuer/);
  assert.doesNotMatch(catalog, /<FlashbackThemeCloud/);
});

test("T3 — CourseTripleViewer simplifie l'affichage en Cours illustré / Document original + menu d'actions avancées", () => {
  const viewer = readRel("components/flashback/CourseTripleViewer.tsx");
  const menu = readRel("components/flashback/CourseActionsMenu.tsx");

  assert.match(viewer, /Cours illustré/);
  assert.match(viewer, /Document original/);
  assert.match(viewer, /À quoi ça sert \?/);
  assert.match(viewer, /Synthèse V\/F/);
  assert.match(viewer, /Oscours !/);
  assert.match(viewer, /<CourseActionsMenu/);

  assert.match(menu, /Éditer le texte \(Markdown\)/);
  assert.match(menu, /Côte-à-côte \(Original \+ Texte\)/);
  assert.match(menu, /Supprimer ce cours/);
});

test("T4 — WorkshopsPanel sépare Réviser vs Créer / Gérer et FlashcardDeck3D masque le jargon technique dans un menu discret", () => {
  const workshops = readRel("components/flashback/WorkshopsPanel.tsx");
  const drawer = readRel("components/flashback/FlashcardsManageDrawer.tsx");
  const deck = readRel("components/flashback/FlashcardDeck3D.tsx");

  assert.match(workshops, /Cartes mémoire/);
  assert.match(workshops, /Autres ateliers/);
  assert.match(workshops, /Créer \/ Gérer/);
  assert.match(workshops, /<FlashcardsManageDrawer/);
  assert.match(workshops, /onDeleteCard=/);

  assert.match(drawer, /Créer ou gérer mes cartes mémoire/);
  assert.match(drawer, /Supprimer toutes les cartes/);

  assert.match(deck, /aria-label="Options de cette carte"/);
  assert.match(deck, /Modifier cette carte/);
  assert.match(deck, /Vérifier la carte \(IA\)/);
  assert.match(deck, /Supprimer cette carte/);
});

test("T5 — Onglet Quiz aligné sur Cartes mémoire via QuizManageDrawer et ajout dynamique selon targetCount", () => {
  const workshops = readRel("components/flashback/WorkshopsPanel.tsx");
  const quizDrawer = readRel("components/flashback/QuizManageDrawer.tsx");

  assert.match(workshops, /<QuizManageDrawer/);
  assert.doesNotMatch(workshops, /\+5 questions/);

  assert.match(quizDrawer, /Créer ou gérer mes quiz/);
  assert.match(quizDrawer, /Générer \+\$\{targetCount\} questions/);
  assert.match(quizDrawer, /Ajouter \+\{targetCount\} au quiz actuel/);
  assert.match(quizDrawer, /Mes sets de quiz/);
});
