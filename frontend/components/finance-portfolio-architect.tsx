"use client";

import {
  Award,
  Bot,
  CheckCircle2,
  Coins,
  Compass,
  Crown,
  Download,
  FileText,
  FolderPlus,
  LineChart,
  LoaderCircle,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Scale,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { FinanceMetricLabel } from "@/components/finance-info-tip";
import { FinancePortfolioOptimizer } from "@/components/finance-portfolio-optimizer";
import { FinanceInteractiveDataTable } from "@/components/finance-reorderable-th";
import { ModelModal } from "@/components/model-modal";
import {
  ACCOUNT_TYPE_LABELS,
  applyGeneratedPortfolio,
  chatPortfolioStrategist,
  errorMessage,
  fetchPortfolioBuilderCatalog,
  generateCustomPortfolio,
  hydrateDividendUniverse,
  isAbortError,
  MONTH_LABELS_FR,
  parseFrenchNumber,
  rebalancePercentageMap,
  simulatePortfolioAllocation,
  type Model,
  type PortfolioAccountType,
  type PortfolioBuilderCatalogResponse,
  type PortfolioHoldingRow,
  type PortfolioMeta,
  type PortfolioSimulationResult,
  type StrategistQuickReply,
} from "@/lib/api";

import styles from "./finance-portfolio-architect.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

const DEFAULT_NEON_MODEL = "google/gemini-4-neon";

type ArchitectMode = "wizard" | "studio" | "quant";

type ChatTurn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  toolBadges?: string[];
};

type EditableProposalRow = {
  symbol: string;
  name: string;
  pocket_id: string;
  amount_eur: number;
  rationale: string;
  buy_zone: string;
  sector_label?: string;
  zone_label?: string;
  dividend_yield_pct?: number;
  div_safety_score?: number | null;
  pe_ttm?: number | null;
  mos_intrinsic_pct?: number | null;
};

type FinancePortfolioArchitectProps = {
  portfolioId: string;
  portfolios: PortfolioMeta[];
  holdings: PortfolioHoldingRow[];
  totalCashEur: number;
  models?: Model[];
  onRefreshModels?: () => Promise<void>;
  onApplied: (targetPortfolioId?: string) => void | Promise<void>;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

const WIZARD_GEO_CHOICES: ReadonlyArray<{ id: string; label: string; directive: string }> = [
  { id: "world", label: "Monde équilibré", directive: "Allocation géographique Monde équilibré (Europe + Amérique du Nord + international)." },
  { id: "europe_only", label: "Europe uniquement", directive: "Allocation 100 % Europe (Zone Euro + Europe hors Euro : Suisse, UK, Nordiques)." },
  { id: "pea_eurozone", label: "Zone Euro / 100 % PEA", directive: "Allocation 100 % éligible PEA (Zone Euro / UE uniquement)." },
  { id: "eu_us", label: "Europe + États-Unis", directive: "Allocation mixte Europe + États-Unis." },
  { id: "us_focus", label: "Dominante États-Unis", directive: "Allocation à dominante États-Unis." },
];

const WIZARD_GOAL_CHOICES: ReadonlyArray<{ id: string; label: string; directive: string }> = [
  { id: "balanced", label: "Équilibré (Qualité + Dividendes)", directive: "Objectif équilibré alliant qualité MOAT, valorisation raisonnable et dividendes solides." },
  { id: "dividends", label: "Rente Dividendes Sûrs", directive: "Objectif prioritaire : rente de dividendes sûrs et croissants (Score de Sûreté V2 >= 70)." },
  { id: "growth_moat", label: "Croissance & MOAT (Buffett/Lynch)", directive: "Objectif prioritaire : croissance de qualité GARP et forteresses MOAT (ROIC >= 15 %)." },
  { id: "value", label: "Value & Forte Décote", directive: "Objectif prioritaire : forte décote par rapport à la Valeur Intrinsèque (Marge de Sécurité élevée)." },
];

const WIZARD_DIVIDEND_CHOICES: ReadonlyArray<{ id: string; label: string; directive: string }> = [
  { id: "any_safe", label: "Tous dividendes sûrs (V2 ≥ 70)", directive: "Profil dividendes : tous titres à dividendes sûrs (Score de Sûreté V2 >= 70, FCF payout maîtrisé)." },
  { id: "kings", label: "Dividend Kings (50+ ans)", directive: "Profil dividendes STRICT : Dividend Kings (50+ ans de hausses consécutives — utiliser dividend_profile='kings')." },
  { id: "aristocrats", label: "Dividend Aristocrats (25+ ans)", directive: "Profil dividendes : Dividend Aristocrats (25+ ans de hausses consécutives — utiliser dividend_profile='aristocrats' ou preset 'dividend_aristocrats')." },
  { id: "achievers", label: "Dividend Achievers (10+ ans)", directive: "Profil dividendes : Dividend Achievers (10+ ans de hausses consécutives — utiliser dividend_profile='achievers')." },
  { id: "high_yield_safe", label: "Haut rendement sûr", directive: "Profil dividendes : haut rendement sûr anti-Yield Trap (utiliser dividend_profile='high_yield_safe')." },
];

const WIZARD_TECH_CHOICES: ReadonlyArray<{ id: string; label: string; directive: string }> = [
  {
    id: "no_falling_knife",
    label: "Pas de couteau qui tombe (MM200)",
    directive: "Critère technique STRICT anti « couteau qui tombe » : EXCLURE toute action en chute libre / tendance baissière prononcée loin sous sa MM200 ; privilégier les tendances haussières ou stabilisées (pondérer technical_timing >= 2).",
  },
  {
    id: "isopressure_bull",
    label: "Pression Isobourse positive (20 > 50)",
    directive: "Critère technique STRICT Pression Isobourse : privilégier les titres dont la Pression Isobourse 20 > 50 (isopressure_20_50_diff > 0 / preset_id='isopressure_20_50' et isopressure_20_50_dir='bullish' dans stock_dossier_and_buy_levels).",
  },
  {
    id: "supertrend_bull",
    label: "Supertrend haussier",
    directive: "Critère technique STRICT Supertrend : exiger un Supertrend haussier (règle screener supertrend_dir >= 1 et supertrend_dir='bullish' dans stock_dossier_and_buy_levels).",
  },
  {
    id: "rex_bull",
    label: "REX Oscillator haussier (REX > Signal)",
    directive: "Critère technique STRICT REX Oscillator : vérifier via stock_dossier_and_buy_levels que REX > Signal (rex_dir='bullish') avant de recommander l'achat.",
  },
  {
    id: "rsi_healthy",
    label: "RSI sain (35–68, hors surachat)",
    directive: "Critère technique : éviter les titres en surachat excessif (RSI > 70) comme les krachs en cours (RSI < 30 non stabilisés).",
  },
  {
    id: "near_support",
    label: "Sur support / proche MM200",
    directive: "Critère technique : privilégier les points d'entrée propres proches du support ou de la MM200.",
  },
  {
    id: "low_vol",
    label: "Faible volatilité (Bêta ≤ 1)",
    directive: "Critère technique : privilégier une faible volatilité et un bêta défensif (<= 1, pondérer low_volatility >= 2).",
  },
];

const WIZARD_SCOPE_CHOICES: ReadonlyArray<{ id: "cash" | "reallocate"; label: string }> = [
  { id: "cash", label: "Déployer mes liquidités" },
  { id: "reallocate", label: "Réallocation totale du PF" },
];

const TOTAL_REALLOCATION_PROMPT =
  "Je souhaite une RÉALLOCATION TOTALE de mon portefeuille (ne te limite pas aux liquidités : raisonne sur l'ensemble de mes positions actuelles + mon cash). " +
  "1) Liste les lignes à vendre ou alléger (doublons, trop petites lignes, survalorisation, risque) avec les montants dégagés et l'attention fiscale selon l'enveloppe (PEA/AV vs CTO). " +
  "2) Indique les lignes cœur à conserver. " +
  "3) Propose un plan de réallocation complet (nouvelles lignes et renforcements chiffrés avec zones d'achat et Score de Sûreté V2) pour repartir sur un portefeuille optimal et lisible.";

const STARTER_PROMPTS: ReadonlyArray<{ title: string; desc: string; prompt: string }> = [
  {
    title: "Réallocation totale du portefeuille",
    desc: "Arbitrages complets (vendre, alléger, conserver, racheter) sur tout le capital + cash en tenant compte des enveloppes.",
    prompt: TOTAL_REALLOCATION_PROMPT,
  },
  {
    title: "Rente Dividendes Sûrs & Croissants",
    desc: "Placer mes liquidités sur des actions à Sûreté V2 ≥ 70 (Kings / Aristocrats / Haut rendement sain) à bon prix.",
    prompt:
      "Analyse mon portefeuille et mes liquidités disponibles, puis propose-moi comment les placer en actions à dividendes sûrs (Score de Sûreté V2 >= 70) et à bon prix tout en diversifiant mes secteurs.",
  },
  {
    title: "Forteresses MOAT & Bon Prix (Buffett / Lynch)",
    desc: "Dénicher des leaders à fort ROIC (≥ 15 %) et marge de sécurité positive sans doublonner mes lignes.",
    prompt:
      "Agis comme Warren Buffett et Peter Lynch : quelles forteresses MOAT (ROIC >= 15 %, bilan sain, décote sur Valeur Intrinsèque ou PEG raisonnable) devrais-je ajouter pour agrandir mon portefeuille ?",
  },
  {
    title: "Équilibrer mes Domaines & Zones",
    desc: "Identifier mes angles morts sectoriels et géographiques et les combler intelligemment.",
    prompt:
      "Diagnostique la répartition actuelle par domaines et zones géographiques de mon portefeuille, pose-moi tes questions clés si besoin, et simule un rééquilibrage avec mes liquidités.",
  },
  {
    title: "Diagnostic Risque HRP & Timing Trader",
    desc: "Contrôler la corrélation (HRP / Markowitz) et les zones techniques d'achat (SMA200 / RSI).",
    prompt:
      "Lance un diagnostic quantitatif de risque (HRP et Markowitz) sur mon portefeuille actuel et indique les zones techniques d'achat idéales sur les meilleures opportunités du moment.",
  },
];

function fmtEur(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} €`;
}

function fmtPct(v: number | null | undefined, digits = 1, signed = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const p = signed && v > 0 ? "+" : "";
  return `${p}${v.toFixed(digits)} %`;
}

function renderInlineMd(text: string): ReactNode[] {
  const parts = text.split(/(<br\s*\/?>|\*\*[^*]+\*\*|`[^`]+`)/gi);
  return parts.map((seg, idx) => {
    if (/^<br\s*\/?>$/i.test(seg)) {
      return <br key={idx} />;
    }
    if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
      return <strong key={idx}>{seg.slice(2, -2)}</strong>;
    }
    if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
      return <code key={idx}>{seg.slice(1, -1)}</code>;
    }
    return <span key={idx}>{seg}</span>;
  });
}

function renderMarkdownBlocks(md: string): ReactNode {
  const lines = md.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed.startsWith("|") && i + 1 < lines.length && lines[i + 1].trim().startsWith("|")) {
      const tblLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tblLines.push(lines[i].trim());
        i += 1;
      }
      const parsedRows = tblLines
        .filter(l => !/^\|[\s:-]+\|$/.test(l.replace(/\|/g, m => m)))
        .filter(l => !l.replace(/[|\s:-]/g, "").length === false)
        .map(l =>
          l
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map(c => c.trim()),
        );
      if (parsedRows.length >= 1) {
        const [hdr, ...body] = parsedRows;
        blocks.push(
          <div key={`tbl-${i}`} className={styles.tableWrap}>
            <table className={styles.mdTable}>
              <thead>
                <tr>
                  {hdr.map((cell, ci) => (
                    <th key={ci}>{renderInlineMd(cell)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {body.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, ci) => (
                      <td key={ci}>{renderInlineMd(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }
    }
    if (trimmed.startsWith("### ")) {
      blocks.push(<h3 key={i}>{renderInlineMd(trimmed.slice(4))}</h3>);
      i += 1;
      continue;
    }
    if (trimmed.startsWith("#### ") || trimmed.startsWith("## ")) {
      const clean = trimmed.replace(/^#+\s*/, "");
      blocks.push(<h4 key={i}>{renderInlineMd(clean)}</h4>);
      i += 1;
      continue;
    }
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      const items: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith("- ") || lines[i].trim().startsWith("* "))) {
        items.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} style={{ margin: "2px 0", paddingLeft: "18px" }}>
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMd(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    blocks.push(<p key={i}>{renderInlineMd(trimmed)}</p>);
    i += 1;
  }
  return <div className={styles.mdContent}>{blocks}</div>;
}

export function FinancePortfolioArchitect({
  portfolioId,
  portfolios,
  holdings,
  totalCashEur,
  models = [],
  onRefreshModels,
  onApplied,
  onOpenStock,
}: FinancePortfolioArchitectProps) {
  const [mode, setMode] = useState<ArchitectMode>("wizard");
  const { isOffline } = useOfflineMode();
  const [strategistModel, setStrategistModel] = useState<string>(DEFAULT_NEON_MODEL);
  const [modelPickerOpen, setModelPickerOpen] = useState<boolean>(false);

  // Tchat Grand Stratège Neon
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [inputMsg, setInputMsg] = useState<string>("");
  const [chatBusy, setChatBusy] = useState<boolean>(false);
  const [chatExpanded, setChatExpanded] = useState<boolean>(false);
  const [wizardGeo, setWizardGeo] = useState<string>("world");
  const [wizardGoal, setWizardGoal] = useState<string>("balanced");
  const [wizardDividendProfile, setWizardDividendProfile] = useState<string>("any_safe");
  const [wizardTechFilters, setWizardTechFilters] = useState<string[]>(["no_falling_knife"]);
  const [wizardScope, setWizardScope] = useState<"cash" | "reallocate">("cash");
  const [wizardPocketId, setWizardPocketId] = useState<string>("all");
  const [quickReplies, setQuickReplies] = useState<StrategistQuickReply[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Proposition partagée (issue du Stratège IA OU de l'Atelier paramétrique)
  const [proposalRows, setProposalRows] = useState<EditableProposalRow[]>([]);
  const [simulation, setSimulation] = useState<PortfolioSimulationResult | null>(null);
  const [simBusy, setSimBusy] = useState<boolean>(false);
  const [applyMode, setApplyMode] = useState<"existing_pockets" | "new_pocket">(
    portfolios.length > 0 ? "existing_pockets" : "new_pocket",
  );
  const [newPocketName, setNewPocketName] = useState<string>("Portefeuille Stratège IA");
  const [newPocketType, setNewPocketType] = useState<PortfolioAccountType>("cto");
  const [applyBusy, setApplyBusy] = useState<boolean>(false);

  // Atelier paramétrique complet (Dividendes + Critères + Domaines % + Zones %)
  const [catalog, setCatalog] = useState<PortfolioBuilderCatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(true);
  const [expandExisting, setExpandExisting] = useState<boolean>(holdings.length > 0);
  const [capitalEur, setCapitalEur] = useState<string>(
    String(Math.max(1000, Math.round(totalCashEur > 200 ? totalCashEur * 0.6 : 10000))),
  );
  const [targetLines, setTargetLines] = useState<number>(8);
  const [maxPerSector, setMaxPerSector] = useState<number>(2);
  const [peaOnly, setPeaOnly] = useState<boolean>(false);
  const [excludeHeld, setExcludeHeld] = useState<boolean>(true);

  // Filtres Dividendes unifiés (ex-onglet Dividendes)
  const [dividendProfile, setDividendProfile] = useState<string>("");
  const [minYield, setMinYield] = useState<string>("");
  const [minSafety, setMinSafety] = useState<string>("");
  const [minStreak, setMinStreak] = useState<string>("");
  const [minChowder, setMinChowder] = useState<string>("");
  const [maxPayoutFcf, setMaxPayoutFcf] = useState<string>("");
  const [paymentFreq, setPaymentFreq] = useState<string>("0");
  const [hydratingUniv, setHydratingUniv] = useState<string | null>(null);

  const [sectorWeights, setSectorWeights] = useState<Record<string, number>>({});
  const [zoneWeights, setZoneWeights] = useState<Record<string, number>>({});
  const [criteriaWeights, setCriteriaWeights] = useState<Record<string, number>>({});
  const [studioBusy, setStudioBusy] = useState<boolean>(false);

  const [bannerInfo, setBannerInfo] = useState<string | null>(null);
  const [bannerErr, setBannerErr] = useState<string | null>(null);

  const activeModelLabel = useMemo(() => {
    const found = models.find(m => m.id === strategistModel);
    if (found?.name) return found.name;
    if (strategistModel === DEFAULT_NEON_MODEL) return "Gemini 4 Neon";
    return strategistModel.split("/").pop() || strategistModel;
  }, [models, strategistModel]);

  const strategistAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPortfolioBuilderCatalog()
      .then(res => {
        if (cancelled) return;
        setCatalog(res);
        const tpl = res.templates[0];
        if (tpl) {
          setSectorWeights({ ...tpl.sector_weights });
          setZoneWeights({ ...tpl.zone_weights });
          setCriteriaWeights({ ...tpl.criteria_weights });
        }
      })
      .catch(err => {
        if (!cancelled) setBannerErr(err instanceof Error ? err.message : "Impossible de charger le catalogue.");
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });
    return () => {
      cancelled = true;
      strategistAbortRef.current?.abort();
    };
  }, []);

  function toggleWizardTechFilter(id: string) {
    setWizardTechFilters(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  function buildWizardPreferencesPrefix(): string {
    const geo = WIZARD_GEO_CHOICES.find(g => g.id === wizardGeo) ?? WIZARD_GEO_CHOICES[0];
    const goal = WIZARD_GOAL_CHOICES.find(g => g.id === wizardGoal) ?? WIZARD_GOAL_CHOICES[0];
    const pocketObj = wizardPocketId !== "all" ? portfolios.find(p => p.id === wizardPocketId) : null;
    const pocketLine = pocketObj
      ? `Poche privilégiée : ${pocketObj.name} (${ACCOUNT_TYPE_LABELS[pocketObj.account_type] || pocketObj.account_type}, ID=${pocketObj.id}).`
      : "Poches : toutes mes poches existantes (en respectant les enveloppes PEA / CTO / Assurance Vie).";
    const lines = [
      `[Mes choix de cadrage]`,
      `- ${geo.directive}`,
      `- ${goal.directive}`,
      `- ${pocketLine}`,
    ];
    if (wizardGoal === "dividends" || wizardGoal === "balanced" || wizardDividendProfile !== "any_safe") {
      const divChoice = WIZARD_DIVIDEND_CHOICES.find(d => d.id === wizardDividendProfile);
      if (divChoice) lines.push(`- ${divChoice.directive}`);
    }
    for (const tf of WIZARD_TECH_CHOICES) {
      if (wizardTechFilters.includes(tf.id)) {
        lines.push(`- ${tf.directive}`);
      }
    }
    return `${lines.join("\n")}\n\n`;
  }

  function handleLaunchWizardWithChoices() {
    const prefix = buildWizardPreferencesPrefix();
    const core =
      wizardScope === "reallocate"
        ? TOTAL_REALLOCATION_PROMPT
        : "Analyse mon portefeuille actuel et mes liquidités, puis propose-moi un plan d'investissement concret et chiffré respectant exactement mes choix ci-dessus.";
    void sendStrategistPrompt(`${prefix}${core}`);
  }

  function stopStrategistChat() {
    strategistAbortRef.current?.abort();
    strategistAbortRef.current = null;
    setChatBusy(false);
  }

  async function sendStrategistPrompt(promptText: string) {
    const clean = promptText.trim();
    if (!clean || chatBusy) return;
    setBannerErr(null);
    setBannerInfo(null);
    const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: "user", content: clean };
    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setInputMsg("");
    setChatBusy(true);
    strategistAbortRef.current?.abort();
    const controller = new AbortController();
    strategistAbortRef.current = controller;
    try {
      const res = await chatPortfolioStrategist(
        {
          portfolio_id: portfolioId,
          model: strategistModel,
          messages: nextTurns.slice(-24).map(t => ({
            role: t.role,
            content: t.content.slice(0, 38000),
          })),
        },
        { signal: controller.signal },
      );
      const assistantTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: res.markdown,
        model: res.model,
        toolBadges: res.tool_badges,
      };
      setTurns(prev => [...prev, assistantTurn]);
      setQuickReplies(res.quick_replies || []);
      if (res.proposed_allocations && res.proposed_allocations.length > 0) {
        const defaultPid = portfolios[0]?.id || "";
        const simLineBySym = new Map(
          (res.simulation?.lines || []).map(ln => [ln.symbol.toUpperCase(), ln]),
        );
        setProposalRows(
          res.proposed_allocations.map(a => {
            const simLine = simLineBySym.get(a.symbol.toUpperCase());
            return {
              symbol: a.symbol,
              name: simLine?.name || a.symbol,
              sector_label: simLine?.sector || undefined,
              pocket_id: a.pocket_id || defaultPid,
              amount_eur: a.amount_eur,
              rationale: a.rationale,
              buy_zone: a.buy_zone || "Au cours actuel",
            };
          }),
        );
        setSimulation(res.simulation);
      }
      window.setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
    } catch (err) {
      if (isAbortError(err)) {
        setBannerInfo("Analyse du Grand Stratège IA interrompue.");
        return;
      }
      setBannerErr(errorMessage(err) || "Le Grand Stratège IA n'a pas pu répondre.");
    } finally {
      if (strategistAbortRef.current === controller) {
        strategistAbortRef.current = null;
      }
      setChatBusy(false);
    }
  }

  function handleTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    const { code, shiftKey } = e;
    if ((code === "Enter" || code === "NumpadEnter") && !shiftKey) {
      e.preventDefault();
      void sendStrategistPrompt(inputMsg);
    }
  }

  async function handleRunStudioGenerate() {
    setStudioBusy(true);
    setBannerErr(null);
    setBannerInfo(null);
    try {
      const cap = Math.max(200, parseFrenchNumber(capitalEur) ?? 5000);
      const parseOpt = (s: string) => parseFrenchNumber(s);
      const freqNum = Number(paymentFreq) || 0;
      const res = await generateCustomPortfolio({
        portfolio_id: portfolioId,
        expand_existing: expandExisting,
        total_capital_eur: cap,
        target_lines: targetLines,
        max_per_sector: maxPerSector,
        pea_only: peaOnly,
        exclude_held: excludeHeld,
        max_single_stock_pct: 22,
        sector_weights: sectorWeights,
        zone_weights: zoneWeights,
        criteria_weights: criteriaWeights,
        dividend_profile: dividendProfile,
        min_dividend_yield_pct: parseOpt(minYield),
        min_safety_score: parseOpt(minSafety),
        min_growth_streak_years: parseOpt(minStreak) != null ? Math.round(Number(parseOpt(minStreak))) : null,
        min_chowder_score: parseOpt(minChowder),
        max_fcf_payout_pct: parseOpt(maxPayoutFcf),
        payment_frequency: freqNum > 0 ? freqNum : null,
      });
      const defaultPid = portfolios[0]?.id || "";
      setProposalRows(
        res.lines.map(ln => ({
          symbol: ln.symbol,
          name: ln.name,
          pocket_id: ln.suggested_pocket_id || defaultPid,
          amount_eur: ln.amount_eur,
          rationale: ln.match_badges.join(" · ") || `${ln.sector_label} · ${ln.zone_label}`,
          buy_zone:
            ln.verdict === "bon_prix"
              ? "Bon prix (décoté)"
              : ln.verdict === "trop_cher"
                ? "Valorisation tendue"
                : "Prix juste",
          sector_label: ln.sector_label,
          zone_label: ln.zone_label,
          dividend_yield_pct: ln.dividend_yield_pct,
          div_safety_score: ln.div_safety_score,
          pe_ttm: ln.pe_ttm,
          mos_intrinsic_pct: ln.mos_intrinsic_pct,
        })),
      );
      if (res.before_after_simulation) {
        setSimulation(res.before_after_simulation);
      }
      if (res.warnings.length > 0) {
        setBannerInfo(res.warnings.join(" "));
      }
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : "Échec de la génération du portefeuille.");
    } finally {
      setStudioBusy(false);
    }
  }

  async function handleUpdateProposalAmount(symbol: string, nextAmount: number) {
    const cleanAmt = Math.max(0, Math.round(nextAmount));
    const updated = proposalRows.map(r => (r.symbol === symbol ? { ...r, amount_eur: cleanAmt } : r));
    setProposalRows(updated);
    const nonZero = updated.filter(r => r.amount_eur > 0);
    if (nonZero.length === 0) {
      setSimulation(null);
      return;
    }
    setSimBusy(true);
    try {
      const sim = await simulatePortfolioAllocation(
        portfolioId,
        nonZero.map(r => ({ symbol: r.symbol, pocket_id: r.pocket_id, amount_eur: r.amount_eur })),
      );
      setSimulation(sim);
    } catch (err) {
      setBannerErr(
        `Recalcul de la simulation indisponible (${errorMessage(err)}). L'aperçu précédent reste affiché.`,
      );
    } finally {
      setSimBusy(false);
    }
  }

  async function handleApplyProposal() {
    const activeLines = proposalRows.filter(r => r.amount_eur > 0);
    if (activeLines.length === 0 || applyBusy) return;
    setApplyBusy(true);
    setBannerErr(null);
    try {
      const res = await applyGeneratedPortfolio({
        mode: portfolios.length === 0 ? "new_pocket" : applyMode,
        pocket_name: newPocketName.trim() || "Portefeuille Stratège IA",
        account_type: newPocketType,
        target_pocket_id: portfolioId !== "all" ? portfolioId : portfolios[0]?.id || null,
        lines: activeLines.map(r => ({
          symbol: r.symbol,
          amount_eur: r.amount_eur,
          pocket_id: r.pocket_id || null,
        })),
      });
      setBannerInfo(
        `Allocation appliquée (${res.applied_count} lignes · ${fmtEur(res.total_debited_eur)} investis).`,
      );
      await onApplied(res.created_pocket ? res.portfolio_id : undefined);
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : "Impossible d'appliquer cette proposition.");
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleHydrateUniverse(univId: "kings" | "aristocrats_us" | "aristocrats_eu" | "all") {
    if (hydratingUniv) return;
    setHydratingUniv(univId);
    setBannerErr(null);
    try {
      const res = await hydrateDividendUniverse(univId);
      const freshCat = await fetchPortfolioBuilderCatalog();
      setCatalog(freshCat);
      setBannerInfo(
        res.queued_count > 0
          ? `${res.queued_count} titre(s) priorisés dans la file des fondamentaux (${res.seeded_count} nouveaux).`
          : "Tous les titres de cet univers disposent déjà de leurs fondamentaux.",
      );
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : "Échec de l'hydratation de l'univers.");
    } finally {
      setHydratingUniv(null);
    }
  }

  const maxCalMonth = useMemo(() => {
    if (!simulation) return 1;
    return Math.max(1, ...simulation.calendar_comparison.map(c => c.after_eur));
  }, [simulation]);

  const proposalPanel = proposalRows.length > 0 && (
    <div className={styles.proposalCard}>
      <div className={styles.cardHeader}>
        <div>
          <h3 className={styles.cardTitle}>
            <CheckCircle2 size={15} />
            Simulation Avant → Après ({proposalRows.filter(r => r.amount_eur > 0).length} lignes)
          </h3>
          <p className={styles.cardSub}>
            Ajustez librement chaque montant en euros avant d&apos;appliquer en 1 clic à vos poches.
          </p>
        </div>
        {simBusy && <LoaderCircle size={15} className={styles.spin} />}
      </div>

      {simulation && (
        <>
          <div className={styles.simKpiGrid}>
            <div className={styles.simKpiCard}>
              <span className={styles.simKpiLabel}>Dividendes Annuels</span>
              <span className={styles.simKpiVal}>
                {fmtEur(simulation.annual_dividend_before_eur)} → {fmtEur(simulation.annual_dividend_after_eur)}
              </span>
              <span className={`${styles.simKpiSub} ${styles.posText}`}>
                +{fmtEur(simulation.delta_annual_dividend_eur)}/an (+{fmtEur(simulation.delta_monthly_dividend_eur, 1)}/mois)
              </span>
            </div>
            <div className={styles.simKpiCard}>
              <span className={styles.simKpiLabel}>Rendement &amp; PER Global</span>
              <span className={styles.simKpiVal}>
                Rdt {fmtPct(simulation.yield_before_pct, 2)} → {fmtPct(simulation.yield_after_pct, 2)}
              </span>
              <span className={styles.simKpiSub}>
                PER {simulation.weighted_pe_before != null ? `${simulation.weighted_pe_before.toFixed(1)}×` : "—"} →{" "}
                {simulation.weighted_pe_after != null ? `${simulation.weighted_pe_after.toFixed(1)}×` : "—"}
              </span>
            </div>
          </div>

          <div>
            <span className={styles.simKpiLabel}>Calendrier Mensuel Avant (gris) + Gain Ajouté (vert)</span>
            <div className={styles.calBars}>
              {simulation.calendar_comparison.map(c => {
                const hBefore = Math.round((c.before_eur / maxCalMonth) * 100);
                const hAdded = Math.round((Math.max(0, c.added_eur) / maxCalMonth) * 100);
                return (
                  <div
                    key={c.month}
                    className={styles.calCol}
                    title={`${MONTH_LABELS_FR[c.month - 1]} : ${fmtEur(c.before_eur)} → ${fmtEur(c.after_eur)} (+${fmtEur(c.added_eur)})`}
                  >
                    <div className={styles.calStack} style={{ height: `${Math.max(4, hBefore + hAdded)}%` }}>
                      <div className={styles.calSegBefore} style={{ flexGrow: Math.max(1, hBefore) }} />
                      {hAdded > 0 && <div className={styles.calSegAdded} style={{ flexGrow: hAdded }} />}
                    </div>
                    <span className={styles.calLbl}>{MONTH_LABELS_FR[c.month - 1]}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      <FinanceInteractiveDataTable<EditableProposalRow>
        tableId="architect-proposal"
        rows={proposalRows}
        rowId={r => r.symbol}
        defaultSortCol="amount_eur"
        defaultSortDir="desc"
        wrapClassName={styles.tableWrap}
        tableClassName={styles.table}
        columns={[
          {
            id: "asset",
            label: "Action",
            termId: "col_asset",
            sortValue: r => r.symbol,
            renderCell: r => (
              <div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "6px", flexWrap: "wrap" }}>
                  <strong>{r.symbol}</strong>
                  {r.name && r.name.trim().toUpperCase() !== r.symbol.trim().toUpperCase() && (
                    <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--ink)" }}>
                      {r.name}
                    </span>
                  )}
                </div>
                {r.sector_label && (
                  <div style={{ fontSize: "11px", color: "var(--ink-muted)" }}>{r.sector_label}</div>
                )}
              </div>
            ),
          },
          {
            id: "amount_eur",
            label: "Montant (€)",
            termId: "col_amount_eur",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: r => r.amount_eur,
            renderCell: r => (
              <input
                type="number"
                min={0}
                step={100}
                className={styles.amtInput}
                aria-label={`Montant ${r.symbol}`}
                value={r.amount_eur}
                onChange={ev => void handleUpdateProposalAmount(r.symbol, Number(ev.target.value))}
              />
            ),
          },
          {
            id: "buy_zone",
            label: "Zone & Thèse",
            termId: "col_price_verdict",
            sortValue: r => r.buy_zone,
            renderCell: r => (
              <div style={{ maxWidth: "230px" }}>
                <span className={styles.badge}>{r.buy_zone}</span>
                {r.rationale && (
                  <div style={{ fontSize: "11px", color: "var(--ink-muted)", marginTop: "2px" }}>
                    {r.rationale}
                  </div>
                )}
              </div>
            ),
          },
          {
            id: "links",
            label: "Fiche",
            termId: "col_actions",
            sortable: false,
            renderCell: r => (
              <div style={{ display: "inline-flex", gap: "4px" }}>
                <button
                  type="button"
                  className={styles.wBtn}
                  title="Ouvrir les fondamentaux"
                  onClick={() => void onOpenStock(r.symbol, r.name, "fundamentals")}
                >
                  <FileText size={12} />
                </button>
                <button
                  type="button"
                  className={styles.wBtn}
                  title="Ouvrir le graphique"
                  onClick={() => void onOpenStock(r.symbol, r.name, "chart_tech")}
                >
                  <LineChart size={12} />
                </button>
              </div>
            ),
          },
        ]}
      />

      <div className={styles.applyBox}>
        {portfolios.length > 0 && (
          <select
            className={styles.select}
            value={applyMode}
            onChange={e => setApplyMode(e.target.value as "existing_pockets" | "new_pocket")}
            aria-label="Destination de l'allocation"
          >
            <option value="existing_pockets">Renforcer mes poches existantes</option>
            <option value="new_pocket">Créer une nouvelle poche dédiée</option>
          </select>
        )}
        {(portfolios.length === 0 || applyMode === "new_pocket") && (
          <>
            <input
              type="text"
              className={styles.input}
              value={newPocketName}
              onChange={e => setNewPocketName(e.target.value)}
              placeholder="Nom de la nouvelle poche"
            />
            <select
              className={styles.select}
              value={newPocketType}
              onChange={e => setNewPocketType(e.target.value as PortfolioAccountType)}
            >
              <option value="pea">PEA</option>
              <option value="cto">CTO</option>
              <option value="av">Assurance Vie</option>
              <option value="per">PER</option>
            </select>
          </>
        )}
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={applyBusy}
          onClick={() => void handleApplyProposal()}
        >
          {applyBusy ? <LoaderCircle size={14} className={styles.spin} /> : <FolderPlus size={14} />}
          Appliquer au portefeuille
        </button>
        {mode === "studio" && (
          <button
            type="button"
            className={styles.btn}
            disabled={isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            onClick={() => {
              const summaryTxt = proposalRows
                .filter(r => r.amount_eur > 0)
                .map(r => `${r.symbol} (${r.amount_eur} €)`)
                .join(", ");
              setMode("wizard");
              void sendStrategistPrompt(
                `Donne-moi ton avis critique d'investisseur-trader (valorisation VI, Sûreté V2, paliers d'achat techniques) sur cette sélection : ${summaryTxt}.`,
              );
            }}
          >
            <MessageSquarePlus size={14} />
            Critiquer avec le Stratège IA
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className={styles.root}>
      <div className={styles.modeBar}>
        <div className={styles.modeTabs} role="tablist" aria-label="Modes de l'Architecte de Portefeuille">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "wizard"}
            className={`${styles.modeBtn} ${mode === "wizard" ? styles.modeBtnActive : ""}`}
            onClick={() => setMode("wizard")}
          >
            <Sparkles size={14} />
            Wizard &amp; Stratège IA
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "studio"}
            className={`${styles.modeBtn} ${mode === "studio" ? styles.modeBtnActive : ""}`}
            onClick={() => setMode("studio")}
          >
            <SlidersHorizontal size={14} />
            Atelier Dividendes, Domaines % &amp; Critères
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "quant"}
            className={`${styles.modeBtn} ${mode === "quant" ? styles.modeBtnActive : ""}`}
            onClick={() => setMode("quant")}
          >
            <Scale size={14} />
            Optimisation Quant (6 méthodes)
          </button>
        </div>

        <div className={styles.modelBar}>
          <button
            type="button"
            className={styles.modelBtn}
            onClick={() => setModelPickerOpen(true)}
            title="Choisir le modèle IA du Grand Stratège (Gemini 4 Neon par défaut)"
          >
            <Bot size={14} />
            <span>Modèle : {activeModelLabel}</span>
          </button>
          {turns.length > 0 && mode === "wizard" && (
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setTurns([]);
                setQuickReplies([]);
              }}
            >
              <RotateCcw size={13} />
              Nouvel entretien
            </button>
          )}
        </div>
      </div>

      {bannerErr && <div className={styles.bannerErr}>{bannerErr}</div>}
      {bannerInfo && <div className={styles.bannerInfo}>{bannerInfo}</div>}

      {mode === "wizard" && (
        <div className={proposalRows.length > 0 && !chatExpanded ? styles.wizardSplit : styles.wizardSingle}>
          <div className={styles.chatCard}>
            <div className={styles.cardHeader}>
              <div>
                <h3 className={styles.cardTitle}>
                  <Compass size={16} />
                  Salon du Grand Stratège (Buffett · Lynch · Graham · Trader Pro)
                </h3>
                <p className={styles.cardSub}>
                  Connecté en direct à votre portefeuille ({holdings.length} lignes · {fmtEur(totalCashEur)} de cash),
                  au Screener fondamental/technique, aux Valeurs Intrinsèques et au Score de Sûreté V2.
                </p>
              </div>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={chatBusy || isOffline}
                  title={
                    isOffline
                      ? OFFLINE_DISABLED_REASON
                      : "Demander une refonte complète (ventes, allègements, conservations et réemploi sur tout le portefeuille)"
                  }
                  onClick={() => void sendStrategistPrompt(`${buildWizardPreferencesPrefix()}${TOTAL_REALLOCATION_PROMPT}`)}
                >
                  <RefreshCw size={13} />
                  Réallocation totale PF
                </button>
                {proposalRows.length > 0 && (
                  <button
                    type="button"
                    className={styles.btn}
                    onClick={() => setChatExpanded(v => !v)}
                    title={chatExpanded ? "Réafficher la simulation côte à côte" : "Agrandir le chat sur toute la largeur"}
                  >
                    {chatExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                    {chatExpanded ? "Vue côte à côte" : "Agrandir le chat"}
                  </button>
                )}
              </div>
            </div>

            {isOffline && (
              <div className={styles.bannerInfo} role="status">
                <div>
                  <strong>Mode Hors-Ligne actif :</strong> le tchat du Stratège IA nécessite un modèle distant, mais les deux moteurs locaux sont 100 % disponibles hors-ligne sur votre entrepôt SQLite :
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <button type="button" className={styles.btn} onClick={() => setMode("studio")}>
                    <SlidersHorizontal size={13} /> Ouvrir l&apos;Atelier Dividendes &amp; Critères
                  </button>
                  <button type="button" className={styles.btn} onClick={() => setMode("quant")}>
                    <Scale size={13} /> Ouvrir l&apos;Optimisation Quant (6 méthodes)
                  </button>
                </div>
              </div>
            )}

            {turns.length === 0 ? (
              <div className={styles.wizardIntroStack}>
                <div className={styles.wizardChoicesCard}>
                  <div className={styles.wizardChoiceGroup}>
                    <span className={styles.wizardChoiceLabel}>1. Zone géographique</span>
                    <div className={styles.wizardChoicePills}>
                      {WIZARD_GEO_CHOICES.map(g => (
                        <button
                          key={g.id}
                          type="button"
                          className={`${styles.choicePill} ${wizardGeo === g.id ? styles.choicePillActive : ""}`}
                          onClick={() => setWizardGeo(g.id)}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {portfolios.length > 0 && (
                    <div className={styles.wizardChoiceGroup}>
                      <span className={styles.wizardChoiceLabel}>2. Poche privilégiée</span>
                      <div className={styles.wizardChoicePills}>
                        <button
                          type="button"
                          className={`${styles.choicePill} ${wizardPocketId === "all" ? styles.choicePillActive : ""}`}
                          onClick={() => setWizardPocketId("all")}
                        >
                          Toutes mes poches
                        </button>
                        {portfolios.map(p => (
                          <button
                            key={p.id}
                            type="button"
                            className={`${styles.choicePill} ${wizardPocketId === p.id ? styles.choicePillActive : ""}`}
                            onClick={() => setWizardPocketId(p.id)}
                          >
                            {p.name} ({ACCOUNT_TYPE_LABELS[p.account_type] || p.account_type})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className={styles.wizardChoiceGroup}>
                    <span className={styles.wizardChoiceLabel}>3. Objectif &amp; profil dividendes</span>
                    <div className={styles.wizardChoicePills}>
                      {WIZARD_GOAL_CHOICES.map(g => (
                        <button
                          key={g.id}
                          type="button"
                          className={`${styles.choicePill} ${wizardGoal === g.id ? styles.choicePillActive : ""}`}
                          onClick={() => setWizardGoal(g.id)}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                    {(wizardGoal === "dividends" || wizardGoal === "balanced") && (
                      <div className={styles.wizardChoicePills} style={{ marginTop: 4 }}>
                        {WIZARD_DIVIDEND_CHOICES.map(d => (
                          <button
                            key={d.id}
                            type="button"
                            className={`${styles.choicePill} ${wizardDividendProfile === d.id ? styles.choicePillActive : ""}`}
                            onClick={() => setWizardDividendProfile(d.id)}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className={styles.wizardChoiceGroup}>
                    <span className={styles.wizardChoiceLabel}>4. Critères techniques &amp; portée</span>
                    <div className={styles.wizardChoicePills}>
                      {WIZARD_TECH_CHOICES.map(tf => (
                        <button
                          key={tf.id}
                          type="button"
                          className={`${styles.choicePill} ${wizardTechFilters.includes(tf.id) ? styles.choicePillActive : ""}`}
                          onClick={() => toggleWizardTechFilter(tf.id)}
                        >
                          {tf.label}
                        </button>
                      ))}
                    </div>
                    <div className={styles.wizardChoicePills} style={{ marginTop: 4 }}>
                      {WIZARD_SCOPE_CHOICES.map(sc => (
                        <button
                          key={sc.id}
                          type="button"
                          className={`${styles.choicePill} ${wizardScope === sc.id ? styles.choicePillActive : ""}`}
                          onClick={() => setWizardScope(sc.id)}
                        >
                          {sc.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        disabled={chatBusy || isOffline}
                        title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                        onClick={handleLaunchWizardWithChoices}
                        style={{ marginLeft: "auto" }}
                      >
                        <Sparkles size={14} />
                        Lancer avec ces choix
                      </button>
                    </div>
                  </div>
                </div>

                <div className={styles.starterGrid}>
                  {STARTER_PROMPTS.map((st, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className={styles.starterBtn}
                      disabled={chatBusy || isOffline}
                      title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                      onClick={() => void sendStrategistPrompt(`${buildWizardPreferencesPrefix()}${st.prompt}`)}
                    >
                      <span className={styles.starterTitle}>
                        <Sparkles size={13} />
                        {st.title}
                      </span>
                      <span className={styles.starterDesc}>{st.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className={`${styles.messagesArea} ${chatExpanded ? styles.messagesAreaExpanded : ""}`}>
                {turns.map(t => (
                  <div
                    key={t.id}
                    className={`${styles.msgBubble} ${t.role === "user" ? styles.msgUser : styles.msgAssistant}`}
                  >
                    <div className={styles.msgMeta}>
                      <span>{t.role === "user" ? "Vous" : `Grand Stratège (${t.model || activeModelLabel})`}</span>
                      {(t.toolBadges || []).map((b, bi) => (
                        <span key={bi} className={styles.toolBadge}>
                          {b}
                        </span>
                      ))}
                    </div>
                    {t.role === "assistant" ? renderMarkdownBlocks(t.content) : <p style={{ margin: 0 }}>{t.content}</p>}
                  </div>
                ))}
                {chatBusy && (
                  <div className={`${styles.msgBubble} ${styles.msgAssistant}`}>
                    <div className={styles.msgMeta}>
                      <LoaderCircle size={14} className={styles.spin} />
                      <span>Consultation du Screener, des Dossiers VI et calcul d&apos;allocation en cours…</span>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}

            {quickReplies.length > 0 && !chatBusy && (
              <div className={styles.quickRepliesRow}>
                {quickReplies.map((qr, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={styles.quickChip}
                    disabled={isOffline}
                    title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                    onClick={() => void sendStrategistPrompt(qr.prompt)}
                  >
                    {qr.label}
                  </button>
                ))}
              </div>
            )}

            <div className={styles.composerRow}>
              <textarea
                className={styles.textarea}
                placeholder={
                  isOffline
                    ? OFFLINE_DISABLED_REASON
                    : "Discutez librement : « Pourquoi pas d'Air Liquide ? », « Remplace X par Y », « Version 100 % PEA »…"
                }
                value={inputMsg}
                disabled={isOffline}
                onChange={e => setInputMsg(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
              />
              {chatBusy ? (
                <button
                  type="button"
                  className={styles.btn}
                  onClick={stopStrategistChat}
                  aria-label="Interrompre l'analyse du Grand Stratège IA"
                >
                  <Square size={14} />
                  Interrompre
                </button>
              ) : (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={!inputMsg.trim() || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => void sendStrategistPrompt(inputMsg)}
                >
                  <Send size={15} />
                  Envoyer
                </button>
              )}
            </div>
          </div>

          {proposalPanel}
        </div>
      )}

      {mode === "studio" && (
        <div className={proposalRows.length > 0 ? styles.wizardSplit : styles.wizardSingle}>
          <div className={styles.studioCard}>
            <div className={styles.cardHeader}>
              <div>
                <h3 className={styles.cardTitle}>
                  <Coins size={16} />
                  Atelier Complet : Agrandissement, Univers Dividendes, Domaines % &amp; Zones %
                </h3>
                <p className={styles.cardSub}>
                  Réunit l&apos;intégralité des filtres Dividendes (Kings, Aristocrats, Sûreté V2, Chowder) et le générateur multicritère.
                </p>
              </div>
              {loadingCatalog && <LoaderCircle size={15} className={styles.spin} />}
            </div>

            {catalog && (
              <>
                <div className={styles.profilePills}>
                  {catalog.templates.map(tpl => (
                    <button
                      key={tpl.id}
                      type="button"
                      className={styles.pillBtn}
                      onClick={() => {
                        setTargetLines(tpl.target_lines);
                        setPeaOnly(tpl.pea_only);
                        setSectorWeights({ ...tpl.sector_weights });
                        setZoneWeights({ ...tpl.zone_weights });
                        setCriteriaWeights({ ...tpl.criteria_weights });
                      }}
                    >
                      {tpl.name}
                    </button>
                  ))}
                </div>

                <div className={styles.fieldRow}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Mode portefeuille</span>
                    <select
                      className={styles.select}
                      value={expandExisting ? "expand" : "scratch"}
                      onChange={e => setExpandExisting(e.target.value === "expand")}
                    >
                      <option value="expand">Agrandir / équilibrer mon portefeuille</option>
                      <option value="scratch">Construire de zéro</option>
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Budget à placer (€)</span>
                    <input
                      type="number"
                      min={200}
                      step={500}
                      className={styles.input}
                      value={capitalEur}
                      onChange={e => setCapitalEur(e.target.value)}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Nb lignes</span>
                    <input
                      type="number"
                      min={2}
                      max={30}
                      className={styles.input}
                      value={targetLines}
                      onChange={e => setTargetLines(Number(e.target.value) || 8)}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Max / domaine</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      className={styles.input}
                      value={maxPerSector}
                      onChange={e => setMaxPerSector(Number(e.target.value) || 0)}
                    />
                  </label>
                  <label className={styles.field} style={{ flexDirection: "row", alignItems: "center", gap: "6px" }}>
                    <input type="checkbox" checked={peaOnly} onChange={e => setPeaOnly(e.target.checked)} />
                    <span className={styles.fieldLabel}>PEA uniquement</span>
                  </label>
                  <label className={styles.field} style={{ flexDirection: "row", alignItems: "center", gap: "6px" }}>
                    <input type="checkbox" checked={excludeHeld} onChange={e => setExcludeHeld(e.target.checked)} />
                    <span className={styles.fieldLabel}>Exclure déjà détenus</span>
                  </label>
                </div>

                {/* Section Dividendes Kings / Aristocrats / Sûreté V2 */}
                <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "10px" }}>
                  <div className={styles.cardHeader} style={{ marginBottom: "8px" }}>
                    <span className={styles.cardTitle} style={{ fontSize: "13px" }}>
                      <Crown size={14} />
                      Profils &amp; Filtres Dividendes (Kings · Aristocrats · Sûreté V2)
                    </span>
                    <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
                      {(catalog.dividend_universes || []).map(u =>
                        u.missing_count > 0 &&
                        (u.id === "kings" || u.id === "aristocrats_us" || u.id === "aristocrats_eu") ? (
                          <button
                            key={u.id}
                            type="button"
                            className={styles.wBtn}
                            disabled={hydratingUniv !== null || isOffline}
                            onClick={() =>
                              void handleHydrateUniverse(
                                u.id as "kings" | "aristocrats_us" | "aristocrats_eu",
                              )
                            }
                            title={isOffline ? OFFLINE_DISABLED_REASON : `${u.cached_with_fundamentals}/${u.total} fiches chargées`}
                          >
                            {hydratingUniv === u.id ? (
                              <LoaderCircle size={11} className={styles.spin} />
                            ) : (
                              <Download size={11} />
                            )}{" "}
                            Hydrater {u.label} ({u.cached_with_fundamentals}/{u.total})
                          </button>
                        ) : null,
                      )}
                    </div>
                  </div>

                  <div className={styles.profilePills} style={{ marginBottom: "8px" }}>
                    {(catalog.dividend_profiles || []).map(dp => (
                      <button
                        key={dp.id || "all"}
                        type="button"
                        className={`${styles.pillBtn} ${dividendProfile === dp.id ? styles.pillBtnActive : ""}`}
                        onClick={() => setDividendProfile(dp.id)}
                        title={dp.description}
                      >
                        {dp.id === "kings" ? <Crown size={11} /> : dp.id === "aristocrats" ? <Award size={11} /> : null}{" "}
                        {dp.label}
                      </button>
                    ))}
                  </div>

                  <div className={styles.fieldRow}>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Rdt min (%)</span>
                      <input
                        type="text"
                        placeholder="Ex. 3.0"
                        className={styles.input}
                        value={minYield}
                        onChange={e => setMinYield(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>
                        <FinanceMetricLabel termKey="div_safety_score" label="Sûreté V2 min" />
                      </span>
                      <input
                        type="text"
                        placeholder="Ex. 70"
                        className={styles.input}
                        value={minSafety}
                        onChange={e => setMinSafety(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Série min (ans)</span>
                      <input
                        type="text"
                        placeholder="Ex. 10"
                        className={styles.input}
                        value={minStreak}
                        onChange={e => setMinStreak(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Chowder min</span>
                      <input
                        type="text"
                        placeholder="Ex. 12"
                        className={styles.input}
                        value={minChowder}
                        onChange={e => setMinChowder(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Payout FCF max (%)</span>
                      <input
                        type="text"
                        placeholder="Ex. 75"
                        className={styles.input}
                        value={maxPayoutFcf}
                        onChange={e => setMaxPayoutFcf(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Fréquence</span>
                      <select className={styles.select} value={paymentFreq} onChange={e => setPaymentFreq(e.target.value)}>
                        <option value="0">Toutes</option>
                        <option value="12">Mensuel (12×/an)</option>
                        <option value="4">Trimestriel (4×/an)</option>
                        <option value="2">Semestriel (2×/an)</option>
                        <option value="1">Annuel (1×/an)</option>
                      </select>
                    </label>
                  </div>
                </div>

                {/* Pondération des Critères */}
                <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "10px" }}>
                  <span className={styles.cardTitle} style={{ fontSize: "13px", marginBottom: "8px", display: "flex" }}>
                    <ShieldCheck size={14} />
                    Critères Fondamentaux, Valorisation, MOAT &amp; Timing
                  </span>
                  <div className={styles.critGrid}>
                    {catalog.criteria.map(c => {
                      const curW = criteriaWeights[c.id] ?? 0;
                      return (
                        <div key={c.id} className={styles.critRow} title={c.description}>
                          <span>{c.label}</span>
                          <div className={styles.weightGroup}>
                            {[0, 1, 2, 3].map(w => (
                              <button
                                key={w}
                                type="button"
                                className={`${styles.wBtn} ${curW === w ? styles.wBtnActive : ""}`}
                                onClick={() => setCriteriaWeights(prev => ({ ...prev, [c.id]: w }))}
                              >
                                {w === 0 ? "Off" : `${w}×`}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Domaines % et Zones % */}
                <div className={styles.studioGrid} style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "10px" }}>
                  <div>
                    <div className={styles.cardHeader} style={{ marginBottom: "6px" }}>
                      <span className={styles.fieldLabel}>% Cible par Domaine (vs Actuel)</span>
                      <button
                        type="button"
                        className={styles.wBtn}
                        onClick={() => setSectorWeights(prev => rebalancePercentageMap(prev))}
                      >
                        Normaliser 100 %
                      </button>
                    </div>
                    <div className={styles.sliderList}>
                      {catalog.sectors.map(s => {
                        const val = sectorWeights[s.id] ?? 0;
                        return (
                          <div key={s.id} className={styles.sliderRow}>
                            <span title={`${s.available_count} actions éligibles`}>{s.label}</span>
                            <input
                              type="range"
                              min={0}
                              max={60}
                              step={1}
                              value={val}
                              onChange={e => setSectorWeights(prev => ({ ...prev, [s.id]: Number(e.target.value) }))}
                            />
                            <span style={{ textAlign: "right" }}>
                              <strong>{val.toFixed(0)}%</strong>{" "}
                              {s.current_pct != null && s.current_pct > 0 ? (
                                <span style={{ color: "var(--ink-muted)", fontSize: "10.5px" }}>
                                  (act. {s.current_pct.toFixed(0)}%)
                                </span>
                              ) : null}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className={styles.cardHeader} style={{ marginBottom: "6px" }}>
                      <span className={styles.fieldLabel}>% Cible par Zone Géographique</span>
                      <button
                        type="button"
                        className={styles.wBtn}
                        onClick={() => setZoneWeights(prev => rebalancePercentageMap(prev))}
                      >
                        Normaliser 100 %
                      </button>
                    </div>
                    <div className={styles.sliderList}>
                      {catalog.zones.map(z => {
                        const val = zoneWeights[z.id] ?? 0;
                        return (
                          <div key={z.id} className={styles.sliderRow}>
                            <span title={`${z.available_count} actions éligibles`}>{z.label}</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={2}
                              value={val}
                              onChange={e => setZoneWeights(prev => ({ ...prev, [z.id]: Number(e.target.value) }))}
                            />
                            <span style={{ textAlign: "right" }}>
                              <strong>{val.toFixed(0)}%</strong>{" "}
                              {z.current_pct != null && z.current_pct > 0 ? (
                                <span style={{ color: "var(--ink-muted)", fontSize: "10.5px" }}>
                                  (act. {z.current_pct.toFixed(0)}%)
                                </span>
                              ) : null}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={studioBusy}
                    onClick={() => void handleRunStudioGenerate()}
                  >
                    {studioBusy ? <LoaderCircle size={15} className={styles.spin} /> : <Compass size={15} />}
                    {expandExisting ? "Agrandir & Simuler Avant → Après" : "Générer le portefeuille sur mesure"}
                  </button>
                </div>
              </>
            )}
          </div>

          {proposalPanel}
        </div>
      )}

      {mode === "quant" && <FinancePortfolioOptimizer portfolioId={portfolioId} holdings={holdings} />}

      {modelPickerOpen && (
        <ModelModal
          currentModel={strategistModel}
          models={models}
          onSelectModel={mid => {
            setStrategistModel(mid);
            setModelPickerOpen(false);
          }}
          onClose={() => setModelPickerOpen(false)}
          onRefreshModels={onRefreshModels}
        />
      )}
    </div>
  );
}
