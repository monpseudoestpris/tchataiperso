"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { sanitizeSafeVideoEmbedUrl } from "@/lib/url-safety";
import { StudioFullscreenButton, useModalEscape, useStudioFullscreen } from "@/components/studio-modal-controls";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CircleAlert,
  Compass,
  Download,
  Film,
  Globe2,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Menu,
  Newspaper,
  Palette,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  BlogThemeCategoryPicker,
  FALLBACK_BLOG_THEME_CATEGORIES,
} from "./blog-theme-category-picker";
import { BlogDesignStudio } from "./blog-design-studio";
import { BlogEditorialReader } from "./blog-editorial-reader";
import editorialStyles from "./blog-editorial.module.css";
import {
  BLOG_ACCENTS,
  BLOG_PRESETS,
  BLOG_SURFACES,
  DEFAULT_BLOG_DESIGN,
  applyPresetToDesign,
  resolveAccentHex,
  resolveBlogDesign,
  type ResolvedBlogDesign,
} from "@/lib/blog-design";
import {
  createBlog,
  deleteBlog,
  deleteBlogPost,
  errorMessage,
  fetchBlog,
  fetchBlogs,
  fetchBlogThemeCategories,
  improveBlogPrompt,
  isAbortError,
  refreshBlog,
  searchBlogImages,
  searchBlogVideos,
  updateBlog,
  updateBlogPostCards,
  type Blog,
  type BlogCard,
  type BlogPost,
  type BlogThemeCategoryDef,
  type SearxngImageResult,
  type SearxngVideoResult,
} from "@/lib/api";

type BlogModalProps = {
  onClose: () => void;
  initialPrompt?: string;
  initialBlogId?: string | null;
};

export type BlogCategoryDef = {
  id: string;
  label: string;
  emoji: string;
  tag: string;
  description: string;
};

export const BLOG_CATEGORIES: BlogCategoryDef[] = [
  {
    id: "news",
    label: "Actualités & Veille",
    emoji: "📰",
    tag: "Actualité",
    description: "Dernières actualités, annonces récentes et veille internationale",
  },
  {
    id: "facts",
    label: "Faits & Culture G",
    emoji: "🧠",
    tag: "💡 Le saviez-vous ?",
    description: "Anecdotes insolites, curiosités scientifiques et savoirs vérifiés",
  },
  {
    id: "images",
    label: "Galerie & Visuels",
    emoji: "🖼️",
    tag: "🖼️ Galerie visuelle",
    description: "Images documentées et photographies avec explications détaillées",
  },
  {
    id: "videos",
    label: "Vidéos documentaires",
    emoji: "🎬",
    tag: "🎬 Vidéo",
    description: "Vidéos, reportages et tutoriels avec lecteur intégré et lien direct",
  },
  {
    id: "tips",
    label: "Astuces & Guides",
    emoji: "⚡",
    tag: "⚡ Astuce pratique",
    description: "Conseils pratiques, fiches réflexes, étapes et méthodes actionnables",
  },
  {
    id: "stats",
    label: "Chiffres & Records",
    emoji: "📊",
    tag: "📊 Chiffre clé",
    description: "Statistiques marquantes, pourcentages clés et données percutantes",
  },
  {
    id: "quotes",
    label: "Citations & Pensées",
    emoji: "💬",
    tag: "💬 Citation marquante",
    description: "Grandes citations inspirantes avec leur contexte historique",
  },
  {
    id: "concepts",
    label: "Décryptage de notions",
    emoji: "🔬",
    tag: "🔬 Décryptage",
    description: "Vulgarisation didactique et analogies simples de concepts clés",
  },
];

const SUGGESTIONS = [
  {
    topic: "Sorties cinéma de la semaine, critiques films et nouvelles séries en streaming",
    label: "Cinéma & Séries",
    icon: "🎬",
    topicCategory: "cinema_series",
    categories: ["news", "facts", "videos"],
  },
  {
    topic: "Tests des dernières sorties jeux vidéo PC/consoles, notes et annonces studios",
    label: "Jeux Vidéo & Esport",
    icon: "🎮",
    topicCategory: "gaming",
    categories: ["news", "tips", "videos"],
  },
  {
    topic: "Point marchés boursiers, CAC 40, S&P 500, banques centrales et résultats d'entreprises",
    label: "Finance & Bourse",
    icon: "📈",
    topicCategory: "finance_markets",
    categories: ["news", "stats", "concepts"],
  },
  {
    topic: "Les dernières actualités et avancées en intelligence artificielle et modèles LLM",
    label: "Actualités IA & LLM",
    icon: "🤖",
    topicCategory: "ai_data",
    categories: ["news", "tips", "stats"],
  },
  {
    topic: "Exploration spatiale, télescopes, nébuleuses et découvertes scientifiques",
    label: "Sciences & Espace",
    icon: "🚀",
    topicCategory: "science_space",
    categories: ["images", "facts", "news"],
  },
  {
    topic: "Cybersécurité, failles critiques CVE, open-source et architecture logicielle",
    label: "Cyber & Open Source",
    icon: "🛡️",
    topicCategory: "dev_cyber_cloud",
    categories: ["news", "tips", "concepts"],
  },
  {
    topic: "Résultats sportifs, Ligue des Champions, Formule 1, Tennis et grands événements",
    label: "Sport & Compétitions",
    icon: "🏆",
    topicCategory: "sports",
    categories: ["news", "stats", "facts"],
  },
];

function formatBlogDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateStr;
  }
}

function relativeTime(dateStr: string): string {
  try {
    const diff = (Date.now() - new Date(dateStr).getTime()) / 1000;
    if (diff < 60) return "À l'instant";
    if (diff < 3600) return `Il y a ${Math.max(1, Math.floor(diff / 60))} min`;
    if (diff < 86400) return `Il y a ${Math.floor(diff / 3600)} h`;
    return formatBlogDate(dateStr);
  } catch {
    return dateStr;
  }
}

function formatMarkdownFromPost(post: BlogPost): string {
  if (post.cards && post.cards.length > 0) {
    const lines = [`# ${post.title}\n`, `> ${post.summary}\n`];
    for (const c of post.cards) {
      const catMeta = BLOG_CATEGORIES.find(cat => cat.id === c.category);
      const catLabel = catMeta ? `${catMeta.emoji} ${catMeta.label}` : c.category || "Actualité";
      const imgLine = c.image_url ? `\n![${c.title}](${c.image_url})\n` : "";
      const videoLine = c.video_url ? `\n[🎬 Voir la vidéo en ligne](${c.video_url})\n` : "";
      lines.push(
        `### [${c.title}](${c.url})\n` +
        `*Source : ${c.source_name} | Type : ${catLabel} | Thématique : ${c.tag}*${imgLine}${videoLine}\n\n` +
        `${c.text}\n`
      );
    }
    return lines.join("\n");
  }
  return post.content;
}

export type BlogThemeDef = {
  id: string;
  name: string;
  emoji: string;
  primary: string;
  secondary: string;
  bgLight: string;
  border: string;
  accentText: string;
};

export const BLOG_THEMES: BlogThemeDef[] = [
  { id: "sunset", name: "Coucher de Soleil", emoji: "🌅", primary: "#f97316", secondary: "#ea580c", bgLight: "#fff7ed", border: "#fed7aa", accentText: "#c2410c" },
  { id: "cyber", name: "Cyber Nuit", emoji: "🌌", primary: "#818cf8", secondary: "#6366f1", bgLight: "#0b0f19", border: "#3730a3", accentText: "#a5b4fc" },
  { id: "emerald", name: "Forêt d'Émeraude", emoji: "🌲", primary: "#10b981", secondary: "#047857", bgLight: "#ecfdf5", border: "#a7f3d0", accentText: "#065f46" },
  { id: "synthwave", name: "Synthwave 80s", emoji: "🔮", primary: "#f472b6", secondary: "#d946ef", bgLight: "#130924", border: "#86198f", accentText: "#f0abfc" },
  { id: "ocean", name: "Océan Profond", emoji: "🌊", primary: "#0284c7", secondary: "#0369a1", bgLight: "#f0f9ff", border: "#bae6fd", accentText: "#075985" },
  { id: "ruby", name: "Rubis Impérial", emoji: "🍷", primary: "#e11d48", secondary: "#be123c", bgLight: "#fff1f2", border: "#fecdd3", accentText: "#9f1239" },
  { id: "mocha", name: "Café Mocha", emoji: "☕", primary: "#854d0e", secondary: "#713f12", bgLight: "#fdf8f0", border: "#ddc7b2", accentText: "#543007" },
  { id: "sakura", name: "Cerisier Sakura", emoji: "🌸", primary: "#ec4899", secondary: "#db2777", bgLight: "#fdf2f8", border: "#fbcfe8", accentText: "#9d174d" },
  { id: "matrix", name: "Vert Matrix", emoji: "⚡", primary: "#22c55e", secondary: "#16a34a", bgLight: "#05140b", border: "#15803d", accentText: "#86efac" },
  { id: "nordic", name: "Glace Nordique", emoji: "🧊", primary: "#06b6d4", secondary: "#0891b2", bgLight: "#ecfeff", border: "#a5f3fc", accentText: "#155e75" },
  { id: "terracotta", name: "Dune & Terracotta", emoji: "🏜️", primary: "#c2410c", secondary: "#9a3412", bgLight: "#ffedd5", border: "#fed7aa", accentText: "#7c2d12" },
  { id: "plum", name: "Prune Royale", emoji: "🍇", primary: "#9333ea", secondary: "#7e22ce", bgLight: "#faf5ff", border: "#e9d5ff", accentText: "#581c87" },
  { id: "mint", name: "Menthe & Sauge", emoji: "🍃", primary: "#14b8a6", secondary: "#0f766e", bgLight: "#f0fdfa", border: "#99f6e4", accentText: "#115e59" },
  { id: "slate", name: "Ardoise Moderne", emoji: "🏙️", primary: "#94a3b8", secondary: "#64748b", bgLight: "#0f172a", border: "#475569", accentText: "#cbd5e1" },
  { id: "gold", name: "Or Solaire", emoji: "☀️", primary: "#eab308", secondary: "#ca8a04", bgLight: "#fefce8", border: "#fef08a", accentText: "#854d0e" },
  { id: "volcano", name: "Braise Volcanique", emoji: "🌋", primary: "#ef4444", secondary: "#dc2626", bgLight: "#fef2f2", border: "#fecaca", accentText: "#991b1b" },
  { id: "peacock", name: "Paon Turquoise", emoji: "🦚", primary: "#0d9488", secondary: "#115e59", bgLight: "#e6fffa", border: "#81e6d9", accentText: "#134e4a" },
  { id: "aurora", name: "Aurore Boréale", emoji: "✨", primary: "#3b82f6", secondary: "#8b5cf6", bgLight: "#eff6ff", border: "#bfdbfe", accentText: "#1d4ed8" },
  { id: "berry", name: "Baies Sauvages", emoji: "🍓", primary: "#f43f5e", secondary: "#be123c", bgLight: "#fff1f2", border: "#fda4af", accentText: "#881337" },
  { id: "caramel", name: "Caramel Brûlé", emoji: "🍫", primary: "#b45309", secondary: "#78350f", bgLight: "#fffbeb", border: "#fde68a", accentText: "#78350f" },
  { id: "steel", name: "Acier & Platine", emoji: "🪙", primary: "#64748b", secondary: "#475569", bgLight: "#f1f5f9", border: "#cbd5e1", accentText: "#0f172a" },
];

export function BlogModal({ onClose, initialPrompt = "", initialBlogId = null }: BlogModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
  const { isOffline } = useOfflineMode();
  const [blogs, setBlogs] = useState<Blog[]>([]);
  const [selectedBlogId, setSelectedBlogId] = useState<string | null>(null);
  const [activeBlog, setActiveBlog] = useState<Blog | null>(null);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [blogLoading, setBlogLoading] = useState(false);
  const [busy, setBusy] = useState<"" | "create" | "refresh" | "update" | "delete">("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  // Creation form state
  const [isCreating, setIsCreating] = useState(false);
  const [createPrompt, setCreatePrompt] = useState(initialPrompt);
  const [previousPromptBeforeImprove, setPreviousPromptBeforeImprove] = useState<string | null>(null);
  const [improvingPrompt, setImprovingPrompt] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [createDesignPreset, setCreateDesignPreset] = useState("grand_quotidien");
  const [createTopicCategory, setCreateTopicCategory] = useState("general");
  const [createCategories, setCreateCategories] = useState<string[]>(["news", "facts"]);
  const [themeCategoriesCatalog, setThemeCategoriesCatalog] = useState<BlogThemeCategoryDef[]>(
    FALLBACK_BLOG_THEME_CATEGORIES,
  );

  // Category filter state for reader
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Edit categories & theme category inline
  const [editingCategories, setEditingCategories] = useState(false);
  const [categoriesDraft, setCategoriesDraft] = useState<string[]>([]);
  const [topicCategoryDraft, setTopicCategoryDraft] = useState<string>("general");
  const [promptDraft, setPromptDraft] = useState<string>("");
  const [improvingDraftPrompt, setImprovingDraftPrompt] = useState(false);

  // Atelier Design state (live preview + DB persistence)
  const [designStudioOpen, setDesignStudioOpen] = useState(false);
  const [designDraft, setDesignDraft] = useState<ResolvedBlogDesign>(DEFAULT_BLOG_DESIGN);
  const [designDirty, setDesignDirty] = useState(false);
  const [savingDesign, setSavingDesign] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Edit title modal / inline
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Search filter
  const [filterQuery, setFilterQuery] = useState("");

  // Copy indicator
  const [copied, setCopied] = useState(false);

  // View mode switcher: "cards" (éditorial) vs "text" (texte continu)
  const [viewMode, setViewMode] = useState<"cards" | "text">("cards");
  const [copiedCardIdx, setCopiedCardIdx] = useState<number | null>(null);

  // Lightbox modal state for viewing images in full screen
  const [lightboxCard, setLightboxCard] = useState<BlogCard | null>(null);

  // Active playing video inline index
  const [activePlayingVideoIdx, setActivePlayingVideoIdx] = useState<number | null>(null);

  // Fullscreen video player modal
  const [videoModalCard, setVideoModalCard] = useState<BlogCard | null>(null);

  // SearXNG web image search modal state (for article card OR blog cover banner)
  const [searxngModal, setSearxngModal] = useState<{
    target: "card" | "cover";
    cardIdx: number;
    query: string;
    results: SearxngImageResult[];
    loading: boolean;
  } | null>(null);

  // SearXNG web video search modal state
  const [searxngVideoModal, setSearxngVideoModal] = useState<{
    cardIdx: number;
    query: string;
    results: SearxngVideoResult[];
    loading: boolean;
  } | null>(null);

  // Deletion confirmation modal
  const [blogToDelete, setBlogToDelete] = useState<Blog | null>(null);
  useModalEscape(true, onClose, {
    disabled:
      Boolean(busy) ||
      Boolean(blogToDelete) ||
      Boolean(searxngModal) ||
      Boolean(searxngVideoModal),
  });

  async function handleOpenSearxngImageSearch(card: BlogCard, cardIdx: number) {
    const q = card.title.replace(/[^\w\sà-üÀ-Ü-]/g, " ").trim().slice(0, 80) || activeBlog?.prompt || "";
    setSearxngModal({
      target: "card",
      cardIdx,
      query: q,
      results: [],
      loading: true,
    });
    try {
      const items = await searchBlogImages(q);
      setSearxngModal(curr => (curr && curr.target === "card" && curr.cardIdx === cardIdx ? { ...curr, results: items, loading: false } : curr));
    } catch (err) {
      setError(errorMessage(err));
      setSearxngModal(curr => (curr && curr.target === "card" && curr.cardIdx === cardIdx ? { ...curr, loading: false } : curr));
    }
  }

  async function handleOpenSearxngCoverSearch() {
    const q = (activeBlog?.title || activeBlog?.prompt || "editorial architecture").replace(/[^\w\sà-üÀ-Ü-]/g, " ").trim().slice(0, 80);
    setSearxngModal({
      target: "cover",
      cardIdx: -1,
      query: q,
      results: [],
      loading: true,
    });
    try {
      const items = await searchBlogImages(q);
      setSearxngModal(curr => (curr && curr.target === "cover" ? { ...curr, results: items, loading: false } : curr));
    } catch (err) {
      setError(errorMessage(err));
      setSearxngModal(curr => (curr && curr.target === "cover" ? { ...curr, loading: false } : curr));
    }
  }

  async function handleExecuteSearxngImageSearch(newQuery: string) {
    if (!searxngModal || !newQuery.trim()) return;
    setSearxngModal(curr => (curr ? { ...curr, query: newQuery, loading: true } : null));
    try {
      const items = await searchBlogImages(newQuery.trim());
      setSearxngModal(curr => (curr ? { ...curr, results: items, loading: false } : null));
    } catch (err) {
      setError(errorMessage(err));
      setSearxngModal(curr => (curr ? { ...curr, loading: false } : null));
    }
  }

  async function handleSelectSearxngImage(img: SearxngImageResult) {
    if (!searxngModal || !activeBlog) return;
    const imgUrl = img.img_src || img.thumbnail_src;
    if (!imgUrl) return;

    if (searxngModal.target === "cover") {
      setDesignDraft(prev => ({
        ...prev,
        cover_image_url: imgUrl,
        header_style: prev.header_style === "minimal" ? "hero" : prev.header_style,
      }));
      setDesignDirty(true);
      setSearxngModal(null);
      showToast("Image de couverture sélectionnée — pensez à enregistrer le design !");
      return;
    }

    if (!activePost) return;
    const { cardIdx } = searxngModal;

    const updatedCards = (activePost.cards || []).map((c, i) =>
      i === cardIdx
        ? {
            ...c,
            image_url: imgUrl,
            category: c.category || "images",
            source_name: img.source || c.source_name,
            url: img.url && img.url !== "#" ? img.url : c.url,
          }
        : c
    );

    const updatedPost = { ...activePost, cards: updatedCards };
    const updatedPosts = activeBlog.posts?.map(p => (p.id === activePost.id ? updatedPost : p));
    setActiveBlog({ ...activeBlog, posts: updatedPosts });
    setSearxngModal(null);
    showToast("Image web SearXNG associée à l'article !");

    try {
      await updateBlogPostCards(activeBlog.id, activePost.id, updatedCards);
    } catch (err) {
      console.warn("Could not persist updated card image:", err);
    }
  }

  async function handleOpenSearxngVideoSearch(card: BlogCard, cardIdx: number) {
    const q = card.title.replace(/[^\w\sà-üÀ-Ü-]/g, " ").trim().slice(0, 80) || activeBlog?.prompt || "";
    setSearxngVideoModal({
      cardIdx,
      query: q,
      results: [],
      loading: true,
    });
    try {
      const items = await searchBlogVideos(q);
      setSearxngVideoModal(curr => (curr && curr.cardIdx === cardIdx ? { ...curr, results: items, loading: false } : curr));
    } catch (err) {
      setError(errorMessage(err));
      setSearxngVideoModal(curr => (curr && curr.cardIdx === cardIdx ? { ...curr, loading: false } : curr));
    }
  }

  async function handleExecuteSearxngVideoSearch(newQuery: string) {
    if (!searxngVideoModal || !newQuery.trim()) return;
    setSearxngVideoModal(curr => (curr ? { ...curr, query: newQuery, loading: true } : null));
    try {
      const items = await searchBlogVideos(newQuery.trim());
      setSearxngVideoModal(curr => (curr ? { ...curr, results: items, loading: false } : null));
    } catch (err) {
      setError(errorMessage(err));
      setSearxngVideoModal(curr => (curr ? { ...curr, loading: false } : null));
    }
  }

  async function handleSelectSearxngVideo(vid: SearxngVideoResult) {
    if (!searxngVideoModal || !activePost || !activeBlog) return;
    const { cardIdx } = searxngVideoModal;
    const vidUrl = vid.video_url || vid.url;
    if (!vidUrl) return;

    const updatedCards = (activePost.cards || []).map((c, i) =>
      i === cardIdx
        ? {
            ...c,
            title: vid.title || c.title,
            category: "videos",
            video_url: vidUrl,
            video_embed_url: vid.video_embed_url || vidUrl,
            image_url: vid.image_url || vid.thumbnail_url || c.image_url,
            source_name: vid.source || c.source_name || "YouTube",
            tag: "🎬 Vidéo",
            url: vidUrl,
          }
        : c
    );

    const updatedPost = { ...activePost, cards: updatedCards };
    const updatedPosts = activeBlog.posts?.map(p => (p.id === activePost.id ? updatedPost : p));
    setActiveBlog({ ...activeBlog, posts: updatedPosts });
    setSearxngVideoModal(null);
    showToast("Vidéo web SearXNG associée à l'article !");

    try {
      await updateBlogPostCards(activeBlog.id, activePost.id, updatedCards);
    } catch (err) {
      console.warn("Could not persist updated card video:", err);
    }
  }

  function toggleCreateCategory(catId: string) {
    setCreateCategories(current => {
      if (current.includes(catId)) {
        if (current.length === 1) return current;
        return current.filter(id => id !== catId);
      }
      return [...current, catId];
    });
  }

  function toggleDraftCategory(catId: string) {
    setCategoriesDraft(current => {
      if (current.includes(catId)) {
        if (current.length === 1) return current;
        return current.filter(id => id !== catId);
      }
      return [...current, catId];
    });
  }

  async function handleSaveCategories() {
    if (!activeBlog || busy || categoriesDraft.length === 0) return;
    setBusy("update");
    try {
      const updated = await updateBlog(activeBlog.id, {
        categories: categoriesDraft,
        topic_category: topicCategoryDraft,
        prompt: promptDraft.trim() || activeBlog.prompt,
      });
      setActiveBlog(updated);
      setBlogs(current => current.map(b => (b.id === activeBlog.id ? updated : b)));
      setEditingCategories(false);
      showToast("Catégorie de thème, sources et rubriques mises à jour !");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function handleImproveCreatePrompt() {
    const raw = createPrompt.trim();
    if (!raw || improvingPrompt || busy === "create") return;
    setImprovingPrompt(true);
    setError("");
    try {
      setPreviousPromptBeforeImprove(createPrompt);
      const res = await improveBlogPrompt({
        prompt: raw,
        topic_category: createTopicCategory,
        categories: createCategories,
      });
      if (res.prompt) {
        setCreatePrompt(res.prompt);
        showToast("Prompt enrichi avec les sources de la catégorie sélectionnée !");
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setImprovingPrompt(false);
    }
  }

  async function handleImproveDraftPrompt() {
    const raw = promptDraft.trim();
    if (!raw || improvingDraftPrompt || busy === "update") return;
    setImprovingDraftPrompt(true);
    setError("");
    try {
      const res = await improveBlogPrompt({
        prompt: raw,
        topic_category: topicCategoryDraft,
        categories: categoriesDraft,
      });
      if (res.prompt) {
        setPromptDraft(res.prompt);
        showToast("Requête du blog enrichie avec succès !");
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setImprovingDraftPrompt(false);
    }
  }

  function handleCopyCard(text: string, idx: number) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedCardIdx(idx);
      setTimeout(() => setCopiedCardIdx(null), 2000);
    });
  }

  // Load initial blogs list & theme categories catalog
  useEffect(() => {
    const controller = new AbortController();
    fetchBlogThemeCategories()
      .then(cats => {
        if (!controller.signal.aborted && Array.isArray(cats) && cats.length > 0) {
          setThemeCategoriesCatalog(cats);
        }
      })
      .catch(() => {
        /* fallback catalog stays active */
      });
    fetchBlogs()
      .then(items => {
        setBlogs(items);
        if (initialBlogId && items.some(b => b.id === initialBlogId)) {
          setSelectedBlogId(initialBlogId);
        } else if (initialPrompt.trim()) {
          setIsCreating(true);
          setCreatePrompt(initialPrompt.trim());
        } else if (items.length > 0) {
          setSelectedBlogId(items[0].id);
        } else {
          setIsCreating(true);
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [initialBlogId, initialPrompt]);

  // Sync designDraft cleanly when activeBlog changes (no cascading effect)
  const designSyncKey = activeBlog ? `${activeBlog.id}:${activeBlog.updated_at}` : "";
  const [prevDesignSyncKey, setPrevDesignSyncKey] = useState(designSyncKey);
  if (prevDesignSyncKey !== designSyncKey) {
    setPrevDesignSyncKey(designSyncKey);
    if (activeBlog) {
      setDesignDraft(resolveBlogDesign(activeBlog.design_config, activeBlog.theme));
      setDesignDirty(false);
    }
  }

  // Load selected blog details & check auto-refresh
  useEffect(() => {
    let cancelled = false;
    if (!selectedBlogId) {
      queueMicrotask(() => {
        if (!cancelled) setActiveBlog(null);
      });
      return () => {
        cancelled = true;
      };
    }
    queueMicrotask(() => {
      if (!cancelled) setBlogLoading(true);
    });

    fetchBlog(selectedBlogId)
      .then(blog => {
        if (cancelled) return;
        setActiveBlog(blog);
        if (blog.posts && blog.posts.length > 0) {
          setSelectedPostId(current => (current && blog.posts?.some(p => p.id === current) ? current : blog.posts![0].id));
        } else {
          setSelectedPostId(null);
        }

        // Les actualisations sont désormais manuelles à la demande (pas d'auto-refresh à la visite).
      })
      .catch(err => {
        if (!cancelled) {
          const msg = errorMessage(err);
          if (msg.toLowerCase().includes("introuvable")) {
            setBlogs(current => current.filter(b => b.id !== selectedBlogId));
            setSelectedBlogId(null);
            return;
          }
          setError(msg);
        }
      })
      .finally(() => {
        if (!cancelled) setBlogLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedBlogId]);

  const genAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      genAbortRef.current?.abort();
    };
  }, []);

  function cancelBlogGeneration() {
    genAbortRef.current?.abort();
    genAbortRef.current = null;
    setBusy("");
    showToast("Génération interrompue — votre saisie est préservée.");
  }

  // Trigger refresh (manual or automatic on visit)
  async function triggerRefresh(blogId: string, isAuto = false) {
    if (isOffline) {
      if (!isAuto) setError(OFFLINE_DISABLED_REASON);
      return;
    }
    if (busy === "refresh") return;
    setBusy("refresh");
    setError("");
    genAbortRef.current?.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;
    try {
      const res = await refreshBlog(blogId, { signal: controller.signal });
      setActiveBlog(res.blog);
      setSelectedPostId(res.new_post.id);
      setBlogs(current => current.map(b => (b.id === blogId ? res.blog : b)));
      showToast(isAuto ? "Nouvelle édition publiée automatiquement !" : "Édition actualisée avec succès via SearXNG !");
    } catch (err) {
      if (isAbortError(err)) return;
      setError(errorMessage(err));
    } finally {
      if (genAbortRef.current === controller) genAbortRef.current = null;
      setBusy("");
    }
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  }

  // Reset category filter when blog or post changes
  const resetFilterKey = `${selectedBlogId ?? ""}:${selectedPostId ?? ""}`;
  const [prevResetFilterKey, setPrevResetFilterKey] = useState(resetFilterKey);
  if (prevResetFilterKey !== resetFilterKey) {
    setPrevResetFilterKey(resetFilterKey);
    setCategoryFilter("all");
    setEditingCategories(false);
    setActivePlayingVideoIdx(null);
  }

  // Handle create blog
  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (isOffline) {
      setError(OFFLINE_DISABLED_REASON);
      return;
    }
    const prompt = createPrompt.trim();
    if (!prompt || busy) return;
    if (createCategories.length === 0) {
      setError("Veuillez sélectionner au moins une catégorie de contenu pour votre blog.");
      return;
    }
    setBusy("create");
    setError("");
    genAbortRef.current?.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;

    try {
      const initialDesign = applyPresetToDesign(DEFAULT_BLOG_DESIGN, createDesignPreset);
      const created = await createBlog(
        {
          prompt,
          title: createTitle.trim() || undefined,
          auto_refresh: false,
          theme: "sunset",
          topic_category: createTopicCategory,
          categories: createCategories,
          design_config: initialDesign,
        },
        { signal: controller.signal },
      );

      setBlogs(current => [created, ...current]);
      setActiveBlog(created);
      setSelectedBlogId(created.id);
      setDesignDraft(resolveBlogDesign(created.design_config, created.theme));
      setDesignDirty(false);
      if (created.posts && created.posts.length > 0) {
        setSelectedPostId(created.posts[0].id);
      }
      setIsCreating(false);
      setCreatePrompt("");
      setPreviousPromptBeforeImprove(null);
      setCreateTitle("");
      setCreateCategories(["news", "facts"]);
      showToast("Blog créé et première édition rédigée avec succès !");
    } catch (err) {
      if (isAbortError(err)) return;
      setError(errorMessage(err));
    } finally {
      if (genAbortRef.current === controller) genAbortRef.current = null;
      setBusy("");
    }
  }

  async function handleSaveDesign(overrideDesign?: ResolvedBlogDesign) {
    if (!activeBlog || savingDesign) return;
    const payload = overrideDesign ?? designDraft;
    setSavingDesign(true);
    setError("");
    try {
      const updated = await updateBlog(activeBlog.id, { design_config: payload });
      setActiveBlog(updated);
      setBlogs(current => current.map(b => (b.id === updated.id ? updated : b)));
      setDesignDraft(resolveBlogDesign(updated.design_config, updated.theme));
      setDesignDirty(false);
      showToast("Design éditorial enregistré pour ce blog.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingDesign(false);
    }
  }

  // Handle delete blog via confirmation dialog
  function handleRequestDeleteBlog(blog: Blog) {
    setBlogToDelete(blog);
  }

  async function executeDeleteBlog(blogId: string) {
    setBusy("delete");
    setError("");
    try {
      await deleteBlog(blogId);
      const remaining = blogs.filter(b => b.id !== blogId);
      setBlogs(remaining);
      setBlogToDelete(null);
      if (selectedBlogId === blogId) {
        if (remaining.length > 0) {
          setSelectedBlogId(remaining[0].id);
        } else {
          setSelectedBlogId(null);
          setActiveBlog(null);
          setIsCreating(true);
        }
      }
      showToast("Blog et éditions supprimés avec succès.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  // Handle delete single post (inline confirmation already validated in BlogEditorialReader)
  async function handleDeletePost(blogId: string, postId: string) {
    setError("");
    try {
      await deleteBlogPost(blogId, postId);
      if (activeBlog) {
        const remainingPosts = (activeBlog.posts || []).filter(p => p.id !== postId);
        const updated = { ...activeBlog, posts: remainingPosts, posts_count: remainingPosts.length };
        setActiveBlog(updated);
        setBlogs(current => current.map(b => (b.id === blogId ? updated : b)));
        if (remainingPosts.length > 0) {
          setSelectedPostId(remainingPosts[0].id);
        } else {
          setSelectedPostId(null);
        }
      }
      showToast("Édition supprimée.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // Save edited title
  async function handleSaveTitle() {
    if (!activeBlog || !titleDraft.trim() || busy) return;
    setBusy("update");
    try {
      const updated = await updateBlog(activeBlog.id, { title: titleDraft.trim() });
      setActiveBlog(updated);
      setBlogs(current => current.map(b => (b.id === updated.id ? updated : b)));
      setEditingTitle(false);
      showToast("Titre mis à jour");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  // Copy post content formatted cleanly as Markdown
  function handleCopyContent(post: BlogPost) {
    const markdown = formatMarkdownFromPost(post);
    navigator.clipboard.writeText(markdown).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  // Filtered blogs list
  const filteredBlogs = blogs.filter(b => {
    if (!filterQuery.trim()) return true;
    const q = filterQuery.toLowerCase();
    return b.title.toLowerCase().includes(q) || b.prompt.toLowerCase().includes(q);
  });

  const activePost: BlogPost | null =
    activeBlog?.posts?.find(p => p.id === selectedPostId) ??
    (activeBlog?.posts && activeBlog.posts.length > 0 ? activeBlog.posts[0] : null);

  return (
    <div
      className="modal-backdrop"
      data-studio-backdrop-fullscreen={backdropFsAttr}
      onClick={e => {
        if (
          e.target === e.currentTarget &&
          !busy &&
          !designDirty &&
          !(isCreating && createPrompt.trim())
        ) {
          onClose();
        }
      }}
    >
      <div
        className={editorialStyles.modalShell}
        data-studio-modal-fullscreen={modalFsAttr}
        role="dialog"
        aria-modal="true"
        aria-label="Mes Blogs et éditions éditoriales"
      >
        {/* Top Header */}
        <header className={editorialStyles.modalHeader}>
          <div className={editorialStyles.modalHeaderLeft}>
            <button
              type="button"
              className={`icon-button ${editorialStyles.sidebarToggleMobile}`}
              onClick={() => setMobileSidebarOpen(open => !open)}
              aria-label="Afficher ou masquer la liste des blogs"
            >
              <Menu size={16} />
            </button>
            <span className={editorialStyles.modalHeaderMark}>
              <Newspaper size={17} />
            </span>
            <div style={{ minWidth: 0, display: "flex", alignItems: "baseline", gap: 10 }}>
              <h2 className={editorialStyles.modalHeaderTitle}>Studio Presse & Blogs</h2>
              <p className={editorialStyles.modalHeaderSubtitle}>
                Éditions sur mesure & veille multi-sources
              </p>
            </div>
          </div>
          <div className={editorialStyles.modalHeaderControls}>
            <OfflineModeToggle variant="compact" />
            <StudioFullscreenButton
              isFullscreen={isFullscreen}
              onToggle={toggleFullscreen}
              className="icon-button"
              size={16}
            />
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              disabled={busy === "create"}
              aria-label="Fermer la fenêtre des blogs"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Global Toast Notification */}
        {toast && (
          <div className="blog-toast" role="status">
            <Sparkles size={15} />
            <span>{toast}</span>
          </div>
        )}

        {/* Global Error Banner */}
        {error && (
          <div className="blog-error-banner" role="alert">
            <CircleAlert size={16} />
            <span>{error}</span>
            <button type="button" onClick={() => setError("")} aria-label="Ignorer l’erreur">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Main Body */}
        <div className={editorialStyles.modalBody}>
          {/* Left Sidebar: Blogs list & creation button */}
          <aside
            className={`${editorialStyles.sidebar} ${mobileSidebarOpen ? "" : editorialStyles.sidebarHiddenMobile}`}
          >
            <div className={editorialStyles.sidebarTop}>
              <button
                type="button"
                className={`${editorialStyles.newBlogBtn} ${isCreating ? editorialStyles.newBlogBtnActive : ""}`}
                disabled={isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                onClick={() => {
                  setIsCreating(true);
                  setDesignStudioOpen(false);
                  setMobileSidebarOpen(false);
                  setError("");
                  setCreatePrompt("");
                  setCreateTitle("");
                }}
              >
                <Plus size={15} />
                <span>Nouveau blog</span>
              </button>

              {blogs.length > 3 && (
                <div className={editorialStyles.searchWrap}>
                  <Search size={13} style={{ color: "var(--ink-muted)", flexShrink: 0 }} />
                  <input
                    type="text"
                    placeholder="Filtrer mes blogs…"
                    value={filterQuery}
                    onChange={e => setFilterQuery(e.target.value)}
                    className={editorialStyles.searchInput}
                  />
                </div>
              )}
            </div>

            <div className={editorialStyles.sidebarList}>
              {loading ? (
                <div className="blog-loading-state">
                  <LoaderCircle size={20} className="spin" />
                  <span>Chargement de vos blogs…</span>
                </div>
              ) : filteredBlogs.length > 0 ? (
                <ul className={editorialStyles.navList} role="list">
                  {filteredBlogs.map(item => {
                    const isSelected = !isCreating && selectedBlogId === item.id;
                    const itemAccent = resolveAccentHex(
                      resolveBlogDesign(item.design_config, item.theme),
                    );
                    return (
                      <li key={item.id} className={editorialStyles.navItemRow}>
                        <button
                          type="button"
                          className={`${editorialStyles.navItem} ${isSelected ? editorialStyles.navItemSelected : ""}`}
                          onClick={() => {
                            setIsCreating(false);
                            setSelectedBlogId(item.id);
                            setMobileSidebarOpen(false);
                          }}
                        >
                          <div className={editorialStyles.navItemHead}>
                            <span
                              className={editorialStyles.navAccentDot}
                              style={{ background: itemAccent }}
                            />
                            <span className={editorialStyles.navTitle}>{item.title}</span>
                          </div>
                          <span className={editorialStyles.navPrompt}>{item.prompt}</span>
                          <div className={editorialStyles.navMeta}>
                            <span>{relativeTime(item.updated_at)}</span>
                            <span className={editorialStyles.navEditionsCount}>
                              {item.posts_count} {item.posts_count > 1 ? "éd." : "éd."}
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          className={editorialStyles.navDeleteBtn}
                          onClick={() => handleRequestDeleteBlog(item)}
                          title={`Supprimer le blog « ${item.title} »`}
                          aria-label={`Supprimer le blog ${item.title}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : blogs.length > 0 ? (
                <div className="blog-empty-filter">
                  <p>Aucun blog ne correspond à votre filtre.</p>
                </div>
              ) : (
                <div className="blog-empty-sidebar">
                  <BookOpen size={24} strokeWidth={1.4} />
                  <p>Créez votre premier blog éditorial.</p>
                </div>
              )}
            </div>
          </aside>

          {/* Right Main Stage */}
          <main className={editorialStyles.mainStage}>
            {isCreating ? (
              /* --- NEW BLOG CREATION FORM --- */
              <div className="blog-content-pane" style={{ background: "var(--bg-canvas)" }}>
              <div className="blog-create-view">
                <div className="blog-create-header">
                  <span className="blog-create-icon">
                    <Compass size={22} />
                  </span>
                  <div>
                    <h3>Créer un nouveau blog d’actualités</h3>
                    <p>
                      Indiquez un sujet. L’application effectuera une recherche web via SearXNG et rédigera
                      automatiquement les éditions du blog dès que vous le visiterez.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleCreate} className="blog-create-form">
                  <div className="blog-form-group">
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <label htmlFor="blog-prompt-input" style={{ marginBottom: 0 }}>
                        Sujet ou prompt libre pour le blog <span className="required">*</span>
                      </label>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {previousPromptBeforeImprove &&
                          previousPromptBeforeImprove !== createPrompt && (
                            <button
                              type="button"
                              className="blog-quick-cat-btn"
                              disabled={busy === "create" || improvingPrompt}
                              onClick={() => {
                                setCreatePrompt(previousPromptBeforeImprove);
                                setPreviousPromptBeforeImprove(null);
                              }}
                              title="Restaurer votre prompt initial avant amélioration"
                              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                            >
                              <RotateCcw size={12} />
                              <span>Prompt initial</span>
                            </button>
                          )}
                        <button
                          type="button"
                          className="blog-quick-cat-btn"
                          disabled={busy === "create" || improvingPrompt || !createPrompt.trim()}
                          onClick={handleImproveCreatePrompt}
                          title="Reformuler et enrichir le prompt en ciblant la catégorie de thème et ses sources"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            fontWeight: 600,
                            borderColor: "var(--accent-primary, #B4532A)",
                            color: "var(--accent-primary, #B4532A)",
                          }}
                        >
                          {improvingPrompt ? (
                            <>
                              <LoaderCircle size={12} className="spin" />
                              <span>Amélioration…</span>
                            </>
                          ) : (
                            <>
                              <Wand2 size={12} />
                              <span>Améliorer le prompt</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <textarea
                      id="blog-prompt-input"
                      rows={3}
                      placeholder="Tapez le prompt que vous voulez (ex : Les sorties films SF et critiques séries de la semaine, Les tests RPG sur PC et Switch…)"
                      value={createPrompt}
                      onChange={e => setCreatePrompt(e.target.value)}
                      disabled={busy === "create" || improvingPrompt}
                      required
                      autoFocus
                    />
                  </div>

                  <div className="blog-suggestions-wrap">
                    <span className="blog-suggestions-label">Suggestions rapides (Prompt + Thème) :</span>
                    <div className="blog-suggestions-pills">
                      {SUGGESTIONS.map(s => (
                        <button
                          key={s.label}
                          type="button"
                          className="blog-suggestion-pill"
                          disabled={busy === "create"}
                          onClick={() => {
                            setCreatePrompt(s.topic);
                            if (!createTitle) setCreateTitle(s.label);
                            if (s.topicCategory) setCreateTopicCategory(s.topicCategory);
                            if (s.categories) setCreateCategories(s.categories);
                          }}
                        >
                          <span>{s.icon}</span>
                          <span>{s.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="blog-form-group">
                    <BlogThemeCategoryPicker
                      categories={themeCategoriesCatalog}
                      selectedCategoryId={createTopicCategory}
                      onSelectCategory={catId => setCreateTopicCategory(catId)}
                      onApplySamplePrompt={(samplePrompt, catLabel) => {
                        setCreatePrompt(samplePrompt);
                        if (!createTitle.trim()) setCreateTitle(catLabel);
                      }}
                      disabled={busy === "create"}
                    />
                  </div>

                  <div className="blog-form-group">
                    <div className="blog-categories-header-row">
                      <label>
                        <Layers size={13} style={{ display: "inline", verticalAlign: "middle", marginRight: 5 }} />
                        Types de contenus & rubriques ({createCategories.length} sélectionnée{createCategories.length > 1 ? "s" : ""})
                      </label>
                      <div className="blog-categories-quick-actions">
                        <button
                          type="button"
                          className="blog-quick-cat-btn"
                          disabled={busy === "create"}
                          onClick={() => setCreateCategories(BLOG_CATEGORIES.map(c => c.id))}
                        >
                          ✨ Tout cocher (Mixte)
                        </button>
                        <button
                          type="button"
                          className="blog-quick-cat-btn"
                          disabled={busy === "create"}
                          onClick={() => setCreateCategories(["news"])}
                        >
                          📰 News
                        </button>
                        <button
                          type="button"
                          className="blog-quick-cat-btn"
                          disabled={busy === "create"}
                          onClick={() => setCreateCategories(["facts"])}
                        >
                          🧠 Faits
                        </button>
                        <button
                          type="button"
                          className="blog-quick-cat-btn"
                          disabled={busy === "create"}
                          onClick={() => setCreateCategories(["images"])}
                        >
                          🖼️ Images
                        </button>
                        <button
                          type="button"
                          className="blog-quick-cat-btn"
                          disabled={busy === "create"}
                          onClick={() => setCreateCategories(["videos", "news"])}
                        >
                          🎬 Vidéos
                        </button>
                      </div>
                    </div>
                    <p className="blog-categories-hint">
                      Cochez les catégories souhaitées. L&apos;IA composera un magazine varié mixant ces différents types d&apos;encarts.
                    </p>
                    <div className="blog-create-categories-grid">
                      {BLOG_CATEGORIES.map(cat => {
                        const isChecked = createCategories.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            className={`blog-category-checkbox-card ${isChecked ? "is-checked" : ""}`}
                            disabled={busy === "create"}
                            onClick={() => toggleCreateCategory(cat.id)}
                          >
                            <span className="blog-category-check-indicator">
                              {isChecked && <Check size={12} strokeWidth={3} />}
                            </span>
                            <div className="blog-category-card-body">
                              <span className="blog-category-card-title">
                                <span>{cat.emoji}</span>
                                <span>{cat.label}</span>
                              </span>
                              <span className="blog-category-card-desc">{cat.description}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="blog-form-group">
                    <label htmlFor="blog-title-input">Titre du blog (facultatif)</label>
                    <input
                      id="blog-title-input"
                      type="text"
                      placeholder="Ex : Mon Journal IA (laissé vide, il sera déduit de l'article)"
                      value={createTitle}
                      onChange={e => setCreateTitle(e.target.value)}
                      disabled={busy === "create"}
                      maxLength={180}
                    />
                  </div>

                  <div className="blog-manual-notice">
                    <Sparkles size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>Actualisation manuelle à la demande</strong>
                      <p>
                        Générez de nouvelles éditions quand vous le souhaitez grâce au bouton « Actualiser ». Les recherches mondiales et la synthèse sont effectuées par un modèle IA rapide et économique.
                      </p>
                    </div>
                  </div>

                  <div className="blog-form-group">
                    <label>
                      <Palette size={13} style={{ display: "inline", verticalAlign: "middle", marginRight: 5 }} />
                      Direction artistique initiale ({BLOG_PRESETS.length} styles éditoriaux — 100 % personnalisable ensuite)
                    </label>
                    <div className={editorialStyles.presetGrid}>
                      {BLOG_PRESETS.map(preset => {
                        const isChosen = createDesignPreset === preset.id;
                        const surfaceObj =
                          BLOG_SURFACES.find(s => s.id === preset.config.surface) ?? BLOG_SURFACES[1];
                        const accentObj =
                          BLOG_ACCENTS.find(a => a.id === preset.config.accent) ?? BLOG_ACCENTS[0];
                        const dotHex = surfaceObj.isDark ? accentObj.hexDark : accentObj.hexLight;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`${editorialStyles.presetCard} ${isChosen ? editorialStyles.presetCardActive : ""}`}
                            onClick={() => setCreateDesignPreset(preset.id)}
                          >
                            <div
                              className={editorialStyles.presetSwatchBar}
                              style={{ background: surfaceObj.swatchBg }}
                            >
                              <span
                                className={editorialStyles.presetSwatchDot}
                                style={{ background: dotHex }}
                              />
                              <span
                                className={editorialStyles.presetSwatchDot}
                                style={{ background: surfaceObj.swatchInk, opacity: 0.7 }}
                              />
                            </div>
                            <span className={editorialStyles.presetName}>{preset.name}</span>
                            <span className={editorialStyles.presetSub}>{preset.subtitle}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="blog-create-actions">
                    {busy === "create" ? (
                      <button
                        type="button"
                        className="blog-cancel-btn"
                        onClick={cancelBlogGeneration}
                      >
                        <Square size={14} style={{ marginRight: 6 }} />
                        Interrompre
                      </button>
                    ) : (
                      blogs.length > 0 && (
                        <button
                          type="button"
                          className="blog-cancel-btn"
                          onClick={() => {
                            setIsCreating(false);
                            setError("");
                            if (blogs[0]) setSelectedBlogId(blogs[0].id);
                          }}
                        >
                          Annuler
                        </button>
                      )
                    )}
                    <button
                      type="submit"
                      className="blog-submit-btn"
                      disabled={busy === "create" || !createPrompt.trim()}
                    >
                      {busy === "create" ? (
                        <>
                          <LoaderCircle size={17} className="spin" />
                          <span>Recherche SearXNG & Rédaction IA en cours…</span>
                        </>
                      ) : (
                        <>
                          <span className="blog-submit-icon-wrap">
                            <Sparkles size={14} />
                          </span>
                          <span>Créer et générer le blog</span>
                        </>
                      )}
                    </button>
                  </div>

                  {busy === "create" && (
                    <div className="blog-creation-progress">
                      <div className="blog-progress-orb">
                        <Globe2 size={24} className="spin-slow" />
                      </div>
                      <h4>Génération de votre blog thématique…</h4>
                      <p>
                        1. Requête web en temps réel envoyée au métamoteur SearXNG<br />
                        2. Sélection des sources les plus récentes et pertinentes<br />
                        3. Rédaction journalistique complète de la première édition par l&apos;IA
                      </p>
                    </div>
                  )}
                </form>
              </div>
              </div>
            ) : blogLoading ? (
              <div className="blog-loading-viewer" style={{ flex: 1 }}>
                <LoaderCircle size={28} className="spin" />
                <p>Chargement du blog et vérification des actualités…</p>
              </div>
            ) : activeBlog ? (
              <>
                <BlogEditorialReader
                  blog={activeBlog}
                  activePost={activePost}
                  design={designDraft}
                  designOpen={designStudioOpen}
                  busy={busy}
                  categoryCatalog={BLOG_CATEGORIES}
                  themeCategory={themeCategoriesCatalog.find(
                    tc => tc.id === (activeBlog.topic_category || "general"),
                  )}
                  categoryFilter={categoryFilter}
                  viewMode={viewMode}
                  copied={copied}
                  copiedCardIdx={copiedCardIdx}
                  activePlayingVideoIdx={activePlayingVideoIdx}
                  editingTitle={editingTitle}
                  titleDraft={titleDraft}
                  editingSettingsOpen={editingCategories}
                  formatBlogDate={formatBlogDate}
                  formatMarkdownFromPost={formatMarkdownFromPost}
                  onToggleDesignOpen={() => setDesignStudioOpen(open => !open)}
                  onToggleEditingSettings={() => {
                    setCategoriesDraft(activeBlog.categories || ["news"]);
                    setTopicCategoryDraft(activeBlog.topic_category || "general");
                    setPromptDraft(activeBlog.prompt || "");
                    setEditingCategories(open => !open);
                  }}
                  onStartEditTitle={() => {
                    setTitleDraft(activeBlog.title);
                    setEditingTitle(true);
                  }}
                  onChangeTitleDraft={setTitleDraft}
                  onSaveTitle={handleSaveTitle}
                  onCancelEditTitle={() => setEditingTitle(false)}
                  onRefresh={() => triggerRefresh(activeBlog.id)}
                  onRequestDeleteBlog={() => handleRequestDeleteBlog(activeBlog)}
                  onSelectPost={setSelectedPostId}
                  onDeletePost={postId => handleDeletePost(activeBlog.id, postId)}
                  onChangeCategoryFilter={setCategoryFilter}
                  onChangeViewMode={setViewMode}
                  onCopyPost={handleCopyContent}
                  onCopyCard={handleCopyCard}
                  onPlayVideoIdx={setActivePlayingVideoIdx}
                  onOpenLightbox={setLightboxCard}
                  onOpenVideoModal={setVideoModalCard}
                  onOpenImageSearch={handleOpenSearxngImageSearch}
                  onOpenVideoSearch={handleOpenSearxngVideoSearch}
                  inlineSettingsSlot={
                    <>
                      <div className="blog-edit-categories-header">
                        <span>Paramètres de veille (Thème, Sources, Prompt & Rubriques)</span>
                        <button
                          type="button"
                          className="icon-button-subtle"
                          onClick={() => setEditingCategories(false)}
                          aria-label="Fermer"
                        >
                          <X size={13} />
                        </button>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <label
                            htmlFor="blog-edit-prompt-input"
                            style={{ fontSize: "0.78rem", fontWeight: 600 }}
                          >
                            Prompt / Sujet de recherche :
                          </label>
                          <button
                            type="button"
                            className="blog-quick-cat-btn"
                            disabled={busy === "update" || improvingDraftPrompt || !promptDraft.trim()}
                            onClick={handleImproveDraftPrompt}
                            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 600 }}
                          >
                            {improvingDraftPrompt ? (
                              <>
                                <LoaderCircle size={11} className="spin" />
                                <span>Amélioration…</span>
                              </>
                            ) : (
                              <>
                                <Wand2 size={11} />
                                <span>Améliorer le prompt</span>
                              </>
                            )}
                          </button>
                        </div>
                        <textarea
                          id="blog-edit-prompt-input"
                          rows={2}
                          value={promptDraft}
                          onChange={e => setPromptDraft(e.target.value)}
                          disabled={busy === "update" || improvingDraftPrompt}
                          style={{
                            width: "100%",
                            padding: "8px 10px",
                            borderRadius: 8,
                            fontSize: "0.82rem",
                            border: "1px solid var(--blog-border-strong, rgba(120,120,120,0.3))",
                            background: "var(--blog-bg, transparent)",
                            color: "var(--blog-ink, inherit)",
                          }}
                        />
                      </div>

                      <BlogThemeCategoryPicker
                        categories={themeCategoriesCatalog}
                        selectedCategoryId={topicCategoryDraft}
                        onSelectCategory={catId => setTopicCategoryDraft(catId)}
                        disabled={busy === "update"}
                        compact
                      />

                      <div className="blog-edit-categories-chips">
                        {BLOG_CATEGORIES.map(cat => {
                          const isSelected = categoriesDraft.includes(cat.id);
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              className={`blog-category-chip-btn ${isSelected ? "is-selected" : ""}`}
                              onClick={() => toggleDraftCategory(cat.id)}
                            >
                              <span>{cat.label}</span>
                              {isSelected && <Check size={11} strokeWidth={3} />}
                            </button>
                          );
                        })}
                      </div>

                      <div className="blog-edit-categories-actions">
                        <button
                          type="button"
                          className="primary-button small-btn"
                          disabled={busy === "update" || categoriesDraft.length === 0}
                          onClick={handleSaveCategories}
                        >
                          {busy === "update" ? "Enregistrement…" : "Enregistrer"}
                        </button>
                        <button
                          type="button"
                          className="secondary-button small-btn"
                          onClick={() => setEditingCategories(false)}
                        >
                          Annuler
                        </button>
                      </div>
                    </>
                  }
                />
                {designStudioOpen && (
                  <BlogDesignStudio
                    design={designDraft}
                    dirty={designDirty}
                    saving={savingDesign}
                    onChange={next => {
                      setDesignDraft(next);
                      setDesignDirty(true);
                    }}
                    onSave={() => handleSaveDesign()}
                    onReset={() => handleSaveDesign({ ...DEFAULT_BLOG_DESIGN })}
                    onClose={() => setDesignStudioOpen(false)}
                    onOpenCoverSearch={handleOpenSearxngCoverSearch}
                  />
                )}
              </>
            ) : (
              <div className="blog-no-selection">
                <Compass size={32} strokeWidth={1.3} />
                <h3>Sélectionnez un blog ou créez-en un nouveau</h3>
                <p>Suivez les sujets qui vous intéressent grâce aux mises à jour automatiques par le web.</p>
                <button type="button" className="primary-button" onClick={() => setIsCreating(true)}>
                  <Plus size={16} />
                  <span>Nouveau blog</span>
                </button>
              </div>
            )}
          </main>
        </div>
        {/* Blog Deletion Confirmation Modal */}
        {blogToDelete && (
          <div
            className="blog-confirm-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-blog-title"
          >
            <div className="blog-confirm-card">
              <div className="blog-confirm-icon-box">
                <Trash2 size={24} />
              </div>
              <h3 id="confirm-delete-blog-title">Supprimer ce blog ?</h3>
              <p>
                Êtes-vous sûr de vouloir supprimer définitivement le blog <strong>« {blogToDelete.title} »</strong> ?
                Toutes ses éditions ({blogToDelete.posts_count} {blogToDelete.posts_count > 1 ? "éditions" : "édition"}) et ses archives d&apos;actualités seront définitivement effacées.
              </p>
              <div className="blog-confirm-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setBlogToDelete(null)}
                  disabled={busy === "delete"}
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className="blog-confirm-delete-btn"
                  onClick={() => executeDeleteBlog(blogToDelete.id)}
                  disabled={busy === "delete"}
                >
                  {busy === "delete" ? (
                    <>
                      <LoaderCircle size={14} className="spin" />
                      <span>Suppression…</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} />
                      <span>Oui, supprimer le blog</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lightbox / Fullscreen Image Viewer Modal */}
        {lightboxCard && lightboxCard.image_url && (
          <div
            className="blog-lightbox-backdrop"
            onClick={e => {
              if (e.target === e.currentTarget) setLightboxCard(null);
            }}
          >
            <div className="blog-lightbox-content" role="dialog" aria-modal="true" aria-label="Agrandissement de l'image">
              <button
                type="button"
                className="blog-lightbox-close"
                onClick={() => setLightboxCard(null)}
                aria-label="Fermer l'agrandissement"
              >
                <X size={20} />
              </button>

              <div className="blog-lightbox-image-wrap">
                <img
                  src={lightboxCard.image_url}
                  alt={lightboxCard.title}
                  className="blog-lightbox-img"
                />
              </div>

              <div className="blog-lightbox-footer">
                <div className="blog-lightbox-text">
                  <div className="blog-lightbox-meta">
                    <span className="blog-card-category-badge">
                      <span>🖼️ Article Visuel</span>
                    </span>
                    <span className="blog-card-source">
                      <Globe2 size={12} />
                      <span>{lightboxCard.source_name}</span>
                    </span>
                  </div>
                  <h3>{lightboxCard.title}</h3>
                  <p>{lightboxCard.text}</p>
                </div>
                <div className="blog-lightbox-actions">
                  <a
                    href={lightboxCard.image_url}
                    download={`${lightboxCard.title.slice(0, 30)}.jpg`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="primary-button small-btn"
                  >
                    <Download size={14} />
                    <span>Télécharger l&apos;image</span>
                  </a>
                  {lightboxCard.url && lightboxCard.url !== "#" && (
                    <a
                      href={lightboxCard.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="secondary-button small-btn"
                    >
                      <ArrowUpRight size={14} />
                      <span>Source originale</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        {/* SearXNG Web Image Search Modal */}
        {searxngModal && (
          <div
            className="blog-confirm-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="searxng-modal-title"
            onClick={e => {
              if (e.target === e.currentTarget) setSearxngModal(null);
            }}
          >
            <div className="blog-searxng-modal-card">
              <div className="blog-searxng-modal-header">
                <div className="blog-searxng-modal-title-group">
                  <div className="blog-searxng-title-icon-box">
                    <ImageIcon size={18} className="text-blue-500" />
                  </div>
                  <div>
                    <h3 id="searxng-modal-title">
                      {searxngModal.target === "cover"
                        ? "Image de couverture du blog (SearXNG)"
                        : "Recherche d'images web (SearXNG)"}
                    </h3>
                    <p>
                      {searxngModal.target === "cover"
                        ? "Sélectionnez une photographie panoramique pour habiller l'en-tête de votre blog"
                        : "Sélectionnez une image trouvée sur le web pour illustrer cet article"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="blog-icon-btn"
                  onClick={() => setSearxngModal(null)}
                  aria-label="Fermer"
                >
                  <X size={18} />
                </button>
              </div>

              <form
                className="blog-searxng-search-form"
                onSubmit={e => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const input = (form.elements.namedItem("searchQuery") as HTMLInputElement)?.value;
                  if (input) handleExecuteSearxngImageSearch(input);
                }}
              >
                <div className="blog-searxng-input-wrap">
                  <Search size={15} className="blog-searxng-search-icon" />
                  <input
                    type="text"
                    name="searchQuery"
                    defaultValue={searxngModal.query}
                    placeholder="Mots-clés de recherche d'images web..."
                    className="blog-searxng-input"
                  />
                </div>
                <button
                  type="submit"
                  className="primary-button small-btn"
                  disabled={searxngModal.loading}
                >
                  {searxngModal.loading ? (
                    <>
                      <LoaderCircle size={14} className="spin" />
                      <span>Recherche…</span>
                    </>
                  ) : (
                    <>
                      <Search size={14} />
                      <span>Rechercher</span>
                    </>
                  )}
                </button>
              </form>

              <div className="blog-searxng-results-container">
                {searxngModal.loading ? (
                  <div className="blog-searxng-loading">
                    <LoaderCircle size={30} className="spin text-blue-500" />
                    <p>Recherche d&apos;images sur le web via SearXNG en cours…</p>
                  </div>
                ) : searxngModal.results.length === 0 ? (
                  <div className="blog-searxng-empty">
                    <ImageIcon size={32} strokeWidth={1.4} />
                    <p>Aucune image web trouvée pour « {searxngModal.query} ».</p>
                    <span>Essayez une formulation plus simple ou des mots-clés en anglais.</span>
                  </div>
                ) : (
                  <div className="blog-searxng-grid">
                    {searxngModal.results.map((res, rIdx) => {
                      const displayUrl = res.thumbnail_src || res.img_src;
                      return (
                        <div
                          key={rIdx}
                          className="blog-searxng-item"
                          onClick={() => handleSelectSearxngImage(res)}
                          title={`${res.title || "Image web"} (cliquer pour associer)`}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSelectSearxngImage(res);
                            }
                          }}
                        >
                          <img
                            src={displayUrl}
                            alt={res.title || "Image web"}
                            loading="lazy"
                            onError={e => {
                              (e.currentTarget.parentElement as HTMLElement)?.classList.add("hidden");
                            }}
                          />
                          <div className="blog-searxng-item-info">
                            <span className="blog-searxng-item-source">{res.source || "Source web"}</span>
                            {res.title && <span className="blog-searxng-item-title">{res.title}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="blog-searxng-modal-footer">
                <span className="blog-searxng-disclaimer">
                  Images sourcées en direct via SearXNG (aucune IA générative).
                </span>
                <button
                  type="button"
                  className="secondary-button small-btn"
                  onClick={() => setSearxngModal(null)}
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lightbox / Fullscreen Video Viewer Modal */}
        {videoModalCard && (
          <div
            className="blog-lightbox-backdrop"
            onClick={e => {
              if (e.target === e.currentTarget) setVideoModalCard(null);
            }}
          >
            <div className="blog-lightbox-content blog-video-lightbox-content" role="dialog" aria-modal="true" aria-label="Lecteur vidéo grand format">
              <button
                type="button"
                className="blog-lightbox-close"
                onClick={() => setVideoModalCard(null)}
                aria-label="Fermer le lecteur vidéo"
              >
                <X size={20} />
              </button>

              <div className="blog-lightbox-video-wrap">
                {(() => {
                  const safeEmbed = sanitizeSafeVideoEmbedUrl(
                    videoModalCard.video_embed_url,
                    videoModalCard.video_url,
                  );
                  return safeEmbed ? (
                    <iframe
                      src={safeEmbed}
                      title={videoModalCard.title}
                      sandbox="allow-scripts allow-same-origin allow-presentation"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      className="blog-lightbox-video-iframe"
                    />
                  ) : null;
                })()}
              </div>

              <div className="blog-lightbox-footer">
                <div className="blog-lightbox-text">
                  <div className="blog-lightbox-meta">
                    <span className="blog-card-category-badge">
                      <span>🎬 Vidéo documentaire</span>
                    </span>
                    <span className="blog-card-source">
                      <Globe2 size={12} />
                      <span>{videoModalCard.source_name || "YouTube"}</span>
                    </span>
                  </div>
                  <h3>{videoModalCard.title}</h3>
                  <p>{videoModalCard.text}</p>
                </div>
                <div className="blog-lightbox-actions">
                  {(videoModalCard.video_url || videoModalCard.url) && (
                    <a
                      href={videoModalCard.video_url || videoModalCard.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="primary-button small-btn"
                    >
                      <ArrowUpRight size={14} />
                      <span>Voir sur {videoModalCard.source_name || "YouTube"}</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SearXNG Web Video Search Modal */}
        {searxngVideoModal && (
          <div
            className="blog-confirm-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="searxng-video-modal-title"
            onClick={e => {
              if (e.target === e.currentTarget) setSearxngVideoModal(null);
            }}
          >
            <div className="blog-confirm-modal blog-searxng-modal blog-searxng-modal-card">
              <div className="blog-searxng-modal-header">
                <div className="blog-searxng-modal-title-group">
                  <div className="blog-searxng-title-icon-box" style={{ background: "rgba(239, 68, 68, 0.12)", color: "#ef4444" }}>
                    <Film size={20} />
                  </div>
                  <div>
                    <h3 id="searxng-video-modal-title">Recherche de vidéos web (SearXNG)</h3>
                    <p>Sélectionnez une vidéo YouTube / web pour l&apos;intégrer à cet encart</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-button-subtle"
                  onClick={() => setSearxngVideoModal(null)}
                  aria-label="Fermer"
                >
                  <X size={16} />
                </button>
              </div>

              <form
                onSubmit={e => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const input = form.elements.namedItem("searchQuery") as HTMLInputElement;
                  if (input && input.value.trim()) {
                    handleExecuteSearxngVideoSearch(input.value.trim());
                  }
                }}
                className="blog-searxng-search-form"
              >
                <div className="blog-searxng-input-wrap">
                  <Search size={15} className="blog-searxng-search-icon" />
                  <input
                    type="text"
                    name="searchQuery"
                    defaultValue={searxngVideoModal.query}
                    placeholder="Mots-clés de recherche de vidéos…"
                    className="blog-searxng-input"
                  />
                </div>
                <button
                  type="submit"
                  className="primary-button small-btn"
                  disabled={searxngVideoModal.loading}
                >
                  {searxngVideoModal.loading ? (
                    <>
                      <LoaderCircle size={14} className="spin" />
                      <span>Recherche…</span>
                    </>
                  ) : (
                    <>
                      <Search size={14} />
                      <span>Rechercher</span>
                    </>
                  )}
                </button>
              </form>

              <div className="blog-searxng-results-container">
                {searxngVideoModal.loading ? (
                  <div className="blog-searxng-loading">
                    <LoaderCircle size={30} className="spin text-red-500" />
                    <p>Recherche de vidéos sur le web via SearXNG en cours…</p>
                  </div>
                ) : searxngVideoModal.results.length === 0 ? (
                  <div className="blog-searxng-empty">
                    <Film size={32} strokeWidth={1.4} />
                    <p>Aucune vidéo web trouvée pour « {searxngVideoModal.query} ».</p>
                    <span>Essayez une formulation plus courte ou d&apos;autres mots-clés.</span>
                  </div>
                ) : (
                  <div className="blog-searxng-grid">
                    {searxngVideoModal.results.map((res, rIdx) => {
                      const displayUrl = res.thumbnail_url || res.image_url;
                      return (
                        <div
                          key={rIdx}
                          className="blog-searxng-item blog-searxng-video-item"
                          onClick={() => handleSelectSearxngVideo(res)}
                          title={`${res.title || "Vidéo web"} (cliquer pour associer)`}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSelectSearxngVideo(res);
                            }
                          }}
                        >
                          {displayUrl ? (
                            <img
                              src={displayUrl}
                              alt={res.title || "Vidéo web"}
                              loading="lazy"
                              onError={e => {
                                (e.currentTarget.parentElement as HTMLElement)?.classList.add("hidden");
                              }}
                            />
                          ) : (
                            <div className="blog-searxng-thumb-placeholder">
                              <Film size={26} />
                            </div>
                          )}
                          <div className="blog-searxng-video-play-badge">
                            <Play size={12} fill="currentColor" />
                          </div>
                          <div className="blog-searxng-item-info">
                            <span className="blog-searxng-item-source">{res.source || "YouTube"}</span>
                            {res.title && <span className="blog-searxng-item-title">{res.title}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="blog-searxng-modal-footer">
                <span className="blog-searxng-disclaimer">
                  Vidéos sourcées en direct via le moteur YouTube de SearXNG.
                </span>
                <button
                  type="button"
                  className="secondary-button small-btn"
                  onClick={() => setSearxngVideoModal(null)}
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

