import type { SoundModelOption, SoundModelsCatalog } from "@/lib/api";

export type SoundStudioTab = "effects" | "music" | "voice" | "library";
export type SoundCategory = "all" | "cinema" | "scifi" | "nature" | "games" | "daily" | "horror";
export type MusicCategory = "all" | "cinema" | "lofi" | "synthwave" | "jazz" | "rock" | "electro" | "zen" | "classical" | "hiphop";

export const SOUND_FORMATS = [
  { id: "mp3_48000_192", name: "MP3 48 kHz (192 kbps — Studio Vertex AI)", badge: "Vertex HD", provider: "google_vertex" as const },
  { id: "wav_48000", name: "WAV 48 kHz Stéréo (Non compressé — Lyria)", badge: "WAV 48k", provider: "google_vertex" as const },
  { id: "wav_24000", name: "WAV 24 kHz (Studio Voix — Gemini TTS / Chirp 3)", badge: "WAV 24k", provider: "google_vertex" as const },
  { id: "mp3_44100_128", name: "MP3 44.1 kHz (128 kbps — Standard)", badge: "Standard", provider: "both" as const },
  { id: "mp3_44100_192", name: "MP3 44.1 kHz (192 kbps — Haute fidélité)", badge: "HD", provider: "elevenlabs" as const },
  { id: "mp3_44100_96", name: "MP3 44.1 kHz (96 kbps — Léger)", badge: "Compact", provider: "elevenlabs" as const },
  { id: "pcm_44100", name: "WAV / PCM 44.1 kHz (Non compressé — ElevenLabs)", badge: "Studio", provider: "elevenlabs" as const },
];

export const FALLBACK_SOUND_CATALOG: SoundModelsCatalog = {
  music: [
    {
      id: "google/lyria-4",
      name: "Google Lyria 4 (Vertex AI — Recommandé)",
      badge: "Lyria 4",
      provider: "google_vertex",
      desc: "Dernière génération Google (45 s–5 min, 48 kHz stéréo, chant multilingue ou instrumental, paroles & structure).",
      available: true,
      min_duration: 45,
      max_duration: 300,
      default_duration: 60,
      supports_vocals: true,
      supports_lyrics: true,
      supports_negative_prompt: true,
      supports_seed: false,
      default_format: "mp3_48000_192",
      multilingual: true,
    },
    {
      id: "google/lyria-3-pro-preview",
      name: "Google Lyria 3 Pro / 3.5 (Vertex AI)",
      badge: "Lyria 3 Pro",
      provider: "google_vertex",
      desc: "Compositions structurées jusqu'à 3 min avec intro/couplet/refrain et chant multilingue.",
      available: true,
      min_duration: 15,
      max_duration: 180,
      default_duration: 60,
      supports_vocals: true,
      supports_lyrics: true,
      supports_negative_prompt: true,
      supports_seed: false,
      default_format: "mp3_48000_192",
      multilingual: true,
    },
    {
      id: "google/lyria-3-clip-preview",
      name: "Google Lyria 3 Clip (Vertex AI — Rapide ~30 s)",
      badge: "Lyria 3 Clip",
      provider: "google_vertex",
      desc: "Clips musicaux rapides ~30 s pour jingles, extraits et prototypes avec ou sans voix.",
      available: true,
      min_duration: 10,
      max_duration: 30,
      default_duration: 30,
      supports_vocals: true,
      supports_lyrics: true,
      supports_negative_prompt: true,
      supports_seed: false,
      default_format: "mp3_48000_192",
      multilingual: true,
    },
    {
      id: "google/lyria-002",
      name: "Google Lyria 2 (Vertex AI — Instrumental 48 kHz WAV)",
      badge: "Lyria 2",
      provider: "google_vertex",
      desc: "Modèle instrumental Vertex AI stable (WAV 48 kHz ~30 s) avec negative_prompt et graine seed.",
      available: true,
      min_duration: 30,
      max_duration: 30,
      default_duration: 30,
      supports_vocals: false,
      supports_lyrics: false,
      supports_negative_prompt: true,
      supports_seed: true,
      default_format: "wav_48000",
      multilingual: false,
    },
    {
      id: "music_v1",
      name: "Eleven Music v1 (ElevenLabs — Standard)",
      badge: "v1",
      provider: "elevenlabs",
      desc: "Polyvalent, rapide et équilibré (3 s–5 min).",
      available: true,
      min_duration: 3,
      max_duration: 300,
      default_duration: 45,
      supports_vocals: true,
      supports_lyrics: true,
      supports_negative_prompt: false,
      supports_seed: false,
      default_format: "mp3_44100_128",
      multilingual: false,
    },
    {
      id: "music_v2_5",
      name: "Eleven Music v2.5 (ElevenLabs — Studio)",
      badge: "v2.5",
      provider: "elevenlabs",
      desc: "Arrangement dynamique et acoustique studio avancée ElevenLabs.",
      available: true,
      min_duration: 3,
      max_duration: 300,
      default_duration: 45,
      supports_vocals: true,
      supports_lyrics: true,
      supports_negative_prompt: false,
      supports_seed: false,
      default_format: "mp3_44100_128",
      multilingual: false,
    },
  ],
  voice: [
    {
      id: "google/gemini-3.8-flash-tts",
      name: "Gemini 3.8 Flash TTS (Vertex AI — Studio, Recommandé)",
      badge: "3.8 TTS",
      provider: "google_vertex",
      desc: "Synthèse vocale expressive de pointe, dialogue 2 voix natif et balises ([rire], [soupir], [chuchoté]).",
      available: true,
      supports_multi_speaker: true,
      supports_tone: true,
      supports_expressive_tags: true,
      default_format: "wav_24000",
    },
    {
      id: "google/gemini-3.8-flash-lite-tts",
      name: "Gemini 3.8 Flash-Lite TTS (Vertex AI — Rapide)",
      badge: "3.8 Lite",
      provider: "google_vertex",
      desc: "Variante rapide et économique pour lectures fluides et dialogues multi-voix.",
      available: true,
      supports_multi_speaker: true,
      supports_tone: true,
      supports_expressive_tags: true,
      default_format: "wav_24000",
    },
    {
      id: "google/gemini-2.5-pro-tts",
      name: "Gemini 2.5 Pro TTS (Vertex AI — Narration & Podcasts)",
      badge: "2.5 Pro",
      provider: "google_vertex",
      desc: "Voix posée et cohérente sur les longs récits, cours audio et podcasts.",
      available: true,
      supports_multi_speaker: true,
      supports_tone: true,
      supports_expressive_tags: false,
      default_format: "wav_24000",
    },
    {
      id: "google/gemini-2.5-flash-tts",
      name: "Gemini 2.5 Flash TTS (Vertex AI — GA Stable)",
      badge: "2.5 Flash",
      provider: "google_vertex",
      desc: "Modèle Vertex AI GA éprouvé, faible latence, Solo et 2 voix.",
      available: true,
      supports_multi_speaker: true,
      supports_tone: true,
      supports_expressive_tags: false,
      default_format: "wav_24000",
    },
    {
      id: "google/chirp3-hd",
      name: "Google Cloud Chirp 3 HD (Voix HD fluides)",
      badge: "Chirp 3 HD",
      provider: "google_vertex",
      desc: "Voix Cloud Text-to-Speech Chirp 3 haute définition à articulation très naturelle.",
      available: true,
      supports_multi_speaker: true,
      supports_tone: false,
      supports_expressive_tags: false,
      default_format: "wav_24000",
    },
  ],
  sound_effect: [
    {
      id: "eleven_text_to_sound_v2",
      name: "ElevenLabs Sound Effects v2 (Bruitages précis 0,5–30 s)",
      badge: "Eleven SFX",
      provider: "elevenlabs",
      desc: "Bruitages ponctuels réalistes, impacts, foley précis et boucles fluides.",
      available: true,
      min_duration: 0.5,
      max_duration: 30.0,
      default_duration: 4.0,
      supports_loop: true,
      supports_prompt_influence: true,
      supports_negative_prompt: false,
      supports_seed: false,
      default_format: "mp3_44100_128",
      multilingual: false,
    },
    {
      id: "google/lyria-3-clip-preview",
      name: "Google Lyria 3 Clip — Ambiances & Design Sonore (Vertex AI)",
      badge: "Lyria 3 Clip",
      provider: "google_vertex",
      desc: "Ambiances immersives, nappes et textures sonores non musicales (~30 s).",
      available: true,
      min_duration: 10,
      max_duration: 30,
      default_duration: 20,
      supports_loop: true,
      supports_prompt_influence: false,
      supports_negative_prompt: true,
      supports_seed: false,
      default_format: "mp3_48000_192",
      multilingual: true,
    },
    {
      id: "google/lyria-4",
      name: "Google Lyria 4 — Design Sonore Cinématique (Vertex AI)",
      badge: "Lyria 4",
      provider: "google_vertex",
      desc: "Paysages sonores détaillés, atmosphères cinéma et textures longues non musicales.",
      available: true,
      min_duration: 15,
      max_duration: 120,
      default_duration: 45,
      supports_loop: true,
      supports_prompt_influence: false,
      supports_negative_prompt: true,
      supports_seed: false,
      default_format: "mp3_48000_192",
      multilingual: true,
    },
    {
      id: "google/lyria-002",
      name: "Google Lyria 2 — Soundscape WAV 48 kHz (Vertex AI)",
      badge: "Lyria 2",
      provider: "google_vertex",
      desc: "Paysages acoustiques WAV 48 kHz (~30 s) avec negative_prompt et graine seed.",
      available: true,
      min_duration: 30,
      max_duration: 30,
      default_duration: 30,
      supports_loop: true,
      supports_prompt_influence: false,
      supports_negative_prompt: true,
      supports_seed: true,
      default_format: "wav_48000",
      multilingual: false,
    },
  ],
  voices: [
    { id: "Aoede", name: "Aoede", tone: "Légère & naturelle" },
    { id: "Kore", name: "Kore", tone: "Ferme & claire" },
    { id: "Zephyr", name: "Zephyr", tone: "Lumineuse & enjouée" },
    { id: "Puck", name: "Puck", tone: "Vive & dynamique" },
    { id: "Charon", name: "Charon", tone: "Grave & informative" },
    { id: "Fenrir", name: "Fenrir", tone: "Expressive & intense" },
    { id: "Leda", name: "Leda", tone: "Jeune & fluide" },
    { id: "Orus", name: "Orus", tone: "Posée & professionnelle" },
    { id: "Sulafat", name: "Sulafat", tone: "Chaleureuse & douce" },
  ],
  tones: [
    { id: "natural", label: "Naturel" },
    { id: "warm", label: "Chaleureux" },
    { id: "enthusiastic", label: "Dynamique" },
    { id: "calm", label: "Calme" },
    { id: "teacher", label: "Pédagogue" },
    { id: "storyteller", label: "Conteur" },
    { id: "podcast", label: "Podcast" },
    { id: "whisper", label: "Chuchoté" },
  ],
  languages: [
    { code: "fr-FR", label: "Français (France)" },
    { code: "en-US", label: "English (US)" },
    { code: "en-GB", label: "English (UK)" },
    { code: "es-ES", label: "Español" },
    { code: "de-DE", label: "Deutsch" },
    { code: "it-IT", label: "Italiano" },
    { code: "pt-BR", label: "Português (BR)" },
    { code: "ja-JP", label: "日本語" },
  ],
  providers: {
    google_vertex: true,
    elevenlabs: true,
  },
  defaults: {
    music: "google/lyria-4",
    voice: "google/gemini-3.8-flash-tts",
    sound_effect: "eleven_text_to_sound_v2",
  },
};

export const SUGGESTED_SOUNDS: { label: string; prompt: string; category: SoundCategory; duration: number }[] = [
  {
    label: "⚡ Impact cinématique lourd",
    prompt: "Massive cinematic braam impact with deep sub bass rumble, metallic reverberation and dramatic tension",
    category: "cinema",
    duration: 4.0,
  },
  {
    label: "🌧️ Pluie battante & orage lointain",
    prompt: "Heavy pouring rain on wet concrete with distant thunder rolling across the dark stormy sky",
    category: "nature",
    duration: 6.0,
  },
  {
    label: "🛸 Téléportation & laser sci-fi",
    prompt: "Futuristic plasma blaster firing a sharp high-energy laser pulse followed by spatial recharging hum",
    category: "scifi",
    duration: 2.5,
  },
  {
    label: "🚪 Grincement de porte en bois",
    prompt: "Heavy old wooden dungeon door slowly creaking open in a vast silent stone corridor",
    category: "daily",
    duration: 3.0,
  },
  {
    label: "🎮 Level up & succès magique",
    prompt: "Retro 8-bit sparkling chime fanfare celebrating victory and level progression with bright melodic tones",
    category: "games",
    duration: 2.0,
  },
  {
    label: "🗡️ Dégainement d'épée métallique",
    prompt: "Sharp steel blade sword quickly drawn from a leather scabbard with metallic ringing chime",
    category: "cinema",
    duration: 1.5,
  },
  {
    label: "🔥 Feu de camp crépitant",
    prompt: "Cozy campfire burning gently with wood sparks snapping, crackling embers and warm air whoosh",
    category: "nature",
    duration: 5.0,
  },
  {
    label: "👣 Pas sur gravier la nuit",
    prompt: "Slow deliberate footsteps crunching on loose gravel pathway in the dead of cold night",
    category: "horror",
    duration: 3.5,
  },
  {
    label: "🕰️ Tic-tac d'horloge ancienne",
    prompt: "Rhythmic mechanical antique pendulum clock ticking steadily in a quiet empty room",
    category: "daily",
    duration: 4.0,
  },
  {
    label: "🌊 Vagues sur galets",
    prompt: "Rhythmic ocean waves crashing onto pebble beach with water receding through smooth stones",
    category: "nature",
    duration: 5.0,
  },
];

export const SUGGESTED_MUSIC: { label: string; prompt: string; category: MusicCategory; duration: number; instrumental: boolean }[] = [
  {
    label: "🇫🇷 Chanson électro-pop française (Lyria 4)",
    prompt: "Chanson électro-pop française lumineuse à 116 BPM avec synthés analogiques chaleureux, basse funky et refrain entraînant sur les nuits d'été à Paris",
    category: "electro",
    duration: 60,
    instrumental: false,
  },
  {
    label: "🎬 Épopée symphonique de film",
    prompt: "Epic cinematic orchestral track with dramatic ostinato strings, brass swells, heavy taiko drums and soaring French horn melody",
    category: "cinema",
    duration: 60,
    instrumental: true,
  },
  {
    label: "🎧 Lo-Fi Chillhop d'étude",
    prompt: "Mellow lo-fi chillhop beat with dusty Rhodes electric piano chords, soft warm sub bass, crackling vinyl atmosphere and relaxed jazzy groove",
    category: "lofi",
    duration: 45,
    instrumental: true,
  },
  {
    label: "🕹️ Cyberpunk Synthwave 80s",
    prompt: "High-energy 80s retro synthwave with pulsing analog bassline, neon synth arpeggios, gated reverb drums and futuristic driving pace",
    category: "synthwave",
    duration: 45,
    instrumental: true,
  },
  {
    label: "🎹 Jazz Lounge feutré",
    prompt: "Smooth midnight jazz lounge ballad featuring delicate acoustic grand piano improvisation, gentle brushed drums and warm upright double bass",
    category: "jazz",
    duration: 60,
    instrumental: true,
  },
  {
    label: "🎸 Folk acoustique & Guitare",
    prompt: "Warm acoustic indie folk track with fingerpicked steel-string guitars, rustic cello accompaniment and gentle stomping wooden percussion",
    category: "rock",
    duration: 45,
    instrumental: true,
  },
  {
    label: "⚡ Deep House mélodique",
    prompt: "Euphoric melodic deep house groove at 124 BPM with bouncy sub bass, atmospheric vocal chops, shimmering synth plucks and punchy four-on-the-floor kick",
    category: "electro",
    duration: 60,
    instrumental: true,
  },
  {
    label: "🌿 Méditation & Bols tibétains",
    prompt: "Tranquil ambient meditation soundscape with singing bowls, soft ethereal drone pads, gentle bamboo wind chimes and distant mountain breeze",
    category: "zen",
    duration: 60,
    instrumental: true,
  },
  {
    label: "🎻 Adagio néoclassique poignant",
    prompt: "Deeply emotional neoclassical adagio with expressive solo cello, minimalist grand piano chords and tender soaring string quartet swell",
    category: "classical",
    duration: 60,
    instrumental: true,
  },
  {
    label: "🥁 Trap atmosphérique moderne",
    prompt: "Dark ambient trap instrumental featuring heavy gliding 808 sub bass, crisp rolling hi-hats, mysterious bell melodies and spaced-out reverb",
    category: "hiphop",
    duration: 45,
    instrumental: true,
  },
  {
    label: "🎤 Pop Indie lumineuse (Avec chant)",
    prompt: "Catchy indie pop song with uplifting acoustic guitar, bright melodic synth hooks, punchy drums and sweet expressive female vocals singing about summer road trips",
    category: "rock",
    duration: 60,
    instrumental: false,
  },
];

export const SUGGESTED_VOICES: {
  label: string;
  prompt: string;
  speakerMode: "single" | "dialogue";
  tone: string;
}[] = [
  {
    label: "🎙️ Intro Podcast (Solo dynamique)",
    prompt: "Bienvenue dans ce nouvel épisode ! Aujourd'hui, on explore comment l'intelligence artificielle compose de la musique en studio, note après note.",
    speakerMode: "single",
    tone: "podcast",
  },
  {
    label: "🗣️ Dialogue Duo Podcast (2 voix)",
    prompt: "Alice: Salut Marc, tu as écouté les derniers morceaux générés par Lyria 4 ?\nMarc: [rire] Oui, c'est bluffant ! La dynamique des cordes et la justesse des voix changent complètement la donne.\nAlice: Et en plus on peut piloter toute la structure directement depuis le studio.",
    speakerMode: "dialogue",
    tone: "podcast",
  },
  {
    label: "🎬 Voix-off Bande-annonce",
    prompt: "[pause] Dans un monde où chaque idée devient symphonie... une seule interface réunit le son, la voix et la musique.",
    speakerMode: "single",
    tone: "storyteller",
  },
  {
    label: "📚 Explication Pédagogique",
    prompt: "Pour bien retenir le théorème de Pythagore, imaginez trois carrés posés contre les côtés d'un triangle rectangle : la surface du plus grand égale toujours la somme des deux autres.",
    speakerMode: "single",
    tone: "teacher",
  },
];

export const VOICE_EXPRESSIVE_TAGS = ["[rire]", "[soupir]", "[chuchoté]", "[pause]"];

export const SFX_DURATION_PRESETS = [
  { value: 0, label: "Auto (IA)" },
  { value: 1.5, label: "1.5s" },
  { value: 3.0, label: "3s" },
  { value: 5.0, label: "5s" },
  { value: 10.0, label: "10s" },
  { value: 15.0, label: "15s" },
  { value: 20.0, label: "20s" },
];

export const MUSIC_DURATION_PRESETS = [
  { value: 0, label: "Auto (IA)" },
  { value: 15, label: "15s" },
  { value: 30, label: "30s" },
  { value: 45, label: "45s" },
  { value: 60, label: "1 min" },
  { value: 90, label: "1:30" },
  { value: 120, label: "2 min" },
  { value: 180, label: "3 min" },
  { value: 240, label: "4 min" },
];

export function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function isGoogleSoundModel(modelId?: string | null): boolean {
  if (!modelId) return false;
  const low = modelId.trim().toLowerCase();
  return low.startsWith("google/") || low.startsWith("lyria-") || low.startsWith("gemini-") || low.startsWith("chirp");
}

export function getProviderBadgeLabel(modelId?: string | null, provider?: string | null, soundType?: string | null): string {
  if (provider === "google_vertex" || soundType === "voice" || isGoogleSoundModel(modelId)) {
    const bare = (modelId || "").replace(/^google\//i, "");
    if (bare.includes("lyria-4")) return "Vertex AI · Lyria 4";
    if (bare.includes("lyria-3-pro")) return "Vertex AI · Lyria 3 Pro";
    if (bare.includes("lyria-3-clip")) return "Vertex AI · Lyria 3 Clip";
    if (bare.includes("lyria-002")) return "Vertex AI · Lyria 2";
    if (bare.includes("chirp3")) return "Google Cloud · Chirp 3 HD";
    if (bare.includes("3.8-flash-lite")) return "Vertex AI · Gemini 3.8 Lite TTS";
    if (bare.includes("3.8-flash")) return "Vertex AI · Gemini 3.8 TTS";
    if (bare.includes("2.5-pro")) return "Vertex AI · Gemini 2.5 Pro TTS";
    if (bare.includes("2.5-flash")) return "Vertex AI · Gemini 2.5 TTS";
    return "Google Vertex AI";
  }
  if (modelId === "music_v2_5") return "ElevenLabs · Music v2.5";
  if (modelId === "music_v1") return "ElevenLabs · Music v1";
  return "ElevenLabs";
}

export function getFormatsForModel(model?: SoundModelOption | null) {
  if (!model) return SOUND_FORMATS;
  if (model.provider === "google_vertex") {
    if (model.id.includes("lyria-002") || model.id.includes("tts") || model.id.includes("chirp")) {
      return SOUND_FORMATS.filter(f => f.id === "wav_48000" || f.id === "wav_24000");
    }
    return SOUND_FORMATS.filter(f => f.provider === "google_vertex" || f.provider === "both");
  }
  return SOUND_FORMATS.filter(f => f.provider === "elevenlabs" || f.provider === "both");
}

export function pickDefaultModelId(models: SoundModelOption[], preferredDefault?: string): string {
  if (preferredDefault) {
    const match = models.find(m => m.id === preferredDefault && m.available);
    if (match) return match.id;
  }
  const firstAvailable = models.find(m => m.available);
  if (firstAvailable) return firstAvailable.id;
  return preferredDefault || models[0]?.id || "";
}
