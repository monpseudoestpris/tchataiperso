import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

test("Flashback themes CSS is strictly scoped to .flashbackStudioRoot with Auto (monClair) default and zero global selectors", () => {
  const css = fs.readFileSync(path.join(root, "app", "flashback-themes.css"), "utf8");
  const themesTs = fs.readFileSync(path.join(root, "lib", "flashback", "themes.ts"), "utf8");
  const layoutTsx = fs.readFileSync(path.join(root, "app", "layout.tsx"), "utf8");

  assert.match(css, /\.flashbackStudioRoot/);
  assert.match(css, /\.flashbackStudioRoot\[data-fb-theme="auto"\]/);
  assert.match(css, /\.flashbackStudioRoot\[data-fb-theme="obsidian-gold"\]/);
  assert.doesNotMatch(css, /(?:^|\n)\s*(?:html|body|:root|\*)\s*\{/);

  assert.match(themesTs, /export const DEFAULT_THEME_ID:\s*ThemeId\s*=\s*"auto"/);
  assert.match(themesTs, /name:\s*"Auto \(monClair\)"/);

  assert.match(layoutTsx, /Fredoka-Variable-latin\.woff2/);
  assert.match(layoutTsx, /Caveat-Variable-latin\.woff2/);
  assert.match(layoutTsx, /PatrickHand-Regular-latin\.woff2/);
  assert.match(layoutTsx, /import "\.\/flashback-themes\.css"/);
});

test("Flashback IndexedDB offline stores and outboxes are isolated by user_id and disposed on switch", () => {
  const storeTs = fs.readFileSync(path.join(root, "lib", "flashback", "localFirstStore.ts"), "utf8");
  const audioTs = fs.readFileSync(path.join(root, "lib", "flashback", "audioChunkOutbox.ts"), "utf8");
  const shellTsx = fs.readFileSync(path.join(root, "components", "flashback", "StudioShell.tsx"), "utf8");

  assert.match(storeTs, /const IDB_PREFIX = "clair_fb_ws_v2"/);
  assert.match(storeTs, /export function buildWorkspaceIdbName\(userId\?:\s*string \| null\)/);
  assert.match(storeTs, /async dispose\(\):\s*Promise<void>/);

  assert.match(audioTs, /const AUDIO_IDB_PREFIX = "clair_fb_audio_v2"/);
  assert.match(audioTs, /export function buildAudioIdbName\(userId\?:\s*string \| null\)/);
  assert.match(audioTs, /async dispose\(\):\s*Promise<void>/);

  assert.match(shellTsx, /new LocalFirstWorkspaceEngine\(\{\s*userId:\s*user\.id\s*\}\)/);
  assert.match(shellTsx, /backgroundJobsStore\.resetForUserSwitch\(\)/);
  assert.match(shellTsx, /chatStreamsStore\.resetForUserSwitch\(\)/);
  assert.doesNotMatch(shellTsx, /document\.documentElement\.setAttribute\("data-theme"/);
});

test("Flashback monClair Bridges, Presentation Studio bridge, and SSE tutor route handler are wired", () => {
  const bridgesApi = fs.readFileSync(path.join(root, "lib", "flashback", "bridgesApi.ts"), "utf8");
  const bridgesModal = fs.readFileSync(
    path.join(root, "components", "flashback", "ClairBridgesModal.tsx"),
    "utf8",
  );
  const studioPanel = fs.readFileSync(
    path.join(root, "components", "flashback", "StudioAndMasteryPanel.tsx"),
    "utf8",
  );
  const sseRoute = fs.readFileSync(
    path.join(root, "app", "api", "flashback", "chats", "[sessionId]", "messages", "route.ts"),
    "utf8",
  );

  assert.match(bridgesApi, /\/api\/flashback\/bridges\/from-conversation/);
  assert.match(bridgesApi, /\/api\/flashback\/bridges\/from-visual-doc/);
  assert.match(bridgesApi, /\/api\/flashback\/bridges\/from-brain/);
  assert.match(bridgesApi, /\/api\/flashback\/bridges\/to-brain/);
  assert.match(bridgesApi, /\/share-family/);
  assert.match(bridgesApi, /\/export-to-clair-presentations/);
  assert.match(bridgesApi, /\/api\/flashback\/backup-zip\/restore/);

  assert.match(bridgesModal, /Ponts Écosystème monClair & Sauvegarde/);
  assert.match(studioPanel, /Ouvrir dans Studio Présentations/);
  assert.match(sseRoute, /X-Accel-Buffering.*no/);
});

test("RecitationLab 10x10 is integrated inside WorkshopsPanel with VoiceRecorderButton, TTS, and 1-click FSRS card creation", () => {
  const reciteTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "RecitationLab.tsx"),
    "utf8",
  );
  const workshopsTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "WorkshopsPanel.tsx"),
    "utf8",
  );

  assert.match(reciteTsx, /VoiceRecorderButton/);
  assert.match(reciteTsx, /synthesizeSpeech/);
  assert.match(reciteTsx, /createFlashcardFromRecitationSession/);
  assert.match(workshopsTsx, /Réciter 10×10/);
  assert.match(workshopsTsx, /<RecitationLab/);
});

test("StemExerciseLab exposes 2 modes (Sur mesure / Photo d'exo & Propositions auto Neon) with valid StudioShell button classes", () => {
  const labTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "StemExerciseLab.tsx"),
    "utf8",
  );
  const sugTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "StemSuggestionsPanel.tsx"),
    "utf8",
  );
  const apiTs = fs.readFileSync(
    path.join(root, "lib", "flashback", "stemExercisesApi.ts"),
    "utf8",
  );

  assert.match(labTsx, /Sur mesure \/ Photo d&apos;exo/);
  assert.match(labTsx, /Propositions auto du cours \(Neon\)/);
  assert.match(labTsx, /generateThemeStemExerciseFromImages/);
  assert.match(labTsx, /fetchThemeStemSuggestions/);
  assert.match(labTsx, /<StemSuggestionsPanel/);
  assert.match(labTsx, /styles\.btnPrimary/);
  assert.match(labTsx, /styles\.btnGhost/);
  assert.doesNotMatch(labTsx, /styles\.(?:primaryBtn|ghostBtn)/);
  assert.match(sugTsx, /Gemini 4 Neon/);
  assert.match(apiTs, /\/generate-from-image/);
  assert.match(apiTs, /\/suggestions/);

  const shellCss = fs.readFileSync(
    path.join(root, "components", "flashback", "StudioShell.module.css"),
    "utf8",
  );
  assert.match(shellCss, /\.shell\s*\{[\s\S]*?height:\s*100%/);
  assert.doesNotMatch(shellCss, /\.shell\s*\{[\s\S]{0,160}height:\s*100dvh/);

  // T2 + T3 + T4 : SmartMathContent sur Flashcards 3D & Quiz, backgroundJobsStore sur STEM, ajout/suppression idées perso
  assert.match(labTsx, /backgroundJobsStore\.runTask/);
  assert.match(labTsx, /useBackgroundTask/);
  assert.match(apiTs, /\/suggestions\/custom/);
  assert.match(sugTsx, /Ajouter une idée/);

  const deckTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "FlashcardDeck3D.tsx"),
    "utf8",
  );
  const quizStepTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "QuizStepViewer.tsx"),
    "utf8",
  );
  const workshopsTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "WorkshopsPanel.tsx"),
    "utf8",
  );
  assert.match(deckTsx, /SmartMathContent/);
  assert.match(deckTsx, /stopPropagationOnDiagram/);
  assert.match(quizStepTsx, /SmartMathContent/);
  assert.match(workshopsTsx, /SmartMathContent/);
  assert.match(workshopsTsx, /Commentaire &amp; Rédaction/);

  const commTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "CommentaryLab.tsx"),
    "utf8",
  );
  const commApiTs = fs.readFileSync(
    path.join(root, "lib", "flashback", "commentaryApi.ts"),
    "utf8",
  );
  assert.match(commTsx, /COMMENTARY_EXERCISE_MODES/);
  assert.match(commApiTs, /Atelier Introduction/);
  assert.match(commApiTs, /Atelier Conclusion/);

  // Réglette difficulté 1 à 10 partout (Flashcards, Quiz, Exos STEM, Chats 4 Personas)
  const sliderTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "DifficultySlider10.tsx"),
    "utf8",
  );
  const chatPanelTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "ChatPersonasPanel.tsx"),
    "utf8",
  );
  const chatStoreTs = fs.readFileSync(
    path.join(root, "lib", "flashback", "chatStreamsStore.ts"),
    "utf8",
  );
  assert.match(sliderTsx, /type="range"/);
  assert.match(sliderTsx, /min=\{1\}/);
  assert.match(sliderTsx, /max=\{10\}/);
  assert.match(workshopsTsx, /DifficultySlider10/);
  assert.match(workshopsTsx, /difficulty_level:/);
  assert.match(labTsx, /DifficultySlider10/);
  assert.match(apiTs, /difficulty_level/);
  assert.match(chatPanelTsx, /DifficultySlider10/);
  assert.match(chatStoreTs, /difficulty_level/);

  // 6 disciplines Exercices (Maths, Physique, SVT, Technologie, Histoire-Géo, Langues) + pré-sélection auto
  assert.match(apiTs, /"svt"/);
  assert.match(apiTs, /"technology"/);
  assert.match(apiTs, /"history_geo"/);
  assert.match(apiTs, /"languages"/);
  assert.match(apiTs, /inferDisciplineFromSubject/);
  assert.match(labTsx, /inferDisciplineFromSubject/);
  assert.match(labTsx, /STEM_DISCIPLINE_OPTIONS/);

  // Onglet Méthodo & Automatismes + Lot 1 Ergonomie (Labos actifs, Mode Focus)
  const methodoTsx = fs.readFileSync(
    path.join(root, "components", "flashback", "MethodoAutomatismesPanel.tsx"),
    "utf8",
  );
  const methodoApiTs = fs.readFileSync(
    path.join(root, "lib", "flashback", "methodoApi.ts"),
    "utf8",
  );
  assert.match(methodoTsx, /Flash Réflexe/);
  assert.match(methodoTsx, /Automatique/);
  assert.match(methodoApiTs, /\/methodo\/generate/);
  assert.match(methodoApiTs, /\/methodo\/to-flashcards/);
  assert.match(workshopsTsx, /MethodoAutomatismesPanel/);
  assert.match(workshopsTsx, /Autres ateliers/);
  assert.match(labTsx, /Mode Focus/);
});
