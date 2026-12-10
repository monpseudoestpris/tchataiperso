import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const arenaApiSource = readFileSync(path.resolve(process.cwd(), "lib/arena-api.ts"), "utf8");
const arenaCssSource = readFileSync(
  path.resolve(process.cwd(), "components/arena-studio.module.css"),
  "utf8"
);
const arenaModalSource = readFileSync(
  path.resolve(process.cwd(), "components/arena-studio-modal.tsx"),
  "utf8"
);
const arenaRoundSource = readFileSync(
  path.resolve(process.cwd(), "components/arena-round-view.tsx"),
  "utf8"
);
const arenaSetupSource = readFileSync(
  path.resolve(process.cwd(), "components/arena-setup-panel.tsx"),
  "utf8"
);
const arenaVerdictSource = readFileSync(
  path.resolve(process.cwd(), "components/arena-verdict-section.tsx"),
  "utf8"
);
const arenaParticipantsSource = readFileSync(
  path.resolve(process.cwd(), "components/arena-participants-editor.tsx"),
  "utf8"
);

test("arena-api expose les helpers purs et les endpoints SSE/passerelles sans any", () => {
  assert.match(arenaApiSource, /export function getStanceMeta/);
  assert.match(arenaApiSource, /export function groupTurnsByRound/);
  assert.match(arenaApiSource, /export function buildArenaMarkdownExport/);
  assert.match(arenaApiSource, /export async function streamArenaRound/);
  assert.match(arenaApiSource, /export async function streamArenaVerdict/);
  assert.match(arenaApiSource, /export function exportArenaDebateToBrain/);
  assert.match(arenaApiSource, /export function continueArenaDebateInChat/);
  assert.doesNotMatch(arenaApiSource, /:\s*any\b/);
});

test("arena-studio respecte la discipline CSS, sécurité DOM et zéro window.confirm", () => {
  assert.doesNotMatch(arenaCssSource, /transition\s*:\s*all/i);
  assert.match(arenaCssSource, /font-variant-numeric:\s*tabular-nums/);
  assert.doesNotMatch(arenaModalSource, /window\.confirm/);
  assert.doesNotMatch(arenaRoundSource, /dangerouslySetInnerHTML/);
  assert.match(arenaRoundSource, /safeChatUrlTransform/);
  assert.match(arenaRoundSource, /safeExternalHref/);
  assert.match(arenaSetupSource, /import \{ ModelModal \} from "@\/components\/model-modal"/);
  assert.match(arenaSetupSource, /<ModelModal\b/);
});

test("arena supporte les images en entrée (setup, intervention, collage et miniatures)", () => {
  assert.match(arenaApiSource, /image_data_url\?:\s*string/);
  assert.match(arenaApiSource, /export function isImageAttachment/);
  assert.match(arenaApiSource, /export const ARENA_ACCEPTED_IMAGE_TYPES/);
  assert.match(arenaSetupSource, /ARENA_ACCEPTED_IMAGE_TYPES/);
  assert.match(arenaSetupSource, /onPaste=\{handleTopicPaste\}/);
  assert.match(arenaSetupSource, /isImageAttachment/);
  assert.match(arenaRoundSource, /ARENA_ACCEPTED_IMAGE_TYPES/);
  assert.match(arenaRoundSource, /onPaste=\{handleDirectivePaste\}/);
  assert.match(arenaRoundSource, /isImageAttachment/);
  assert.match(arenaRoundSource, /debateImagesRow/);
});

test("arena supporte les multi-verdicts par différents juges et l'édition dynamique des intervenants", () => {
  assert.match(arenaApiSource, /export interface ArenaVerdict/);
  assert.match(arenaApiSource, /export function getDebateVerdicts/);
  assert.match(arenaApiSource, /export function updateArenaDebateSeats/);
  assert.match(arenaApiSource, /export function deleteArenaVerdict/);
  assert.match(arenaVerdictSource, /role="tablist"/);
  assert.match(arenaVerdictSource, /<ModelModal\b/);
  assert.doesNotMatch(arenaVerdictSource, /dangerouslySetInnerHTML/);
  assert.match(arenaVerdictSource, /safeChatUrlTransform/);
  assert.match(arenaParticipantsSource, /<ModelModal\b/);
  assert.match(arenaParticipantsSource, /addSeatCard/);
  assert.match(arenaSetupSource, /addSeatCard/);
  assert.match(arenaRoundSource, /ArenaVerdictSection/);
  assert.match(arenaRoundSource, /ArenaParticipantsEditor/);
});

test("proxies SSE Arena et Jarvis appliquent les limites et en-têtes de sécurité attendus", () => {
  const arenaEventsProxy = readFileSync(
    path.resolve(process.cwd(), "app/api/arena/debates/[id]/events/route.ts"),
    "utf8"
  );
  const jarvisProxy = readFileSync(
    path.resolve(process.cwd(), "app/api/conversations/[id]/jarvis/route.ts"),
    "utf8"
  );

  assert.match(arenaEventsProxy, /"X-Content-Type-Options",\s*"nosniff"/);
  assert.match(arenaEventsProxy, /Set-Cookie/);
  assert.match(jarvisProxy, /MAX_AUDIO_MULTIPART_BYTES\s*=\s*16\s*\*\s*1024\s*\*\s*1024/);
  assert.match(jarvisProxy, /limite 15 Mo/);
});
