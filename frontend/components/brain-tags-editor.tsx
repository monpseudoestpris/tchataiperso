"use client";

import { Plus, Tag, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import styles from "./brain-studio.module.css";

export interface BrainTagsEditorProps {
  tagsText: string;
  onChangeTagsText: (next: string) => void;
  existingThemes: string[];
}

const IGNORED_SUGGESTION_TAGS = new Set([
  "web",
  "import",
  "inbox",
  "journal",
  "vocal",
  "video",
  "vidéo",
  "youtube",
]);

function parseTags(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
        .filter(Boolean),
    ),
  );
}

export function BrainTagsEditor({
  tagsText,
  onChangeTagsText,
  existingThemes,
}: BrainTagsEditorProps) {
  const [inputVal, setInputVal] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const tags = useMemo(() => parseTags(tagsText), [tagsText]);

  const commitTags = (nextList: string[]) => {
    onChangeTagsText(nextList.join(", "));
  };

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, "").replace(/,+$/, "").toLowerCase();
    if (!clean) return;
    if (!tags.includes(clean)) {
      commitTags([...tags, clean]);
    }
    setInputVal("");
  };

  const removeTag = (tagToRemove: string) => {
    commitTags(tags.filter((t) => t !== tagToRemove));
  };

  const suggestions = useMemo(() => {
    const q = inputVal.trim().toLowerCase();
    const maxItems = q ? 6 : 5;
    return existingThemes
      .map((t) => t.trim().toLowerCase())
      .filter(
        (t) =>
          t &&
          !tags.includes(t) &&
          (q ? t.includes(q) : !IGNORED_SUGGESTION_TAGS.has(t)),
      )
      .slice(0, maxItems);
  }, [existingThemes, tags, inputVal]);

  return (
    <div className={styles.tagsEditorWrap}>
      <div className={styles.tagsEditorLabelRow}>
        <span className={styles.tagsEditorLabel}>
          <Tag size={12} aria-hidden="true" />
          <span>Thèmes &amp; Tags</span>
          <span className={styles.countBadge}>{tags.length}</span>
        </span>
        <span className={styles.tagsEditorHint}>Entrée ou virgule pour ajouter</span>
      </div>

      <div
        className={styles.tagsBox}
        onClick={() => inputRef.current?.focus()}
      >
        {tags.map((tag) => {
          const tone = getBrainThemeColor(tag);
          return (
            <span
              key={tag}
              className={styles.tagPill}
              style={{
                color: tone,
                borderColor: `color-mix(in srgb, ${tone} 42%, transparent)`,
                background: `color-mix(in srgb, ${tone} 13%, transparent)`,
              }}
            >
              <span
                className={styles.tagPillDot}
                style={{ background: tone }}
                aria-hidden="true"
              />
              <span>{tag}</span>
              <button
                type="button"
                className={styles.tagPillRemove}
                onClick={(e) => {
                  e.stopPropagation();
                  removeTag(tag);
                }}
                aria-label={`Retirer le thème ${tag}`}
                title={`Retirer ${tag}`}
              >
                <X size={11} aria-hidden="true" />
              </button>
            </span>
          );
        })}

        <input
          ref={inputRef}
          type="text"
          className={styles.tagsInlineInput}
          value={inputVal}
          onChange={(e) => {
            const val = e.target.value;
            if (val.includes(",")) {
              const parts = val.split(",");
              const last = parts.pop() ?? "";
              let next = [...tags];
              for (const p of parts) {
                const clean = p.trim().replace(/^#+/, "").toLowerCase();
                if (clean && !next.includes(clean)) next = [...next, clean];
              }
              commitTags(next);
              setInputVal(last);
            } else {
              setInputVal(val);
            }
          }}
          onKeyDown={(e) => {
            if (e.code === "Enter") {
              e.preventDefault();
              addTag(inputVal);
            } else if (e.code === "Backspace" && !inputVal && tags.length > 0) {
              removeTag(tags[tags.length - 1]);
            }
          }}
          onBlur={() => {
            if (inputVal.trim()) addTag(inputVal);
          }}
          placeholder={tags.length === 0 ? "Ajouter un thème ou un tag…" : "Ajouter…"}
          aria-label="Ajouter un thème ou un tag"
        />

        {inputVal.trim() && (
          <button
            type="button"
            className={styles.tagsAddBtn}
            onMouseDown={(e) => {
              e.preventDefault();
              addTag(inputVal);
            }}
            aria-label="Ajouter ce thème"
          >
            <Plus size={12} aria-hidden="true" />
            <span>Ajouter</span>
          </button>
        )}
      </div>

      {suggestions.length > 0 && (
        <div className={styles.tagsSuggestRow}>
          <span className={styles.tagsSuggestLabel}>Thèmes du coffre :</span>
          {suggestions.map((s) => {
            const tone = getBrainThemeColor(s);
            return (
              <button
                key={s}
                type="button"
                className={styles.tagSuggestChip}
                style={{
                  color: tone,
                  borderColor: `color-mix(in srgb, ${tone} 35%, transparent)`,
                  background: `color-mix(in srgb, ${tone} 8%, transparent)`,
                }}
                onClick={() => addTag(s)}
                title={`Ajouter le thème ${s}`}
              >
                <Plus size={10} aria-hidden="true" />
                <span>{s}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
