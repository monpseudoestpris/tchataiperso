"use client";

import { LayoutGrid } from "lucide-react";
import {
  ALL_USER_MODULE_IDS,
  USER_MODULE_CATEGORIES,
  USER_MODULE_SPECS,
  isModuleEnabled,
  toggleDisabledModule,
  type UserModuleId,
} from "@/lib/user-modules";
import styles from "./settings-modules-section.module.css";

interface SettingsModulesSectionProps {
  disabledModules: readonly UserModuleId[];
  onChange: (nextDisabled: UserModuleId[]) => void;
  disabled?: boolean;
}

export function SettingsModulesSection({
  disabledModules,
  onChange,
  disabled = false,
}: SettingsModulesSectionProps) {
  const activeCount = ALL_USER_MODULE_IDS.length - disabledModules.length;
  const allEnabled = disabledModules.length === 0;
  const noneEnabled = disabledModules.length === ALL_USER_MODULE_IDS.length;

  return (
    <section className="settings-section" aria-labelledby="settings-modules-title">
      <div className="settings-section-header">
        <div className="settings-section-title-wrap">
          <span className="settings-section-icon">
            <LayoutGrid size={18} />
          </span>
          <div>
            <h3 id="settings-modules-title">Modules &amp; Studios actifs</h3>
            <p>
              Choisissez les modules visibles dans votre interface et proposés à l’IA. Décocher un module le masque
              sans supprimer vos données.
            </p>
          </div>
        </div>
        <div className={styles.headerActions}>
          <span className={styles.counterBadge}>
            {activeCount} / {ALL_USER_MODULE_IDS.length} actifs
          </span>
          <button
            type="button"
            className={styles.quickBtn}
            disabled={disabled || allEnabled}
            onClick={() => onChange([])}
          >
            Tout activer
          </button>
          <button
            type="button"
            className={styles.quickBtn}
            disabled={disabled || noneEnabled}
            onClick={() => onChange([...ALL_USER_MODULE_IDS])}
          >
            Tout désactiver
          </button>
        </div>
      </div>

      <div className={styles.categoriesStack}>
        {USER_MODULE_CATEGORIES.map((category) => {
          const items = USER_MODULE_SPECS.filter((m) => m.category === category.id);
          return (
            <div key={category.id} className={styles.categoryBlock}>
              <h4 className={styles.categoryTitle}>{category.label}</h4>
              <div className={styles.grid}>
                {items.map((mod) => {
                  const checked = isModuleEnabled(disabledModules, mod.id);
                  return (
                    <label
                      key={mod.id}
                      className={`${styles.itemLabel} ${!checked ? styles.itemDisabled : ""}`}
                    >
                      <input
                        type="checkbox"
                        className={styles.checkbox}
                        checked={checked}
                        disabled={disabled}
                        onChange={(e) =>
                          onChange(toggleDisabledModule(disabledModules, mod.id, e.target.checked))
                        }
                      />
                      <span className={styles.itemText}>
                        <span className={styles.itemTitle}>{mod.title}</span>
                        <span className={styles.itemDesc}>{mod.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
