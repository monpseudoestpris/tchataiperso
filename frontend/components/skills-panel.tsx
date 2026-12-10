"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Brain, Check, LoaderCircle, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { api, errorMessage, skillToSlug, type Config, type Conversation, type SamplingParameters, type Skill } from "@/lib/api";
import { BrainInlineDialog, type BrainInlineDialogSpec } from "./brain-inline-dialog";
import { CreativityControl, formatCreativityBadge } from "@/components/creativity-control";

type SkillsPanelProps = {
  conversation: Conversation | null;
  model: string;
  config: Config | null;
  onClose: () => void;
  onConversationChange: (conversation: Conversation) => void;
  onRefreshConversations: () => Promise<void>;
  onSkillsChange?: (skills: Skill[]) => void;
};

const STARTER_TEMPLATES = [
  {
    name: "Professeur",
    slug: "prof",
    prompt: "Tu es un professeur pédagogue, structuré et bienveillant. Explique pas à pas avec des exemples concrets et vérifie la bonne compréhension.",
  },
  {
    name: "Richard Feynman",
    slug: "feynman",
    prompt: "Tu adoptes la méthode Feynman : explique chaque concept avec une clarté absolue, des analogies simples du quotidien et aucun jargon inutile.",
  },
  {
    name: "Revue de code",
    slug: "code",
    prompt: "Tu es un relecteur de code expérimenté. Analyse la rigueur, les performances, les cas limites et propose des améliorations précises.",
  },
];

export function SkillsPanel({ conversation, model, config, onClose, onConversationChange, onRefreshConversations, onSkillsChange }: SkillsPanelProps) {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [creativity, setCreativity] = useState<number | null>(null);
  const [samplingParams, setSamplingParams] = useState<SamplingParameters | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<BrainInlineDialogSpec | null>(null);
  const improveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      improveAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api<Skill[]>("/skills", { signal: controller.signal })
      .then(items => {
        setSkills(items);
        onSkillsChange?.(items);
      })
      .catch(err => { if (!controller.signal.aborted) setError(errorMessage(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [onSkillsChange]);

  const activeIds = conversation?.skills?.map(skill => skill.id) ?? [];

  function clearEditor() {
    setEditingId(null);
    setName("");
    setPrompt("");
    setCreativity(null);
    setSamplingParams(null);
  }

  function applyTemplate(tpl: { name: string; prompt: string }) {
    setEditingId(null);
    setName(tpl.name);
    setPrompt(tpl.prompt);
    setCreativity(null);
    setSamplingParams(null);
    setError("");
  }

  async function saveSkill(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || !prompt.trim()) return;
    setBusy("save"); setError("");
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        prompt: prompt.trim(),
        creativity,
        sampling_params: samplingParams,
      };
      if (editingId && creativity === null && samplingParams === null) {
        payload.clear_creativity = true;
      }
      const saved = await api<Skill>(editingId ? `/skills/${editingId}` : "/skills", {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      const next = editingId
        ? skills.map(item => item.id === saved.id ? saved : item)
        : [...skills, saved];
      setSkills(next);
      onSkillsChange?.(next);
      if (editingId && conversation?.skills?.some(item => item.id === saved.id)) {
        onConversationChange({ ...conversation, skills: conversation.skills.map(item => item.id === saved.id ? saved : item) });
      }
      clearEditor();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(""); }
  }

  const skillImproveModel = config?.skill_prompt_model || "google/gemini-4-hydrogen";
  const skillImproveModelName = config?.models?.find(m => m.id === skillImproveModel)?.name || "Gemini 4 Hydrogen";

  async function improvePrompt() {
    if (busy || !prompt.trim() || !config?.features.chat || config.demo_mode) return;
    improveAbortRef.current?.abort();
    const controller = new AbortController();
    improveAbortRef.current = controller;
    setBusy("improve"); setError("");
    try {
      const result = await api<{ prompt: string }>("/skills/improve", {
        method: "POST",
        body: JSON.stringify({ prompt: prompt.trim(), model: skillImproveModel }),
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setPrompt(result.prompt);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(errorMessage(err));
      }
    }
    finally {
      if (improveAbortRef.current === controller) {
        improveAbortRef.current = null;
        setBusy("");
      }
    }
  }

  async function toggleSkill(skill: Skill) {
    if (busy) return;
    const skillIds = activeIds.includes(skill.id) ? activeIds.filter(id => id !== skill.id) : [...activeIds, skill.id];
    if (skillIds.length > 8 || skillIds.reduce((total, id) => total + (skills.find(item => item.id === id)?.prompt.length ?? 0), 0) > 12000) {
      setError("Les compétences sélectionnées dépassent la limite de contexte.");
      return;
    }
    setBusy("selection"); setError("");
    try {
      const target = conversation ?? await api<Conversation>("/conversations", {
        method: "POST", body: JSON.stringify({ model }),
      });
      const selected = await api<Skill[]>(`/conversations/${target.id}/skills`, {
        method: "PATCH", body: JSON.stringify({ skill_ids: skillIds }),
      });
      onConversationChange({ ...target, skills: selected });
      await onRefreshConversations();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(""); }
  }

  function editSkill(skill: Skill) {
    setEditingId(skill.id);
    setName(skill.name);
    setPrompt(skill.prompt);
    setCreativity(skill.creativity ?? null);
    setSamplingParams(skill.sampling_params ?? null);
    setError("");
  }

  function deleteSkill(skill: Skill) {
    if (busy) return;
    setConfirmSpec({
      mode: "confirm",
      title: `Supprimer « ${skill.name} » ?`,
      description: "Cette compétence sera définitivement retirée de votre bibliothèque et des conversations associées.",
      confirmLabel: "Supprimer la compétence",
      cancelLabel: "Conserver",
      danger: true,
      onConfirm: async () => {
        setBusy("delete");
        setError("");
        try {
          await api(`/skills/${skill.id}`, { method: "DELETE" });
          const next = skills.filter(item => item.id !== skill.id);
          setSkills(next);
          onSkillsChange?.(next);
          if (conversation?.skills?.some(item => item.id === skill.id)) {
            onConversationChange({ ...conversation, skills: conversation.skills.filter(item => item.id !== skill.id) });
          }
          if (editingId === skill.id) clearEditor();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy("");
        }
      },
    });
  }

  return <aside className="skills-panel" aria-label="Compétences">
    <div className="skills-panel-heading">
      <div><span className="eyebrow">CONSIGNES PERSONNELLES</span><h2>Compétences</h2></div>
      <button type="button" className="icon-button" aria-label="Fermer les compétences" title="Fermer" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="skills-panel-body">
      <section className="skills-selection">
        <div className="skills-section-heading"><Brain size={17} /><h3>{conversation ? "Dans ce tchat" : "Pour ce tchat"}</h3><span>{activeIds.length}</span></div>
        <p>{conversation ? "Cochez les consignes à appliquer aux prochains messages." : "Choisir une compétence créera ce tchat et enregistrera la sélection."}</p>
        <div className="skills-mention-hint">
          <Sparkles size={13} />
          <span>Accès direct : tapez <code>@nom</code> (ex. <code>@prof</code> ou <code>@feynman</code>) dans n’importe quel message pour l’utiliser individuellement.</span>
        </div>
      </section>

      {error && <p className="skills-error" role="alert">{error}</p>}
      {loading ? <div className="skills-loading"><LoaderCircle className="spin" size={16} />Chargement…</div> : skills.length ? <ul className="skill-list">
        {skills.map(skill => {
          const creatBadge = formatCreativityBadge(skill.creativity, skill.sampling_params);
          return <li key={skill.id}>
          <div className="skill-list-heading">
            <label>
              <input type="checkbox" checked={activeIds.includes(skill.id)} disabled={!!busy} onChange={() => void toggleSkill(skill)} />
              <span>{skill.name}</span>
              <span className="skill-mention-badge" title={`Mentionnez cette compétence avec @${skillToSlug(skill.name)}`}>@{skillToSlug(skill.name)}</span>
              {creatBadge && <span className="skill-creativity-badge" title="Créativité spécifique associée à cette compétence">{creatBadge}</span>}
            </label>
            <div><button type="button" className="icon-button" aria-label={`Modifier ${skill.name}`} title="Modifier" disabled={!!busy} onClick={() => editSkill(skill)}><Pencil size={14} /></button><button type="button" className="icon-button" aria-label={`Supprimer ${skill.name}`} title="Supprimer" disabled={!!busy} onClick={() => void deleteSkill(skill)}><Trash2 size={14} /></button></div>
          </div>
          <p>{skill.prompt}</p>
        </li>;
        })}
      </ul> : <div className="skills-empty">
        <Brain size={21} />
        <p>Aucune compétence enregistrée.</p>
        <div className="skill-starter-templates">
          <p className="starter-label">Modèles prêts à l’emploi :</p>
          <div className="starter-chips">
            {STARTER_TEMPLATES.map(tpl => (
              <button key={tpl.slug} type="button" className="starter-chip" onClick={() => applyTemplate(tpl)}>
                <Plus size={12} /><span>{tpl.name} (<code>@{tpl.slug}</code>)</span>
              </button>
            ))}
          </div>
        </div>
      </div>}

      <form className="skill-editor" onSubmit={event => void saveSkill(event)}>
        <h3>{editingId ? "Modifier la compétence" : "Nouvelle compétence"}</h3>
        <label htmlFor="skill-name">Nom</label>
        <input id="skill-name" value={name} onChange={event => setName(event.target.value)} maxLength={100} placeholder="Ex. Rédaction concise" disabled={!!busy} />
        <label htmlFor="skill-prompt">Prompt</label>
        <textarea id="skill-prompt" value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={5000} rows={5} placeholder="Décrivez la manière de travailler que l’assistant doit suivre…" disabled={!!busy} />
        <div className="skill-editor-actions">
          <button
            type="button"
            className="skill-improve"
            disabled={!!busy || !prompt.trim() || !config?.features.chat || !!config.demo_mode}
            onClick={() => void improvePrompt()}
            title={
              config?.features.chat && !config.demo_mode
                ? `Enrichir et structurer le prompt avec ${skillImproveModelName}`
                : "Nécessite LLM_API_KEY et le mode IA réel"
            }
          >
            {busy === "improve" ? <LoaderCircle className="spin" size={14} /> : <Sparkles size={14} />}
            {busy === "improve" ? "Amélioration…" : "Améliorer avec l’IA"}
          </button>
          <span>{prompt.length}/5000</span>
        </div>
        {error && <p className="skills-error" role="alert">{error}</p>}
        <CreativityControl
          creativity={creativity}
          samplingParams={samplingParams}
          onChange={(nextCreat, nextParams) => {
            setCreativity(nextCreat);
            setSamplingParams(nextParams);
          }}
          model={model}
          models={config?.models ?? []}
          disabled={!!busy}
          compact={true}
        />
        <div className="skill-save-actions">
          {editingId && <button type="button" className="skill-cancel" disabled={!!busy} onClick={clearEditor}>Annuler</button>}
          <button type="submit" disabled={!!busy || !name.trim() || !prompt.trim()}>{busy === "save" ? <LoaderCircle className="spin" size={14} /> : editingId ? <Check size={14} /> : <Plus size={14} />}{editingId ? "Enregistrer" : "Créer"}</button>
        </div>
      </form>
    </div>
    <BrainInlineDialog spec={confirmSpec} onClose={() => setConfirmSpec(null)} />
  </aside>;
}