"""Router REST des modèles 3D locaux pour l'Atelier Peinture Figurines.

100 % local et actif hors-ligne : sert les maillages normalisés extraits
des packs Quaternius déposés dans `backend/app/assets/3dmodels/`.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from ..deps import current_user
from ..miniature_paint_models import MODEL_ID_RE, get_binary_3d_mesh, list_3d_models
from ..models import User

logger = logging.getLogger("uvicorn.error")

router = APIRouter(prefix="/api/miniature-paint", tags=["miniature-paint"])


@router.get("/models")
def list_miniature_3d_models(_user: User = Depends(current_user)) -> dict[str, list[dict[str, object]]]:
    """Liste les modèles 3D Quaternius découverts localement."""
    items = list_3d_models()
    return {
        "models": [
            {
                "id": item.id,
                "name": item.name,
                "category": item.category,
                "source_pack": item.source_pack,
                "format": item.format,
                "parts_count": item.parts_count,
            }
            for item in items
        ]
    }


@router.get("/models/{model_id}/mesh")
def get_miniature_3d_model_mesh(
    model_id: str,
    _user: User = Depends(current_user),
) -> Response:
    """Retourne le maillage binaire normalisé (Float32/Uint16) d'un modèle 3D."""
    if not MODEL_ID_RE.match(model_id):
        raise HTTPException(status_code=404, detail="Modèle 3D introuvable")
    try:
        payload = get_binary_3d_mesh(model_id)
    except (OSError, ValueError) as exc:
        logger.warning("Erreur extraction modèle 3D %s : %s", model_id, exc)
        raise HTTPException(status_code=422, detail="Modèle 3D illisible") from exc

    if payload is None:
        raise HTTPException(status_code=404, detail="Modèle 3D introuvable")

    return Response(
        content=payload,
        media_type="application/octet-stream",
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
        },
    )
