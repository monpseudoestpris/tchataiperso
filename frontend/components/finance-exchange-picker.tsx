"use client";

import { Check, Download, LoaderCircle, Plus, RefreshCw, Search, X } from "lucide-react";
import { useMemo, useState } from "react";

import styles from "./finance-sync-panel.module.css";

export type ExchangePickerItem = {
  code: string;
  label: string;
  country?: string;
  flag?: string;
  currency?: string;
  marketZone?: string;
  operatingMic?: string;
  searchTerms?: string;
  countLabel: string;
  active?: boolean;
};

type ZoneFilterKey = "all" | "europe" | "north_america" | "asia_pacific" | "latin_america" | "mea";

const ZONE_FILTERS: Array<{ key: ZoneFilterKey; label: string }> = [
  { key: "all", label: "Toutes" },
  { key: "europe", label: "Europe" },
  { key: "north_america", label: "Amérique du Nord" },
  { key: "asia_pacific", label: "Asie-Pacifique" },
  { key: "latin_america", label: "Amérique latine" },
  { key: "mea", label: "Moyen-Orient & Afrique" },
];

const VALID_EXCHANGE_CODE_RE = /^[A-Z0-9_-]{1,12}$/;

function foldSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function cleanDisplayTitle(code: string, rawLabel: string): string {
  const prefix = `${code} · `;
  if (rawLabel.toUpperCase().startsWith(prefix.toUpperCase())) {
    return rawLabel.slice(prefix.length).trim();
  }
  return rawLabel;
}

type FinanceExchangePickerProps = {
  items: ExchangePickerItem[];
  mode: "add" | "toggle";
  placeholder?: string;
  allowZoneFilter?: boolean;
  allowCustomCode?: boolean;
  disabled?: boolean;
  refreshingList?: boolean;
  onSelectCode: (code: string) => void;
  onLoadCodeNow?: (code: string) => void;
  onRefreshList?: () => void;
  onClose?: () => void;
};

export function FinanceExchangePicker({
  items,
  mode,
  placeholder = "Rechercher parmi toutes les bourses EODHD (nom, code, MIC, pays, devise : ex. WAR, Varsovie, TSE, SW, PLN…)",
  allowZoneFilter = true,
  allowCustomCode = true,
  disabled = false,
  refreshingList = false,
  onSelectCode,
  onLoadCodeNow,
  onRefreshList,
  onClose,
}: FinanceExchangePickerProps) {
  const [query, setQuery] = useState("");
  const [zone, setZone] = useState<ZoneFilterKey>("all");

  const zoneCounts = useMemo(() => {
    const counts: Record<ZoneFilterKey, number> = {
      all: items.length,
      europe: 0,
      north_america: 0,
      asia_pacific: 0,
      latin_america: 0,
      mea: 0,
    };
    for (const item of items) {
      const z = (item.marketZone || "") as ZoneFilterKey;
      if (z === "europe" || z === "north_america" || z === "asia_pacific" || z === "latin_america" || z === "mea") {
        counts[z] += 1;
      } else if (item.marketZone === "eurozone") {
        counts.europe += 1;
      }
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const needle = foldSearch(query);
    const tokens = needle ? needle.split(/\s+/).filter(Boolean) : [];
    return items.filter(item => {
      if (allowZoneFilter && zone !== "all") {
        const itemZone = item.marketZone === "eurozone" ? "europe" : item.marketZone || "";
        if (itemZone !== zone) return false;
      }
      if (tokens.length === 0) return true;
      const haystack = foldSearch(
        `${item.code} ${item.label} ${item.country || ""} ${item.currency || ""} ${item.operatingMic || ""} ${item.searchTerms || ""}`,
      );
      return tokens.every(tok => haystack.includes(tok));
    });
  }, [allowZoneFilter, items, query, zone]);

  const customCandidate = useMemo(() => {
    if (!allowCustomCode) return null;
    const candidate = query.trim().toUpperCase();
    if (!candidate || !VALID_EXCHANGE_CODE_RE.test(candidate)) return null;
    if (["ALL", "INDX"].includes(candidate)) return null;
    const exactExists = items.some(it => it.code.toUpperCase() === candidate);
    return exactExists ? null : candidate;
  }, [allowCustomCode, items, query]);

  return (
    <div
      className={styles.addDrawer}
      onKeyDown={e => {
        if (e.key === "Escape" && onClose) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className={styles.pickerTopBar}>
        <div className={styles.pickerSearchWrap}>
          <Search size={13} className={styles.pickerSearchIcon} aria-hidden="true" />
          <input
            type="text"
            className={styles.input}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={placeholder}
            aria-label="Rechercher une place boursière EODHD"
          />
          {query && (
            <button
              type="button"
              className={styles.removeIconBtn}
              onClick={() => setQuery("")}
              aria-label="Effacer la recherche"
              title="Effacer la recherche"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className={styles.rowActions}>
          <span className={styles.pickerCountMeta}>
            {filteredItems.length.toLocaleString("fr-FR")} / {items.length.toLocaleString("fr-FR")} bourses
          </span>
          {onRefreshList && (
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={disabled || refreshingList}
              onClick={onRefreshList}
              title="Rafraîchir la liste officielle des bourses depuis l'API EODHD (/api/exchanges-list/)"
            >
              {refreshingList ? <LoaderCircle size={12} className="spin" /> : <RefreshCw size={12} />}
              <span>Liste EODHD</span>
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={onClose}
              aria-label="Fermer le sélecteur de bourses"
            >
              <X size={12} />
              <span>Fermer</span>
            </button>
          )}
        </div>
      </div>

      {allowZoneFilter && items.some(it => Boolean(it.marketZone)) && (
        <div className={styles.pickerZones} role="group" aria-label="Filtrer par région géographique">
          {ZONE_FILTERS.map(zf => {
            const count = zoneCounts[zf.key];
            if (zf.key !== "all" && count === 0) return null;
            const isSelected = zone === zf.key;
            return (
              <button
                key={zf.key}
                type="button"
                aria-pressed={isSelected}
                className={`${styles.zonePill} ${isSelected ? styles.zonePillActive : ""}`}
                onClick={() => setZone(zf.key)}
              >
                <span>{zf.label}</span>
                <span className={styles.zonePillCount}>{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className={styles.pickerEmpty}>
          <span>Aucune bourse EODHD de la liste ne correspond à « {query.trim()} ».</span>
          {customCandidate && (
            <div className={styles.rowActions}>
              <button
                type="button"
                className={styles.loadBtn}
                disabled={disabled}
                onClick={() => {
                  onSelectCode(customCandidate);
                  setQuery("");
                }}
              >
                <Plus size={12} />
                <span>Ajouter le code « {customCandidate} »</span>
              </button>
              {onLoadCodeNow && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={disabled}
                  onClick={() => {
                    onLoadCodeNow(customCandidate);
                    setQuery("");
                  }}
                >
                  <Download size={12} />
                  <span>Charger « {customCandidate} » maintenant</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className={styles.pickerGrid}>
          {filteredItems.map(item => {
            const active = Boolean(item.active);
            const displayName = cleanDisplayTitle(item.code, item.label);
            const metaParts = [item.country, item.currency, item.operatingMic, item.countLabel].filter(Boolean);
            return (
              <div
                key={item.code}
                className={`${styles.pickerCard} ${active ? styles.pickerCardActive : ""}`}
              >
                <button
                  type="button"
                  className={styles.pickerCardMainBtn}
                  disabled={disabled}
                  aria-pressed={mode === "toggle" ? active : undefined}
                  onClick={() => onSelectCode(item.code)}
                  title={
                    mode === "toggle"
                      ? `${active ? "Retirer" : "Inclure"} ${displayName} (${item.code})`
                      : `Ajouter ${displayName} (${item.code}) à vos sources`
                  }
                >
                  <div className={styles.pickerCardTop}>
                    <span className={styles.pickerCardTitle}>
                      {item.flag && <span aria-hidden="true">{item.flag}</span>}
                      <span>{displayName}</span>
                    </span>
                    <span className={styles.pickerCardBadges}>
                      <span className={styles.codeBadge}>{item.code}</span>
                      {mode === "toggle" ? (
                        active ? (
                          <Check size={12} aria-hidden="true" />
                        ) : (
                          <Plus size={12} aria-hidden="true" />
                        )
                      ) : (
                        <Plus size={12} aria-hidden="true" />
                      )}
                    </span>
                  </div>
                  <span className={styles.pickerCardMeta}>{metaParts.join(" · ")}</span>
                </button>
                {onLoadCodeNow && mode === "add" && (
                  <button
                    type="button"
                    className={styles.pickerQuickLoadBtn}
                    disabled={disabled}
                    onClick={() => onLoadCodeNow(item.code)}
                    aria-label={`Charger immédiatement ${displayName} (${item.code})`}
                    title={`Ajouter et charger tout de suite ${displayName} (${item.code})`}
                  >
                    <Download size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {customCandidate && filteredItems.length > 0 && (
        <div className={styles.addForm}>
          <span className={styles.sourceMeta}>Code EODHD personnalisé :</span>
          <button
            type="button"
            className={styles.loadBtn}
            disabled={disabled}
            onClick={() => {
              onSelectCode(customCandidate);
              setQuery("");
            }}
          >
            <Plus size={12} />
            <span>Ajouter « {customCandidate} »</span>
          </button>
          {onLoadCodeNow && (
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={disabled}
              onClick={() => {
                onLoadCodeNow(customCandidate);
                setQuery("");
              }}
            >
              <Download size={12} />
              <span>Charger tout de suite</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
