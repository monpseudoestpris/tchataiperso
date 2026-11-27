# HANDOFF.md — Routeur de Session

## 1. Aperçu du Projet
**cLAIr** (`tchataiperso`) est une plateforme de tchat IA multi-fournisseurs (Google Cloud Vertex/Gemini natif, OpenRouter, Mistral OCR/Voxtral, Ideogram, ElevenLabs, EODHD) articulée autour d'un backend **FastAPI / SQLAlchemy 2 / Alembic / SQLite WAL** (`backend/`) et d'un frontend **Next.js 16 / React 19 / TypeScript** (`frontend/`). Les concepts métier et choix d'architecture sont figés dans `GLOSSARY.md` et `docs/adr/0001..0010`.

## 2. Santé de Référence
- **Backend `pytest` complet** (`HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests -q`) : **PASS** (`732 passed, 0 failed`).
- **Frontend `typecheck`** (`npm --prefix frontend run typecheck`) : **PASS** (`0 error`).
- **Frontend `lint` ciblé** (`frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0`) : **PASS** (`0 error, 0 warning` sur tous les modules récents).
- **Frontend `test`** (`npm --prefix frontend test`) : **PASS** (`59 passed, 0 failed`).
- **Frontend `build`** (`npm --prefix frontend run build`) : **PASS** (`next build` Turbopack OK).

## 3. Plan Actif
- Aucun (`plan/2026-11-27/mode-jarvis.md` terminé `T1..T8`).

## 4. Travaux Ponctuels Récents
- **Correctif rendu KaTeX pour les devises `\$` dans les formules du tchat** : extraction canonique de `normalizeMathMarkdown` dans `frontend/lib/math-markdown.ts` (ré-exportée par `chat-attachment-analysis.tsx` et `math-markdown.tsx`), remplacement déterministe des `\$` à l'intérieur des formules `$...$`, `$$...$$`, `\(...\)` et `\[...\]` par `{\char36}` afin que `remark-math` ne confonde plus `\$$` / `\$` avec des délimiteurs de fermeture, couvert par `frontend/tests/math-markdown.test.mjs`.
- **Accès HTTPS LAN automatique pour Micro & Jarvis (`compose.https.yaml`, `caddy/Caddyfile.lan`, `scripts/lan.sh`, `scripts/install.sh`, `frontend/components/lan-https-switch-button.tsx`)** : `install.sh` installe/initialise `mkcert` (+ `libnss3-tools`), et `./scripts/start.sh --lan` génère automatiquement les certificats TLS dans `.certs/`, démarre `clair-https` (`caddy:2-alpine`, `flush_interval -1`) sur `https://<IP-LAN>:3443`, met à jour `CORS_ORIGINS`, expose `/api/system/lan-ca.crt` et affiche le bouton 1-clic « Passer en HTTPS (`:3443`) » dans la topbar principale, l'écran de connexion et le HUD Jarvis dès qu'on accède au site en HTTP sur le réseau local.
- **Personnalités vocales & visages holographiques animés Jarvis (`backend/app/jarvis_personas.py`, `frontend/components/jarvis-persona-visuals.tsx`, `frontend/public/jarvis-faces/*.webp`)** : 11 personnalités dotées chacune d'une voix Google TTS dédiée sur Vertex AI (`Gacrux` par défaut pour **Majordome British**, `Orus`, `Alnilam`, `Charon`, `Iapetus`, `Enceladus`, `Fenrir`, `Puck`, `Schedar`, `Algenib`, `Algieba`), d'un portrait holographique emblématique translucide (Alfred/Jeeves, Stark, Warren Buffett, Sherlock Holmes, Androïde sarcastique, Marc Aurèle, Léonidas, Albert Einstein, Commandant spatial, Capitaine corsaire, Crooner jazz) et d'anneaux SVG animés dédiés sur fond `#000000`.
- **Unification `normalizeMathMarkdown` & symboles `\$` dans KaTeX (`frontend/lib/math-markdown.ts`)** : extraction unique et remplacement de `\$` par `{\char36}` dans les blocs mathématiques en ligne et centrés sans altérer les blocs de code.
- **Mode Jarvis — Paliers V1 & V2 complets (`plan/2026-11-27/mode-jarvis.md`, `TERMINÉ`, `ADR-0010`)** : cockpit **Stark HUD** holographique sur écran noir `#000000` (`/jarvis` et `/vocal`), STT **Voxtral** (Mistral Direct puis OpenRouter `mistralai/voxtral-small-24b-2507`), cerveau **Vertex AI `google/gemini-3.8-flash`**, voix **Google TTS (`Orus`)**, **barge-in vocal automatique** (~250 ms Silero VAD), **sortie hybride `---HUD---`** (synthèse orale + tableaux/liens `clair-finance://` Screener & Tickers à l'écran), **outils temps réel** (`FINANCE_CHAT_TOOLS`, SearXNG, Studios) avec **accusés vocaux d'attente** (`speech_ack`), **délégation Hermes asynchrone** et **actions perso sécurisées** (`0037_add_jarvis_personal_actions` : Notes, Rappels, Infos système, Webhooks nommés anti-SSRF).
- **Compositeur rétractable & Ergonomie mobile des modales (`plan/2026-11-27/compositeur-retractable-et-modales-mobiles.md`, `TERMINÉ`)**.
- **Rattrapage des X dernières vidéos & Accordéon Chaînes Suivies (`plan/2026-11-27/recuperer-x-dernieres-videos-chaines.md`, `TERMINÉ`)**.
- **Fabrique & Bibliothèque de Composants Dynamiques « Mes Composants » (`plan/2026-11-26/fabrique-composants-dynamiques.md`, `ADR-0009`, `TERMINÉ`)**.

## 5. Risques & Blocages Connus
- **Point d'attention `run_command` sandbox** : `.env.example` déclaré en chemin relatif dans la conf sandbox locale bloque l'exécution standard sans `BypassSandbox`.
- **Dettes préexistantes (hors plan)** : erreurs/warnings ESLint anciens sur `chat-app.tsx` (`25`), `finance-modal.tsx` (`19`), `blog-modal.tsx` (`13`), `image-studio-modal.tsx` (`6`) et `settings-modal.tsx` (`1`) ; fichier vide parasite `--system-prompt=Règle absolue...` ; `OLDPROJECT.md` conservé volontairement.

## 6. Prochaine Action Immédiate
En attente de la prochaine demande utilisateur (les conteneurs Docker tournent avec Jarvis V2 complet sur `http://localhost:3001`).
