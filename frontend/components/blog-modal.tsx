"use client";

import { useEffect, useState, type FormEvent } from "react";
import { StudioFullscreenButton, useStudioFullscreen } from "@/components/studio-modal-controls";
import {
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  CircleAlert,
  Clock,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Globe2,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  LoaderCircle,
  Maximize2,
  Newspaper,
  Palette,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  Video,
  Wand2,
  X,
} from "lucide-react";
import { VISUAL_STYLES_LIST } from "./web-page-modal";
import {
  BlogThemeCategoryPicker,
  FALLBACK_BLOG_THEME_CATEGORIES,
} from "./blog-theme-category-picker";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import {
  api,
  createBlog,
  deleteBlog,
  deleteBlogPost,
  errorMessage,
  fetchBlog,
  fetchBlogs,
  fetchBlogThemeCategories,
  improveBlogPrompt,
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
  type Source,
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

function getBlogTheme(themeId?: string): BlogThemeDef {
  return BLOG_THEMES.find(t => t.id === themeId) || BLOG_THEMES[0];
}

export function BlogModal({ onClose, initialPrompt = "", initialBlogId = null }: BlogModalProps) {
  const { isFullscreen, toggleFullscreen, backdropFsAttr, modalFsAttr } = useStudioFullscreen(false);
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
  const [createAutoRefresh, setCreateAutoRefresh] = useState(false);
  const [createTheme, setCreateTheme] = useState("sunset");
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

  // Style visuel (mêmes styles que les pages web), mémorisé par blog dans le navigateur
  const [visualStyle, setVisualStyle] = useState("");

  // Theme selection state for viewer
  const [isThemePickerOpen, setIsThemePickerOpen] = useState(false);

  // Edit title modal / inline
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Search filter
  const [filterQuery, setFilterQuery] = useState("");

  // Auto-refresh cooldown tracker per blog (10 minutes)

  // Copy indicator
  const [copied, setCopied] = useState(false);

  // View mode switcher: "cards" (encarts colorés) vs "text" (texte continu)
  const [viewMode, setViewMode] = useState<"cards" | "text">("cards");
  const [copiedCardIdx, setCopiedCardIdx] = useState<number | null>(null);

  // Lightbox modal state for viewing images in full screen
  const [lightboxCard, setLightboxCard] = useState<BlogCard | null>(null);

  // Active playing video inline index
  const [activePlayingVideoIdx, setActivePlayingVideoIdx] = useState<number | null>(null);

  // Fullscreen video player modal
  const [videoModalCard, setVideoModalCard] = useState<BlogCard | null>(null);

  // SearXNG web image search modal state
  const [searxngModal, setSearxngModal] = useState<{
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

  async function handleOpenSearxngImageSearch(card: BlogCard, cardIdx: number) {
    const q = card.title.replace(/[^\w\sà-üÀ-Ü-]/g, " ").trim().slice(0, 80) || activeBlog?.prompt || "";
    setSearxngModal({
      cardIdx,
      query: q,
      results: [],
      loading: true,
    });
    try {
      const items = await searchBlogImages(q);
      setSearxngModal(curr => (curr && curr.cardIdx === cardIdx ? { ...curr, results: items, loading: false } : curr));
    } catch (err) {
      setError(errorMessage(err));
      setSearxngModal(curr => (curr && curr.cardIdx === cardIdx ? { ...curr, loading: false } : curr));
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
    if (!searxngModal || !activePost || !activeBlog) return;
    const { cardIdx } = searxngModal;
    const imgUrl = img.img_src || img.thumbnail_src;
    if (!imgUrl) return;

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

  // Restore the saved visual style for the selected blog
  useEffect(() => {
    if (!selectedBlogId) return;
    let cancelled = false;
    let nextStyle = "";
    try {
      const saved = window.localStorage.getItem(`blog-vstyle:${selectedBlogId}`) ?? "";
      nextStyle = VISUAL_STYLES_LIST.some(s => s.id === saved) ? saved : "";
    } catch {
      nextStyle = "";
    }
    queueMicrotask(() => {
      if (!cancelled) setVisualStyle(nextStyle);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedBlogId]);

  function changeVisualStyle(value: string) {
    setVisualStyle(value);
    if (!selectedBlogId) return;
    try {
      if (value) window.localStorage.setItem(`blog-vstyle:${selectedBlogId}`, value);
      else window.localStorage.removeItem(`blog-vstyle:${selectedBlogId}`);
    } catch {
      /* stockage indisponible : le style reste valable pour la session */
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

  // Trigger refresh (manual or automatic on visit)
  async function triggerRefresh(blogId: string, isAuto = false) {
    if (busy === "refresh") return;
    setBusy("refresh");
    setError("");
    try {
      const res = await refreshBlog(blogId);
      setActiveBlog(res.blog);
      setSelectedPostId(res.new_post.id);
      setBlogs(current => current.map(b => (b.id === blogId ? res.blog : b)));
      showToast(isAuto ? "Nouvelle édition publiée automatiquement !" : "Édition actualisée avec succès via SearXNG !");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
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
    const prompt = createPrompt.trim();
    if (!prompt || busy) return;
    if (createCategories.length === 0) {
      setError("Veuillez sélectionner au moins une catégorie de contenu pour votre blog.");
      return;
    }
    setBusy("create");
    setError("");

    try {
      const created = await createBlog({
        prompt,
        title: createTitle.trim() || undefined,
        auto_refresh: createAutoRefresh,
        theme: createTheme,
        topic_category: createTopicCategory,
        categories: createCategories,
      });

      setBlogs(current => [created, ...current]);
      setActiveBlog(created);
      setSelectedBlogId(created.id);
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
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  // Switch theme for active blog independently (persisted in DB)
  async function handleSelectTheme(themeId: string) {
    if (!activeBlog) return;
    const previousTheme = activeBlog.theme;
    const updated = { ...activeBlog, theme: themeId };
    setActiveBlog(updated);
    setBlogs(current => current.map(b => (b.id === activeBlog.id ? updated : b)));
    setIsThemePickerOpen(false);
    const themeDef = getBlogTheme(themeId);
    showToast(`Thème « ${themeDef.name} » activé`);

    try {
      await updateBlog(activeBlog.id, { theme: themeId });
    } catch (err) {
      const reverted = { ...activeBlog, theme: previousTheme };
      setActiveBlog(reverted);
      setBlogs(current => current.map(b => (b.id === activeBlog.id ? reverted : b)));
      setError(errorMessage(err));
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

  // Handle delete single post
  async function handleDeletePost(blogId: string, postId: string) {
    if (!confirm("Supprimer cette édition du blog ?")) return;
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

  // Toggle auto refresh
  async function handleToggleAutoRefresh() {
    if (!activeBlog || busy) return;
    const nextVal = !activeBlog.auto_refresh;
    try {
      const updated = await updateBlog(activeBlog.id, { auto_refresh: nextVal });
      setActiveBlog(updated);
      setBlogs(current => current.map(b => (b.id === updated.id ? updated : b)));
      showToast(nextVal ? "Mise à jour automatique à chaque visite activée" : "Mise à jour automatique désactivée");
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

  const categoriesPresent = Array.from(
    new Set((activePost?.cards || []).map(c => c.category || "news"))
  );

  const visibleCards = (activePost?.cards || []).filter(c => {
    if (categoryFilter === "all") return true;
    return (c.category || "news") === categoryFilter;
  });

  return (
    <div
      className="modal-backdrop"
      data-studio-backdrop-fullscreen={backdropFsAttr}
      onClick={e => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="blog-modal"
        data-studio-modal-fullscreen={modalFsAttr}
        role="dialog"
        aria-modal="true"
        aria-label="Mes Blogs et actualités thématiques"
      >
        {/* Top Header */}
        <header className="blog-modal-header">
          <div className="blog-modal-header-left">
            <span className="blog-modal-header-icon">
              <Newspaper size={20} />
            </span>
            <div>
              <h2>Mes Blogs & Veille IA</h2>
              <p>Recherche web d’actualités via SearXNG et synthèses générées automatiquement</p>
            </div>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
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

        {/* Main Body with 2 panes */}
        <div className="blog-modal-body">
          {/* Left Sidebar: Blogs list & creation button */}
          <aside className="blog-sidebar">
            <div className="blog-sidebar-actions">
              <button
                type="button"
                className={`blog-create-btn ${isCreating ? "active" : ""}`}
                onClick={() => {
                  setIsCreating(true);
                  setError("");
                  setCreatePrompt("");
                  setCreateTitle("");
                }}
              >
                <Plus size={16} />
                <span>Nouveau blog</span>
              </button>
            </div>

            {blogs.length > 3 && (
              <div className="blog-search-box">
                <Search size={14} className="blog-search-icon" />
                <input
                  type="text"
                  placeholder="Filtrer mes blogs…"
                  value={filterQuery}
                  onChange={e => setFilterQuery(e.target.value)}
                  className="blog-search-input"
                />
              </div>
            )}

            <div className="blog-list-container">
              {loading ? (
                <div className="blog-loading-state">
                  <LoaderCircle size={20} className="spin" />
                  <span>Chargement de vos blogs…</span>
                </div>
              ) : filteredBlogs.length > 0 ? (
                <ul className="blog-nav-list" role="list">
                  {filteredBlogs.map(item => {
                    const isSelected = !isCreating && selectedBlogId === item.id;
                    return (
                      <li key={item.id} className="blog-nav-item-row">
                        <button
                          type="button"
                          className={`blog-nav-item ${isSelected ? "is-selected" : ""}`}
                          onClick={() => {
                            setIsCreating(false);
                            setSelectedBlogId(item.id);
                          }}
                        >
                          <div className="blog-nav-item-top">
                            <span className="blog-nav-title">
                              <span className="blog-nav-theme-emoji">{getBlogTheme(item.theme).emoji}</span>
                              <span>{item.title}</span>
                            </span>
                          </div>
                          <span className="blog-nav-prompt">🔍 {item.prompt}</span>
                          <div className="blog-nav-meta">
                            <span>{relativeTime(item.updated_at)}</span>
                            <span className="blog-editions-pill">
                              {item.posts_count} {item.posts_count > 1 ? "éditions" : "édition"}
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="blog-item-delete-btn"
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
                  <p>Créez votre premier blog d&apos;actualités thématiques.</p>
                </div>
              )}
            </div>
          </aside>

          {/* Right Main Pane */}
          <main className="blog-content-pane">
            {isCreating ? (
              /* --- NEW BLOG CREATION FORM --- */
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
                      Thème visuel du blog ({BLOG_THEMES.length} thèmes au choix)
                    </label>
                    <div className="blog-create-theme-grid">
                      {BLOG_THEMES.map(t => {
                        const isChosen = createTheme === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`blog-create-theme-chip ${isChosen ? "is-selected" : ""}`}
                            onClick={() => setCreateTheme(t.id)}
                            title={`Appliquer le thème ${t.name}`}
                          >
                            <span className="blog-theme-emoji">{t.emoji}</span>
                            <span className="blog-theme-chip-name">{t.name}</span>
                            <span
                              className="blog-theme-chip-dot"
                              style={{ background: `linear-gradient(135deg, ${t.primary}, ${t.secondary})` }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="blog-create-actions">
                    {blogs.length > 0 && (
                      <button
                        type="button"
                        className="blog-cancel-btn"
                        disabled={busy === "create"}
                        onClick={() => {
                          setIsCreating(false);
                          setError("");
                          if (blogs[0]) setSelectedBlogId(blogs[0].id);
                        }}
                      >
                        Annuler
                      </button>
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
            ) : blogLoading ? (
              <div className="blog-loading-viewer">
                <LoaderCircle size={28} className="spin" />
                <p>Chargement du blog et vérification des actualités…</p>
              </div>
            ) : activeBlog ? (
              /* --- BLOG VIEWER --- */
              <div
                className={`blog-reader-view blog-theme-${getBlogTheme(activeBlog.theme).id}`}
                data-vstyle={visualStyle || undefined}
              >
                {/* Blog Header & Controls */}
                <header className="blog-reader-header">
                  <div className="blog-reader-title-area">
                    {editingTitle ? (
                      <div className="blog-title-edit-row">
                        <input
                          type="text"
                          value={titleDraft}
                          onChange={e => setTitleDraft(e.target.value)}
                          className="blog-title-input"
                          maxLength={180}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="primary-button small-btn"
                          onClick={handleSaveTitle}
                          disabled={busy === "update"}
                        >
                          Enregistrer
                        </button>
                        <button
                          type="button"
                          className="secondary-button small-btn"
                          onClick={() => setEditingTitle(false)}
                        >
                          Annuler
                        </button>
                      </div>
                    ) : (
                      <div className="blog-title-display-row">
                        <h2>{activeBlog.title}</h2>
                        <button
                          type="button"
                          className="icon-button-subtle"
                          title="Modifier le titre"
                          onClick={() => {
                            setTitleDraft(activeBlog.title);
                            setEditingTitle(true);
                          }}
                        >
                          <Pencil size={14} />
                        </button>
                      </div>
                    )}
                    <div className="blog-reader-subrow">
                      <span className="blog-topic-pill" title="Requête web SearXNG">
                        <Globe2 size={12} />
                        <span>Recherche : {activeBlog.prompt}</span>
                      </span>
                      <span className="blog-updated-time">
                        <Clock size={12} />
                        <span>Dernière mise à jour : {relativeTime(activeBlog.updated_at)}</span>
                      </span>
                    </div>

                    <div className="blog-categories-pills-row">
                      {(() => {
                        const activeThemeCat =
                          themeCategoriesCatalog.find(
                            tc => tc.id === (activeBlog.topic_category || "general"),
                          ) || themeCategoriesCatalog[0];
                        if (!activeThemeCat) return null;
                        return (
                          <span
                            className="blog-active-cat-badge"
                            title={`Thème : ${activeThemeCat.label} (${activeThemeCat.sources.map(s => s.name).join(", ")})`}
                            style={{
                              borderColor: "var(--accent-primary, #B4532A)",
                              fontWeight: 600,
                            }}
                          >
                            <span>{activeThemeCat.emoji}</span>
                            <span>
                              Thème : {activeThemeCat.label} ({activeThemeCat.sources.length} sources)
                            </span>
                          </span>
                        );
                      })()}
                      {(activeBlog.categories || ["news"]).map(cid => {
                        const meta = BLOG_CATEGORIES.find(c => c.id === cid);
                        return (
                          <span key={cid} className="blog-active-cat-badge">
                            <span>{meta?.emoji || "📌"}</span>
                            <span>{meta?.label || cid}</span>
                          </span>
                        );
                      })}
                      <button
                        type="button"
                        className="blog-edit-cats-btn"
                        title="Modifier le thème, les sources, le prompt ou les rubriques pour les prochaines éditions"
                        onClick={() => {
                          setCategoriesDraft(activeBlog.categories || ["news"]);
                          setTopicCategoryDraft(activeBlog.topic_category || "general");
                          setPromptDraft(activeBlog.prompt || "");
                          setEditingCategories(open => !open);
                        }}
                      >
                        <Pencil size={11} />
                        <span>Thème, Prompt & Rubriques</span>
                      </button>
                    </div>

                    {editingCategories && (
                      <div className="blog-edit-categories-box">
                        <div className="blog-edit-categories-header">
                          <span>Paramètres de veille (Thème, Sources, Prompt & Rubriques) :</span>
                          <button
                            type="button"
                            className="icon-button-subtle"
                            onClick={() => setEditingCategories(false)}
                            aria-label="Fermer"
                          >
                            <X size={13} />
                          </button>
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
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
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 4,
                                fontWeight: 600,
                              }}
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
                              padding: "7px 10px",
                              borderRadius: 8,
                              fontSize: "0.8rem",
                              border: "1px solid var(--border-subtle, rgba(120,120,120,0.25))",
                              background: "var(--bg-canvas, transparent)",
                              color: "var(--text-primary, inherit)",
                            }}
                          />
                        </div>

                        <div style={{ marginBottom: 10 }}>
                          <BlogThemeCategoryPicker
                            categories={themeCategoriesCatalog}
                            selectedCategoryId={topicCategoryDraft}
                            onSelectCategory={catId => setTopicCategoryDraft(catId)}
                            disabled={busy === "update"}
                            compact
                          />
                        </div>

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
                                <span>{cat.emoji}</span>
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
                      </div>
                    )}
                  </div>

                  <div className="blog-reader-actions">
                    {/* Theme Selector Popover Button */}
                    <div className="blog-theme-selector-container">
                      <button
                        type="button"
                        className="blog-theme-trigger-btn"
                        onClick={() => setIsThemePickerOpen(open => !open)}
                        title="Changer le thème visuel du blog (21 thèmes au choix)"
                        aria-expanded={isThemePickerOpen}
                      >
                        <span
                          className="blog-theme-swatch"
                          style={{
                            background: `linear-gradient(135deg, ${getBlogTheme(activeBlog.theme).primary}, ${getBlogTheme(activeBlog.theme).secondary})`,
                          }}
                        />
                        <Palette size={13} />
                        <span className="blog-theme-trigger-label">
                          {getBlogTheme(activeBlog.theme).emoji} {getBlogTheme(activeBlog.theme).name}
                        </span>
                        <ChevronDown size={12} className={`blog-theme-chevron ${isThemePickerOpen ? "open" : ""}`} />
                      </button>

                      {isThemePickerOpen && (
                        <div className="blog-theme-popover" role="menu" aria-label="Choisir un thème visuel">
                          <div className="blog-theme-popover-header">
                            <div className="blog-theme-popover-title">
                              <Palette size={14} />
                              <span>Choisir le thème ({BLOG_THEMES.length} thèmes)</span>
                            </div>
                            <button
                              type="button"
                              className="blog-theme-popover-close"
                              onClick={() => setIsThemePickerOpen(false)}
                            >
                              <X size={13} />
                            </button>
                          </div>
                          <div className="blog-theme-grid">
                            {BLOG_THEMES.map(themeItem => {
                              const isActive = (activeBlog.theme || "sunset") === themeItem.id;
                              return (
                                <button
                                  key={themeItem.id}
                                  type="button"
                                  className={`blog-theme-option ${isActive ? "is-active" : ""}`}
                                  onClick={() => handleSelectTheme(themeItem.id)}
                                >
                                  <span className="blog-theme-emoji">{themeItem.emoji}</span>
                                  <div className="blog-theme-info">
                                    <span className="blog-theme-name">{themeItem.name}</span>
                                    <div className="blog-theme-palette-preview">
                                      <span style={{ backgroundColor: themeItem.primary }} />
                                      <span style={{ backgroundColor: themeItem.secondary }} />
                                      <span style={{ backgroundColor: themeItem.border }} />
                                    </div>
                                  </div>
                                  {isActive && <Check size={13} className="blog-theme-check" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Visual style (same styles as generated web pages) */}
                    <label className="blog-vstyle-trigger" title="Style visuel (identique aux pages web)">
                      <Sparkles size={13} />
                      <select
                        value={visualStyle}
                        onChange={e => changeVisualStyle(e.target.value)}
                        aria-label="Style visuel du blog"
                      >
                        <option value="">Style classique</option>
                        {VISUAL_STYLES_LIST.map(st => (
                          <option key={st.id} value={st.id}>{st.icon} {st.name}</option>
                        ))}
                      </select>
                    </label>

                    {/* Manual Refresh Button */}
                    <button
                      type="button"
                      className="blog-refresh-action-btn"
                      onClick={() => triggerRefresh(activeBlog.id)}
                      disabled={busy === "refresh"}
                      title="Lancer une recherche mondiale SearXNG et synthétiser une nouvelle édition"
                    >
                      <RefreshCw size={14} className={busy === "refresh" ? "spin" : ""} />
                      <span>{busy === "refresh" ? "Actualisation…" : "Actualiser les actus"}</span>
                    </button>

                    {/* Delete Blog Button */}
                    <button
                      type="button"
                      className="blog-delete-header-btn"
                      onClick={() => handleRequestDeleteBlog(activeBlog)}
                      title="Supprimer définitivement ce blog"
                    >
                      <Trash2 size={13} />
                      <span>Supprimer le blog</span>
                    </button>
                  </div>
                </header>

                {/* Live updating banner */}
                {busy === "refresh" && (
                  <div className="blog-live-banner" role="status">
                    <LoaderCircle size={16} className="spin" />
                    <span>
                      Recherche des dernières actualités en cours via SearXNG et rédaction de la nouvelle édition…
                    </span>
                  </div>
                )}

                {/* Editions timeline switcher */}
                {activeBlog.posts && activeBlog.posts.length > 1 && (
                  <nav className="blog-editions-bar" aria-label="Historique des éditions">
                    <span className="blog-editions-bar-label">
                      <Calendar size={13} />
                      <span>Éditions :</span>
                    </span>
                    <div className="blog-editions-scroll">
                      {activeBlog.posts.map((post, idx) => {
                        const isCurrent = post.id === activePost?.id;
                        return (
                          <button
                            key={post.id}
                            type="button"
                            className={`blog-edition-pill ${isCurrent ? "is-selected" : ""}`}
                            onClick={() => setSelectedPostId(post.id)}
                          >
                            <span>{idx === 0 ? "⚡ Dernière" : `Édition #${activeBlog.posts!.length - idx}`}</span>
                            <span className="blog-edition-date">{formatBlogDate(post.created_at)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </nav>
                )}

                {/* Post Content Area */}
                {activePost ? (
                  <article className="blog-article-wrapper">
                    {/* Article metadata bar */}
                    <div className="blog-article-top">
                      <div className="blog-article-meta">
                        <span className="blog-meta-item">
                          <Calendar size={13} />
                          <span>Publiée le {formatBlogDate(activePost.created_at)}</span>
                        </span>
                        {activePost.sources && activePost.sources.length > 0 && (
                          <span className="blog-meta-item">
                            <Globe2 size={13} />
                            <span>{activePost.sources.length} sources web analysées</span>
                          </span>
                        )}
                      </div>

                      <div className="blog-article-tools">
                        {activePost.cards && activePost.cards.length > 0 && (
                          <div className="blog-view-toggle" role="group" aria-label="Mode d'affichage">
                            <button
                              type="button"
                              className={`blog-view-btn ${viewMode === "cards" ? "is-active" : ""}`}
                              onClick={() => setViewMode("cards")}
                              title="Afficher sous la forme d'encarts colorés"
                            >
                              <LayoutGrid size={13} />
                              <span>Encarts ({activePost.cards.length})</span>
                            </button>
                            <button
                              type="button"
                              className={`blog-view-btn ${viewMode === "text" ? "is-active" : ""}`}
                              onClick={() => setViewMode("text")}
                              title="Afficher en texte continu"
                            >
                              <FileText size={13} />
                              <span>Texte</span>
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          className="blog-tool-btn"
                          onClick={() => handleCopyContent(activePost)}
                          title="Copier le texte en Markdown"
                        >
                          {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                          <span>{copied ? "Copié !" : "Copier"}</span>
                        </button>

                        {activeBlog.posts && activeBlog.posts.length > 1 && (
                          <button
                            type="button"
                            className="blog-tool-btn text-rose-600"
                            onClick={() => handleDeletePost(activeBlog.id, activePost.id)}
                            title="Supprimer cette édition spécifique"
                          >
                            <Trash2 size={14} />
                            <span>Supprimer</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Main Content: Cards Grid or Markdown Text */}
                    {viewMode === "cards" && activePost.cards && activePost.cards.length > 0 ? (
                      <div className="blog-cards-view">
                        {/* Lead Banner */}
                        <header className="blog-lead-banner">
                          <div className="blog-lead-badge">
                            <Globe2 size={13} />
                            <span>
                              {categoriesPresent.length > 1
                                ? `Magazine Mixte · ${activePost.cards.length} encarts (${categoriesPresent.map(cid => BLOG_CATEGORIES.find(c => c.id === cid)?.label || cid).join(" · ")})`
                                : `${BLOG_CATEGORIES.find(c => c.id === categoriesPresent[0])?.label || "Veille"} · ${activePost.cards.length} encarts documentés`}
                            </span>
                          </div>
                          <h1 className="blog-lead-title">{activePost.title}</h1>
                          {activePost.summary && <p className="blog-lead-summary">{activePost.summary}</p>}

                          {activePost.trends && activePost.trends.length > 0 && (
                            <div className="blog-lead-trends" aria-label="Grandes tendances clés">
                              <div className="blog-lead-trends-header">
                                <TrendingUp size={14} className="text-amber-500" />
                                <span>Grandes tendances & signaux clés</span>
                              </div>
                              <ul className="blog-lead-trends-list">
                                {activePost.trends.map((trend, tIdx) => (
                                  <li key={tIdx} className="blog-lead-trend-item">
                                    <span className="blog-lead-trend-bullet">#{tIdx + 1}</span>
                                    <span className="blog-lead-trend-text">{trend}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </header>

                        {/* Category Filter Tabs Bar if multiple categories present */}
                        {categoriesPresent.length > 1 && (
                          <nav className="blog-filter-tabs-bar" aria-label="Filtrer par catégorie">
                            <button
                              type="button"
                              className={`blog-filter-tab ${categoryFilter === "all" ? "is-active" : ""}`}
                              onClick={() => setCategoryFilter("all")}
                            >
                              <span>Tout afficher</span>
                              <span className="blog-filter-tab-count">{activePost.cards.length}</span>
                            </button>
                            {categoriesPresent.map(cid => {
                              const meta = BLOG_CATEGORIES.find(c => c.id === cid);
                              const count = activePost.cards!.filter(c => (c.category || "news") === cid).length;
                              return (
                                <button
                                  key={cid}
                                  type="button"
                                  className={`blog-filter-tab ${categoryFilter === cid ? "is-active" : ""}`}
                                  onClick={() => setCategoryFilter(cid)}
                                >
                                  <span>{meta?.emoji || "📌"} {meta?.label || cid}</span>
                                  <span className="blog-filter-tab-count">{count}</span>
                                </button>
                              );
                            })}
                          </nav>
                        )}

                        {/* Responsive Colored Cards Grid */}
                        <div className="blog-cards-grid">
                          {visibleCards.map((card, idx) => {
                            const colorClass = `theme-${card.color || "blue"}`;
                            const catMeta = BLOG_CATEGORIES.find(c => c.id === card.category);
                            const isVideoCard = card.category === "videos" || Boolean(card.video_embed_url || card.video_url);
                            const isPlayingInline = activePlayingVideoIdx === idx;
                            return (
                              <article key={idx} className={`blog-card ${colorClass} ${isVideoCard ? "is-video-card" : ""}`}>
                                {isVideoCard ? (
                                  isPlayingInline ? (
                                    <div className="blog-card-video-player-wrap">
                                      <iframe
                                        src={card.video_embed_url || card.video_url}
                                        title={card.title}
                                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                        allowFullScreen
                                        className="blog-card-video-iframe"
                                      />
                                      <button
                                        type="button"
                                        className="blog-card-video-player-close"
                                        onClick={e => {
                                          e.stopPropagation();
                                          setActivePlayingVideoIdx(null);
                                        }}
                                        title="Fermer le lecteur vidéo"
                                      >
                                        <X size={13} />
                                        <span>Fermer le lecteur</span>
                                      </button>
                                    </div>
                                  ) : (
                                    <div
                                      className="blog-card-media-wrap is-clickable blog-card-video-thumb-wrap"
                                      onClick={() => setActivePlayingVideoIdx(idx)}
                                      title="Cliquer pour lancer la vidéo dans le lecteur intégré"
                                    >
                                      {card.image_url ? (
                                        <img
                                          src={card.image_url}
                                          alt={card.title}
                                          className="blog-card-img"
                                          loading="lazy"
                                        />
                                      ) : (
                                        <div className="blog-card-video-placeholder-bg">
                                          <Film size={36} />
                                        </div>
                                      )}
                                      <div className="blog-card-play-overlay">
                                        <div className="blog-card-play-btn">
                                          <Play size={22} fill="currentColor" />
                                        </div>
                                        <span className="blog-card-play-label">Lire la vidéo</span>
                                      </div>
                                    </div>
                                  )
                                ) : (
                                  card.image_url && (
                                    <div
                                      className="blog-card-media-wrap is-clickable"
                                      onClick={() => setLightboxCard(card)}
                                      title="Cliquer pour afficher l'image en plein écran"
                                    >
                                      <img
                                        src={card.image_url}
                                        alt={card.title}
                                        className="blog-card-img"
                                        loading="lazy"
                                        onError={e => {
                                          (e.currentTarget.parentElement as HTMLElement)?.classList.add("hidden");
                                        }}
                                      />
                                      <div className="blog-card-media-hover-overlay">
                                        <Maximize2 size={16} />
                                        <span>Agrandir l&apos;image</span>
                                      </div>
                                    </div>
                                  )
                                )}
                                <div className="blog-card-top-bar">
                                  <div className="blog-card-badges">
                                    {catMeta && (
                                      <span className="blog-card-category-badge" title={`Rubrique : ${catMeta.label}`}>
                                        <span>{catMeta.emoji}</span>
                                        <span>{catMeta.label}</span>
                                      </span>
                                    )}
                                    <span className="blog-card-tag">{card.tag || (isVideoCard ? "🎬 Vidéo" : "Actualité")}</span>
                                  </div>
                                  <span className="blog-card-source" title={`Source média : ${card.source_name}`}>
                                    <Globe2 size={11} />
                                    <span>{card.source_name || (isVideoCard ? "YouTube" : "Média web")}</span>
                                  </span>
                                </div>

                                <h3 className="blog-card-title">{card.title}</h3>

                                <p className="blog-card-text">{card.text}</p>

                                <div className="blog-card-actions">
                                  {isVideoCard ? (
                                    <>
                                      <button
                                        type="button"
                                        className={`blog-card-action-btn blog-card-play-toggle-btn ${isPlayingInline ? "is-active" : ""}`}
                                        onClick={() => setActivePlayingVideoIdx(isPlayingInline ? null : idx)}
                                        title={isPlayingInline ? "Masquer le lecteur vidéo intégré" : "Lancer le lecteur vidéo intégré"}
                                      >
                                        <Play size={13} fill={isPlayingInline ? "none" : "currentColor"} />
                                        <span>{isPlayingInline ? "Masquer" : "Lecteur"}</span>
                                      </button>

                                      {(card.video_url || card.url) && (
                                        <a
                                          href={card.video_url || card.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="blog-card-link-btn"
                                          title={`Voir la vidéo sur ${card.source_name || "la plateforme"}`}
                                        >
                                          <span>Voir la vidéo</span>
                                          <ArrowUpRight size={14} />
                                        </a>
                                      )}

                                      <button
                                        type="button"
                                        className="blog-card-action-btn"
                                        onClick={() => setVideoModalCard(card)}
                                        title="Ouvrir le lecteur vidéo grand format"
                                      >
                                        <Maximize2 size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="blog-card-action-btn"
                                        onClick={() => handleOpenSearxngVideoSearch(card, idx)}
                                        title="Changer la vidéo via SearXNG"
                                      >
                                        <Film size={13} />
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <a
                                        href={card.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="blog-card-link-btn"
                                        title={`Consulter l'article original sur ${card.source_name}`}
                                      >
                                        <span>Consulter la source</span>
                                        <ArrowUpRight size={14} />
                                      </a>

                                      {card.image_url ? (
                                        <>
                                          <button
                                            type="button"
                                            className="blog-card-action-btn"
                                            onClick={() => setLightboxCard(card)}
                                            title="Voir l'image en plein écran"
                                          >
                                            <Maximize2 size={13} />
                                          </button>
                                          <button
                                            type="button"
                                            className="blog-card-action-btn"
                                            onClick={() => handleOpenSearxngImageSearch(card, idx)}
                                            title="Changer l'image web via SearXNG"
                                          >
                                            <ImageIcon size={13} />
                                          </button>
                                        </>
                                      ) : (
                                        <button
                                          type="button"
                                          className="blog-card-action-btn"
                                          onClick={() => handleOpenSearxngImageSearch(card, idx)}
                                          title="Rechercher une image web via SearXNG"
                                        >
                                          <ImageIcon size={13} />
                                        </button>
                                      )}
                                    </>
                                  )}

                                  <button
                                    type="button"
                                    className="blog-card-action-btn"
                                    onClick={() =>
                                      handleCopyCard(
                                        `${card.title}\n\n${card.text}\n\nSource (${card.source_name}) : ${card.video_url || card.url}`,
                                        idx
                                      )
                                    }
                                    title="Copier cet encart"
                                  >
                                    {copiedCardIdx === idx ? (
                                      <Check size={13} className="text-emerald-600" />
                                    ) : (
                                      <Copy size={13} />
                                    )}
                                  </button>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      /* Markdown Body fallback / continuous text */
                      <div className="blog-article-markdown markdown">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          rehypePlugins={[[rehypeKatex, { throwOnError: false }]]}
                          components={{
                            a: ({ href, children }) => (
                              <a href={href} target="_blank" rel="noopener noreferrer" className="blog-inline-link">
                                {children}
                                <ExternalLink size={12} className="blog-ext-icon" />
                              </a>
                            ),
                            pre: ({ children }) => (
                              <div className="code-block">
                                <div className="code-label">
                                  <span>Encart / Code</span>
                                </div>
                                <pre>{children}</pre>
                              </div>
                            ),
                            table: ({ children }) => (
                              <div className="table-scroll">
                                <table>{children}</table>
                              </div>
                            ),
                          }}
                        >
                          {formatMarkdownFromPost(activePost)}
                        </ReactMarkdown>
                      </div>
                    )}

                    {/* Web Sources section */}
                    {activePost.sources && activePost.sources.length > 0 && (
                      <section className="blog-sources-section">
                        <div className="blog-sources-header">
                          <Globe2 size={16} />
                          <h4>Sources web consultées via SearXNG</h4>
                        </div>
                        <div className="blog-sources-grid">
                          {activePost.sources.map((src, sIdx) => {
                            let domain = "";
                            try {
                              domain = new URL(src.url).hostname.replace(/^www\./, "");
                            } catch {
                              domain = "web";
                            }
                            return (
                              <a
                                key={sIdx}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="blog-source-card"
                              >
                                <div className="blog-source-domain">
                                  <span>{domain}</span>
                                  <ExternalLink size={12} />
                                </div>
                                <h5 className="blog-source-title">{src.title}</h5>
                                {src.snippet && <p className="blog-source-snippet">{src.snippet}</p>}
                              </a>
                            );
                          })}
                        </div>
                      </section>
                    )}
                  </article>
                ) : (
                  <div className="blog-empty-post">
                    <p>Aucune édition disponible pour le moment.</p>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => triggerRefresh(activeBlog.id)}
                      disabled={busy === "refresh"}
                    >
                      <RefreshCw size={15} />
                      <span>Générer la première édition</span>
                    </button>
                  </div>
                )}
              </div>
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
                    <h3 id="searxng-modal-title">Recherche d&apos;images web (SearXNG)</h3>
                    <p>Sélectionnez une image trouvée sur le web pour illustrer cet article</p>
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
                <iframe
                  src={videoModalCard.video_embed_url || videoModalCard.video_url}
                  title={videoModalCard.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="blog-lightbox-video-iframe"
                />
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

