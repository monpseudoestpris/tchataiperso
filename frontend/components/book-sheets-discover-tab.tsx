"use client";

import { useEffect, useState } from "react";
import { BookmarkPlus, Compass, ExternalLink, Heart, Loader2, Search, Sparkles, Trash2 } from "lucide-react";

import type {
  BookPreferredLength,
  BookRecommendationsResult,
  BookReviewsDigest,
  BookTasteProfile,
} from "@/lib/books-api";
import {
  PREFERRED_LENGTH_OPTIONS,
  TASTE_GENRE_SUGGESTIONS,
  TASTE_MOOD_SUGGESTIONS,
} from "@/lib/books-helpers";

import styles from "./book-sheets-modal.module.css";

interface BookDiscoverTabProps {
  profile: BookTasteProfile | null;
  offline: boolean;
  onSaveProfile: (payload: {
    genres: string[];
    moods: string[];
    favorite_books: string[];
    favorite_authors: string[];
    dislikes: string;
    preferred_length: BookPreferredLength;
  }) => Promise<void>;
  onDiscover: (moodPrompt: string) => Promise<BookRecommendationsResult>;
  onLookupReviews: (title: string, author: string) => Promise<BookReviewsDigest>;
  onAddWishlist: (payload: { title: string; author: string; genre?: string; reason?: string }) => Promise<void>;
  onRemoveWishlist: (itemId: string) => Promise<void>;
  onCreateSheetFromBook: (title: string, author: string) => void;
}

function splitCommaList(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const DISCOVER_STEPS = [
  "1. Prise en compte de vos goûts",
  "2. Recherche SearXNG (critiques & sélections)",
  "3. Synthèse personnalisée (Gemini Helium)",
] as const;

export function BookDiscoverTab({
  profile,
  offline,
  onSaveProfile,
  onDiscover,
  onLookupReviews,
  onAddWishlist,
  onRemoveWishlist,
  onCreateSheetFromBook,
}: BookDiscoverTabProps) {
  const [genres, setGenres] = useState<string[]>(profile?.genres ?? []);
  const [moods, setMoods] = useState<string[]>(profile?.moods ?? []);
  const [favBooksText, setFavBooksText] = useState((profile?.favorite_books ?? []).join(", "));
  const [favAuthorsText, setFavAuthorsText] = useState((profile?.favorite_authors ?? []).join(", "));
  const [dislikes, setDislikes] = useState(profile?.dislikes ?? "");
  const [preferredLength, setPreferredLength] = useState<BookPreferredLength>(
    profile?.preferred_length ?? "any",
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);

  const [moodPrompt, setMoodPrompt] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discoverStep, setDiscoverStep] = useState(0);
  const [recs, setRecs] = useState<BookRecommendationsResult | null>(
    profile?.last_recommendations?.recommendations?.length ? profile.last_recommendations : null,
  );

  useEffect(() => {
    if (!discovering) return;
    const t1 = setTimeout(() => setDiscoverStep(1), 900);
    const t2 = setTimeout(() => setDiscoverStep(2), 4000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [discovering]);

  const [reviewTitle, setReviewTitle] = useState("");
  const [reviewAuthor, setReviewAuthor] = useState("");
  const [lookingUpReview, setLookingUpReview] = useState(false);
  const [reviewDigest, setReviewDigest] = useState<BookReviewsDigest | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  function toggleItem(list: string[], value: string, setter: (next: string[]) => void) {
    if (list.includes(value)) {
      setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  }

  async function handleSaveProfile() {
    setSavingProfile(true);
    setLocalError(null);
    try {
      await onSaveProfile({
        genres,
        moods,
        favorite_books: splitCommaList(favBooksText),
        favorite_authors: splitCommaList(favAuthorsText),
        dislikes,
        preferred_length: preferredLength,
      });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 2000);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Erreur d'enregistrement du profil.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleDiscover(evt: React.FormEvent) {
    evt.preventDefault();
    setDiscoverStep(0);
    setDiscovering(true);
    setLocalError(null);
    try {
      await onSaveProfile({
        genres,
        moods,
        favorite_books: splitCommaList(favBooksText),
        favorite_authors: splitCommaList(favAuthorsText),
        dislikes,
        preferred_length: preferredLength,
      });
      const result = await onDiscover(moodPrompt);
      setRecs(result);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Impossible de récupérer des idées de lectures.");
    } finally {
      setDiscovering(false);
    }
  }

  async function handleLookupReviews(evt: React.FormEvent) {
    evt.preventDefault();
    if (!reviewTitle.trim()) return;
    setLookingUpReview(true);
    setLocalError(null);
    try {
      const digest = await onLookupReviews(reviewTitle.trim(), reviewAuthor.trim());
      setReviewDigest(digest);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Impossible de récupérer les critiques SearXNG.");
    } finally {
      setLookingUpReview(false);
    }
  }

  const wishlist = profile?.wishlist ?? [];
  const ratedFavs = profile?.rated_favorites ?? [];

  return (
    <>
      {localError && <div className={styles.bannerError}>{localError}</div>}
      {offline && (
        <div className={styles.bannerWarn}>
          Mode hors-ligne actif : vous pouvez modifier votre profil de goûts, relire vos dernières idées en cache et gérer votre liste « À lire ». Les nouvelles recherches SearXNG reprendront en ligne.
        </div>
      )}

      {/* 1. Profil de goûts */}
      <section className={styles.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <Heart size={17} />
            Mes goûts de lecture
          </h3>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={savingProfile}
            onClick={() => void handleSaveProfile()}
          >
            {savingProfile ? "Enregistrement…" : profileSaved ? "Goûts enregistrés ✓" : "Enregistrer mes goûts"}
          </button>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Genres préférés</span>
          <div className={styles.chipRow}>
            {TASTE_GENRE_SUGGESTIONS.map((genre) => (
              <button
                key={genre}
                type="button"
                className={`${styles.chip} ${genres.includes(genre) ? styles.chipActive : ""}`}
                onClick={() => toggleItem(genres, genre, setGenres)}
              >
                {genre}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Ambiances & styles recherchés</span>
          <div className={styles.chipRow}>
            {TASTE_MOOD_SUGGESTIONS.map((mood) => (
              <button
                key={mood}
                type="button"
                className={`${styles.chip} ${moods.includes(mood) ? styles.chipActive : ""}`}
                onClick={() => toggleItem(moods, mood, setMoods)}
              >
                {mood}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span className={styles.label}>Livres aimés (séparés par virgules)</span>
            <input
              className={styles.input}
              value={favBooksText}
              onChange={(e) => setFavBooksText(e.target.value)}
              placeholder="Ex. Dune, L'Étranger, Le Comte de Monte-Cristo"
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Auteurs aimés</span>
            <input
              className={styles.input}
              value={favAuthorsText}
              onChange={(e) => setFavAuthorsText(e.target.value)}
              placeholder="Ex. Albert Camus, Stefan Zweig, Ursula K. Le Guin"
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Longueur souhaitée</span>
            <select
              className={styles.select}
              value={preferredLength}
              onChange={(e) => setPreferredLength(e.target.value as BookPreferredLength)}
            >
              {PREFERRED_LENGTH_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Ce que je préfère éviter</span>
            <input
              className={styles.input}
              value={dislikes}
              onChange={(e) => setDislikes(e.target.value)}
              placeholder="Ex. fins trop ouvertes, violence gratuite, longueurs"
            />
          </label>
        </div>

        {ratedFavs.length > 0 && (
          <p className={styles.muted} style={{ margin: 0 }}>
            <strong>Pris en compte automatiquement depuis vos fiches (≥ 4★) :</strong>{" "}
            {ratedFavs.map((b) => `${b.title} (${b.rating}★)`).join(", ")}
          </p>
        )}
      </section>

      {/* 2. Idées de lectures personnalisées (SearXNG) */}
      <form className={styles.card} onSubmit={(e) => void handleDiscover(e)}>
        <h3 className={styles.cardTitle}>
          <Compass size={17} />
          Idées de lectures personnalisées (SearXNG + Critiques)
        </h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            className={styles.input}
            style={{ flex: "1 1 260px" }}
            value={moodPrompt}
            onChange={(e) => setMoodPrompt(e.target.value)}
            placeholder="Envie du moment (optionnel) : ex. un classique court pour le Bac, un polar nordique immersif…"
          />
          <button type="submit" className={styles.primaryBtn} disabled={offline || discovering}>
            {discovering ? <Loader2 size={15} className={styles.spin} /> : <Sparkles size={15} />}
            {discovering ? "Recherche en cours…" : "Trouver des idées"}
          </button>
        </div>

        {discovering && (
          <div className={styles.loadingPanel} role="status" aria-live="polite">
            <div className={styles.loadingHeader}>
              <Loader2 size={16} className={styles.spin} />
              <span>Recherche d&apos;idées de lectures et critiques sur SearXNG…</span>
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressBar} />
            </div>
            <div className={styles.loadingSteps}>
              {DISCOVER_STEPS.map((label, idx) => (
                <span
                  key={label}
                  className={`${styles.loadingStep} ${idx <= discoverStep ? styles.loadingStepActive : ""}`}
                >
                  {label}
                </span>
              ))}
            </div>
            <div className={styles.grid2}>
              {[0, 1].map((idx) => (
                <div key={idx} className={styles.skeletonCard} aria-hidden="true">
                  <div className={styles.skeletonLine} style={{ width: "62%", height: 15 }} />
                  <div className={styles.skeletonLine} style={{ width: "38%" }} />
                  <div className={styles.skeletonLine} style={{ width: "95%" }} />
                  <div className={styles.skeletonLine} style={{ width: "84%" }} />
                </div>
              ))}
            </div>
          </div>
        )}

        {recs?.recommendations && recs.recommendations.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 8 }}>
            {recs.summary_intro && <p className={styles.prose}>{recs.summary_intro}</p>}
            <div className={styles.grid2}>
              {recs.recommendations.map((item, idx) => (
                <article key={`${item.title}-${idx}`} className={styles.card}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                    <div>
                      <strong>{item.title}</strong>
                      <div className={styles.muted}>
                        {item.author} {item.year ? `(${item.year})` : ""}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {item.genre && <span className={styles.badge}>{item.genre}</span>}
                      {item.length_label && <span className={styles.badge}>{item.length_label}</span>}
                    </div>
                  </div>
                  <p className={styles.prose}>{item.pitch}</p>
                  {item.why_it_matches && (
                    <p className={styles.muted} style={{ margin: 0 }}>
                      <strong>Pourquoi pour vous :</strong> {item.why_it_matches}
                    </p>
                  )}
                  {item.critiques_consensus && (
                    <p className={styles.muted} style={{ margin: 0 }}>
                      <strong>Critiques (SearXNG) :</strong> {item.critiques_consensus}
                    </p>
                  )}
                  {(item.pros.length > 0 || item.cons.length > 0) && (
                    <div style={{ fontSize: "0.8rem", display: "flex", flexDirection: "column", gap: 2 }}>
                      {item.pros.map((p, pIdx) => (
                        <span key={`p-${pIdx}`} style={{ color: "#15803d" }}>+ {p}</span>
                      ))}
                      {item.cons.map((c, cIdx) => (
                        <span key={`c-${cIdx}`} style={{ color: "#b45309" }}>± {c}</span>
                      ))}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, marginTop: "auto", paddingTop: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      onClick={() => onCreateSheetFromBook(item.title, item.author)}
                    >
                      Créer la fiche
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() =>
                        void onAddWishlist({
                          title: item.title,
                          author: item.author,
                          genre: item.genre,
                          reason: item.why_it_matches || item.pitch,
                        })
                      }
                    >
                      <BookmarkPlus size={14} />
                      À lire
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {recs.sources && recs.sources.length > 0 && (
              <details>
                <summary style={{ cursor: "pointer", fontSize: "0.82rem", fontWeight: 600 }}>
                  Sources SearXNG ({recs.sources.length})
                </summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
                  {recs.sources.map((src, idx) => (
                    <a
                      key={`${src.url}-${idx}`}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.sourceLink}
                      style={{ fontSize: "0.82rem" }}
                    >
                      {src.title} ({src.domain}) <ExternalLink size={11} style={{ display: "inline" }} />
                    </a>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </form>

      {/* 3. Radar Critiques d'un livre précis (SearXNG) */}
      <form className={styles.card} onSubmit={(e) => void handleLookupReviews(e)}>
        <h3 className={styles.cardTitle}>
          <Search size={17} />
          Radar Critiques d&apos;un livre (SearXNG)
        </h3>
        <div className={styles.formGrid}>
          <input
            className={styles.input}
            required
            value={reviewTitle}
            onChange={(e) => setReviewTitle(e.target.value)}
            placeholder="Titre du livre (ex. La Peste, Le Problème à trois corps)"
          />
          <input
            className={styles.input}
            value={reviewAuthor}
            onChange={(e) => setReviewAuthor(e.target.value)}
            placeholder="Auteur (optionnel)"
          />
          <button type="submit" className={styles.primaryBtn} disabled={offline || lookingUpReview}>
            {lookingUpReview ? <Loader2 size={14} className={styles.spin} /> : <Search size={14} />}
            {lookingUpReview ? "Recherche des critiques…" : "Chercher les critiques"}
          </button>
        </div>

        {lookingUpReview && (
          <div className={styles.loadingPanel} role="status" aria-live="polite">
            <div className={styles.loadingHeader}>
              <Loader2 size={16} className={styles.spin} />
              <span>Collecte des critiques presse et avis lecteurs sur SearXNG…</span>
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressBar} />
            </div>
          </div>
        )}

        {reviewDigest && (
          <div className={styles.card} style={{ marginTop: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div>
                <strong>{reviewDigest.title}</strong>{" "}
                {reviewDigest.author && <span className={styles.muted}>— {reviewDigest.author}</span>}
              </div>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>{reviewDigest.overall_sentiment}</span>
            </div>
            {reviewDigest.press_summary && (
              <p className={styles.prose}><strong>Presse & critique :</strong> {reviewDigest.press_summary}</p>
            )}
            {reviewDigest.readers_summary && (
              <p className={styles.prose}><strong>Avis lecteurs :</strong> {reviewDigest.readers_summary}</p>
            )}
            {reviewDigest.fit_verdict && (
              <div className={styles.quoteBox}>
                <strong>Adéquation avec vos goûts :</strong> {reviewDigest.fit_verdict}
              </div>
            )}
            <div className={styles.grid2}>
              {reviewDigest.strengths.length > 0 && (
                <div>
                  <strong style={{ color: "#15803d", fontSize: "0.84rem" }}>Points forts</strong>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                    {reviewDigest.strengths.map((s, idx) => (
                      <li key={idx} className={styles.prose}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {reviewDigest.weaknesses.length > 0 && (
                <div>
                  <strong style={{ color: "#b45309", fontSize: "0.84rem" }}>Réserves fréquentes</strong>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                    {reviewDigest.weaknesses.map((w, idx) => (
                      <li key={idx} className={styles.prose}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => onCreateSheetFromBook(reviewDigest.title, reviewDigest.author)}
              >
                Créer la fiche complète
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() =>
                  void onAddWishlist({
                    title: reviewDigest.title,
                    author: reviewDigest.author,
                    reason: reviewDigest.fit_verdict || reviewDigest.overall_sentiment,
                  })
                }
              >
                <BookmarkPlus size={14} />
                Ajouter à ma liste À lire
              </button>
            </div>
          </div>
        )}
      </form>

      {/* 4. Ma liste À lire (100 % hors-ligne) */}
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>
          <BookmarkPlus size={17} />
          Ma liste « À lire » ({wishlist.length})
        </h3>
        {wishlist.length === 0 ? (
          <p className={styles.muted}>Aucun livre enregistré pour plus tard.</p>
        ) : (
          <div className={styles.grid2}>
            {wishlist.map((item) => (
              <div key={item.id} className={styles.card}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <strong>{item.title}</strong>
                    {item.author && <div className={styles.muted}>{item.author}</div>}
                  </div>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    title="Retirer de la liste"
                    onClick={() => void onRemoveWishlist(item.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {item.reason && <p className={styles.muted} style={{ margin: 0 }}>{item.reason}</p>}
                <div>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => onCreateSheetFromBook(item.title, item.author)}
                  >
                    Créer la fiche
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
