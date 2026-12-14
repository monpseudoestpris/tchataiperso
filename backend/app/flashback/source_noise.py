"""Détection du « bruit » de document source (en-têtes administratifs, marqueurs de page).

Mécanisme unique partagé par la réécriture IA (`course_rewriter`) et le rendu HTML (`prestige_html_upgrade`).
"""

from __future__ import annotations

import re

ADMIN_LINE_RE = re.compile(
    r"^\s*(?:\*\*)?\s*(?:universit[ée]|facult[ée]|d[ée]partement|[ée]cole|lyc[ée]e|coll[èe]ge|acad[ée]mie|"
    r"institut|ufr|ann[ée]e\s+(?:universitaire|scolaire)|enseignant(?:e)?\s*:|professeur\s*:|"
    r"niveau\s*:|module\s*:|mati[èe]re\s*:|fili[èe]re\s*:|semestre\s*:|classe\s*:|groupe\s*:|"
    r"charg[ée]e?\s+de\s+cours)(?!\w)",
    re.IGNORECASE,
)
PAGE_MARKER_LINE_RE = re.compile(
    r"^\s*(?:#{1,6}\s*)?page\s+\d+(?:\s*/\s*\d+)?(?:\s*\[[^\]]*\])?\s*$", re.IGNORECASE
)
MAX_ADMIN_LINE_CHARS = 90


def is_admin_noise_line(text: str) -> bool:
    """Ligne courte d'en-tête administratif (« Université de Batna », « Niveau : 1ère année »…).

    Les phrases de cours plus longues (« Le module de Young mesure… ») ne sont jamais concernées.
    """
    stripped = text.strip()
    return len(stripped) <= MAX_ADMIN_LINE_CHARS and bool(ADMIN_LINE_RE.match(stripped))
