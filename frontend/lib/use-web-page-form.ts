"use client";

import { useState } from "react";
import type { PageWizardQuestion } from "./api";

export type WebPageLayoutStyle =
  | "tabs"
  | "single_page"
  | "print_sheet"
  | "a4_1p"
  | "a4_2p"
  | "cheat_sheet"
  | "auto";

export type WebPageCreativeFreedom = "low" | "medium" | "high";
export type WebPageOrientation = "portrait" | "landscape";
export type WebPageInteractivity = "auto" | "high" | "none";
export type WebPageAnimationEngine = "auto" | "both" | "aos" | "gsap" | "none";

/** Centralise les 22 états de configuration du formulaire de création de `WebPageModal` (B-D5-3). */
export function useWebPageForm(initialPrompt?: string | null) {
  const [prompt, setPrompt] = useState(initialPrompt ?? "");
  const [title, setTitle] = useState("");
  const [pageType, setPageType] = useState<string>("auto");
  const [targetAudience, setTargetAudience] = useState<string>("general");
  const [editorialTone, setEditorialTone] = useState<string>("auto");
  const [formatPriorities, setFormatPriorities] = useState<string[]>([]);
  const [mandatorySections, setMandatorySections] = useState<string[]>([]);
  const [authorPersona, setAuthorPersona] = useState<string>("");
  const [visualDescription, setVisualDescription] = useState<string>("");

  const [creativeFreedom, setCreativeFreedom] = useState<WebPageCreativeFreedom>("medium");
  const [orientation, setOrientation] = useState<WebPageOrientation>("portrait");
  const [layoutStyle, setLayoutStyle] = useState<WebPageLayoutStyle>("auto");
  const [textDensity, setTextDensity] = useState<number>(5);
  const [interactivity, setInteractivity] = useState<WebPageInteractivity>("auto");
  const [includeQuiz, setIncludeQuiz] = useState<boolean>(false);
  const [includeSvg, setIncludeSvg] = useState<boolean>(true);
  const [webSearch, setWebSearch] = useState<boolean>(true);
  const [multipassExhaustive, setMultipassExhaustive] = useState<boolean>(false);
  const [themePalette, setThemePalette] = useState<string>("ocean");
  const [visualStyle, setVisualStyle] = useState<string>("auto");
  const [activePreset, setActivePreset] = useState<string>("auto");
  const [animationEngine, setAnimationEngine] = useState<WebPageAnimationEngine>("auto");
  const [fontFamily, setFontFamily] = useState<string>("auto");
  const [textEffects, setTextEffects] = useState<string[]>([]);

  return {
    prompt, setPrompt,
    title, setTitle,
    pageType, setPageType,
    targetAudience, setTargetAudience,
    editorialTone, setEditorialTone,
    formatPriorities, setFormatPriorities,
    mandatorySections, setMandatorySections,
    authorPersona, setAuthorPersona,
    visualDescription, setVisualDescription,
    creativeFreedom, setCreativeFreedom,
    orientation, setOrientation,
    layoutStyle, setLayoutStyle,
    textDensity, setTextDensity,
    interactivity, setInteractivity,
    includeQuiz, setIncludeQuiz,
    includeSvg, setIncludeSvg,
    webSearch, setWebSearch,
    multipassExhaustive, setMultipassExhaustive,
    themePalette, setThemePalette,
    visualStyle, setVisualStyle,
    activePreset, setActivePreset,
    animationEngine, setAnimationEngine,
    fontFamily, setFontFamily,
    textEffects, setTextEffects,
  };
}

/** Centralise les 9 états du Wizard interactif de conception de `WebPageModal` (B-D5-3). */
export function useWebPageWizard() {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardLoading, setWizardLoading] = useState(false);
  const [wizardStatus, setWizardStatus] = useState<"idle" | "questions" | "ready">("idle");
  const [wizardAssistantMsg, setWizardAssistantMsg] = useState("");
  const [wizardQuestions, setWizardQuestions] = useState<PageWizardQuestion[]>([]);
  const [wizardAnswers, setWizardAnswers] = useState<Record<string, string[]>>({});
  const [wizardExtraNote, setWizardExtraNote] = useState("");
  const [wizardMessages, setWizardMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [wizardAppliedNotice, setWizardAppliedNotice] = useState<string | null>(null);

  return {
    wizardOpen, setWizardOpen,
    wizardLoading, setWizardLoading,
    wizardStatus, setWizardStatus,
    wizardAssistantMsg, setWizardAssistantMsg,
    wizardQuestions, setWizardQuestions,
    wizardAnswers, setWizardAnswers,
    wizardExtraNote, setWizardExtraNote,
    wizardMessages, setWizardMessages,
    wizardAppliedNotice, setWizardAppliedNotice,
  };
}
