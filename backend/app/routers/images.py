import re
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from .. import comic_studio, providers
from ..config import Settings
from ..deps import claim, current_user, get_conversation, get_sessions, get_settings, get_upload_dir
from ..google_cloud import has_llm_access, is_google_model
from ..models import Attachment, GeneratedImage, Message, User, now
from ..schemas import (
    CreateComicStoryboardRequest,
    CreateImage,
    CreateSvgRequest,
    ImproveImagePrompt,
    RenderComicRequest,
    UpscaleImageRequest,
)
from ..serializers import (IMAGE_ASPECT_RATIOS, MAX_GENERATED_IMAGES,
                          generated_image_json, message_json)

_SVG_SAFE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

NANO_BANANA_3_UPSCALE_MODEL: dict[str, Any] = {
    "id": "nano-banana-3",
    "name": "Nano Banana 3 Upscale (Vertex AI)",
    "kind": "regenerate",
    "kind_label": "Upscale natif 2K / 4K / 8K",
    "description": "Upscale direct haute fidélité sur Google Cloud Vertex AI jusqu'en 8K avec raisonnement spatial (Thinking).",
    "supported_factors": [],
    "supported_tiers": ["2K", "4K", "8K"],
    "max_side_px": None,
    "max_megapixels": None,
    "supports_prompt": True,
    "supports_autoprompt": False,
    "supports_creativity": False,
    "supports_color_preservation": False,
    "supports_enhancement_strength": False,
    "supports_topaz_controls": False,
    "supports_redefine_controls": False,
    "supports_seed": False,
    "routed_via": "google_cloud",
}


router = APIRouter(tags=["images"])


@router.get("/api/images/models")
def list_image_models(
    request: Request,
    force_refresh: bool = False,
    refresh: bool = False,
    settings: Settings = Depends(get_settings),
):
    if settings.demo_mode:
        return []
    is_authed = False
    try:
        current_user(request)
        is_authed = True
    except HTTPException:
        is_authed = False
    return settings.get_image_models(force_refresh=bool((force_refresh or refresh) and is_authed))


@router.get("/api/images/upscale-models")
def list_upscale_models(
    settings: Settings = Depends(get_settings),
):
    if settings.demo_mode:
        return []
    models = list(providers.IDEOGRAM_UPSCALE_MODELS)
    if settings.google_cloud_enabled:
        models.append(dict(NANO_BANANA_3_UPSCALE_MODEL))
    return models


@router.get("/api/images")
def list_generated_images(
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    with sessions() as db:
        return [
            generated_image_json(item)
            for item in db.scalars(
                select(GeneratedImage)
                .where(GeneratedImage.user_id == user.id)
                .order_by(GeneratedImage.created_at.desc(), GeneratedImage.id.desc())
            )
        ]


def _resolve_reference_image(
    reference_image_data: str | None,
    source_image_id: str | None,
    upload_dir,
    user: User,
    sessions: sessionmaker,
) -> tuple[bytes, str] | None:
    if reference_image_data:
        try:
            return providers.decode_reference_image(reference_image_data)
        except providers.ProviderError as exc:
            raise HTTPException(422, str(exc)) from exc
    if source_image_id:
        with sessions() as db:
            item = db.scalar(
                select(GeneratedImage).where(
                    GeneratedImage.id == source_image_id,
                    GeneratedImage.user_id == user.id,
                )
            )
            if not item or not (upload_dir / item.storage_name).is_file():
                raise HTTPException(404, "Image source introuvable")
            if item.mime_type == "image/svg+xml":
                raise HTTPException(
                    400,
                    "Un fichier vectoriel SVG ne peut pas être utilisé directement comme image source matricielle (PNG, JPEG ou WEBP requis).",
                )
            raw_bytes = (upload_dir / item.storage_name).read_bytes()
        detected_mime = providers._detect_image_mime(raw_bytes) or item.mime_type
        if not providers._image_signature_matches(raw_bytes, detected_mime):
            raise HTTPException(422, "L'image source sélectionnée n'est pas valide.")
        return raw_bytes, detected_mime
    return None


def _resolve_mask_image(
    mask_image_data: str | None,
    reference_image: tuple[bytes, str] | None,
) -> tuple[bytes, str] | None:
    if not mask_image_data:
        return None
    if reference_image is None:
        raise HTTPException(400, "An input reference image is required when using an inpaint mask.")
    try:
        return providers.decode_reference_image(mask_image_data)
    except providers.ProviderError as exc:
        raise HTTPException(422, str(exc)) from exc


def _build_generate_kwargs(
    reference_image: tuple[bytes, str] | None,
    mask_image: tuple[bytes, str] | None,
    image_weight: int | None,
    edit_action: str | None = None,
    transparent_background: bool = False,
    out_metadata: dict[str, Any] | None = None,
    *,
    is_nb3: bool = False,
    image_size: str | None = None,
    thinking_level: str | None = None,
    background_mode: str | None = None,
    grounding_search: bool = False,
    hex_colors: list[str] | None = None,
    typography_font: str | None = None,
) -> dict:
    gen_kwargs: dict = {}
    if reference_image is not None:
        gen_kwargs["reference_image"] = reference_image
        if mask_image is not None:
            gen_kwargs["mask_image"] = mask_image
        elif image_weight is not None:
            gen_kwargs["image_weight"] = image_weight
    if edit_action is not None:
        gen_kwargs["edit_action"] = edit_action
    if transparent_background:
        gen_kwargs["transparent_background"] = True
    if out_metadata is not None:
        gen_kwargs["out_metadata"] = out_metadata
    if is_nb3:
        if image_size:
            gen_kwargs["image_size"] = image_size
        if thinking_level:
            gen_kwargs["thinking_level"] = thinking_level
        if background_mode:
            gen_kwargs["background_mode"] = background_mode
        if grounding_search:
            gen_kwargs["grounding_search"] = True
        if hex_colors:
            gen_kwargs["hex_colors"] = hex_colors
        if typography_font:
            gen_kwargs["typography_font"] = typography_font
    return gen_kwargs


def _validate_edit_request(
    body: CreateImage,
    is_ideogram: bool,
    reference_image: tuple[bytes, str] | None,
    mask_image: tuple[bytes, str] | None,
    *,
    is_nb3: bool = False,
) -> None:
    if (
        reference_image is not None
        or mask_image is not None
        or body.edit_action is not None
        or body.transparent_background
    ) and not (is_ideogram or is_nb3):
        raise HTTPException(
            400,
            "La retouche d’image et ces outils spécialisés sont uniquement disponibles avec Ideogram ou Google Nano Banana 3.",
        )
    if body.edit_action == "layerize" and not is_ideogram:
        raise HTTPException(
            400,
            "Layerize (calques texte) est spécifique à Ideogram ; utilisez « Décomposer en calques » avec Nano Banana 3.",
        )
    if body.edit_action == "decompose_layers" and not is_nb3:
        raise HTTPException(
            400,
            "La décomposition en calques RGBA est disponible avec Google Nano Banana 3 (Vertex AI).",
        )
    if (
        body.edit_action
        in {"remix", "inpaint", "remove_background", "replace_background", "remove_object", "layerize", "decompose_layers"}
        and reference_image is None
    ):
        raise HTTPException(400, "Une image source est requise pour ce mode d’édition.")
    if body.edit_action in {"inpaint", "remove_object"} and mask_image is None:
        raise HTTPException(400, "Un masque est requis pour ce mode d’édition.")


_MONOCHROME_STYLE_RE = re.compile(
    r"\b(noir\s*(?:et|&)\s*blanc|black\s*(?:and|&)\s*white|monochrome|n&b)\b",
    re.IGNORECASE,
)


def _apply_image_style_keywords(prompt: str, style_keywords: str | None) -> str:
    base = (prompt or "").strip()
    kw = (style_keywords or "").strip()
    if not base or not kw:
        return prompt
    full = f"{base}. Style et ambiance obligatoires : {kw}."
    if _MONOCHROME_STYLE_RE.search(kw):
        full = f"{full} Strict black and white monochrome image, grayscale only, zero color."
    return full


def _fallback_prompt_for_action(prompt: str, edit_action: str | None) -> str:
    cleaned = (prompt or "").strip()
    if cleaned:
        return cleaned
    return {
        "remove_background": "Suppression de l’arrière-plan",
        "remove_object": "Suppression d’objet",
        "layerize": "Extraction de calques texte — Layerize (Ideogram 3.0)",
        "decompose_layers": "Décomposition en calques RGBA (Nano Banana 3)",
    }.get(edit_action or "", "Image générée")


@router.post("/api/images/improve")
async def improve_image(
    body: ImproveImagePrompt,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    model = (
        (body.model.strip() if body.model and body.model.strip() else None)
        or settings.image_prompt_model
        or "google/gemini-helium"
        or settings.default_model
    )
    if settings.demo_mode or not has_llm_access(settings, model):
        raise HTTPException(503, "L'amélioration du prompt nécessite une clé LLM_API_KEY ou Google Cloud et le mode IA réel")
    upload_dir = get_upload_dir(request)
    reference_image = _resolve_reference_image(
        body.reference_image_data, body.source_image_id, upload_dir, user, sessions
    )
    improve_kwargs: dict = {}
    if reference_image is not None:
        improve_kwargs["reference_image"] = reference_image
    if body.is_svg:
        improve_kwargs["is_svg"] = True
    elif body.is_edit or reference_image is not None:
        improve_kwargs["is_edit"] = True
    try:
        prompt = await providers.improve_image_prompt(
            settings, model, body.prompt, body.style_keywords, body.negative_prompt, **improve_kwargs
        )
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc
    return {"prompt": prompt}


def _image_model_label(model_id: str) -> str:
    return {
        "ideogram-4-5": "Ideogram 4.5",
        "ideogram-4": "Ideogram 4.0",
        "ideogram-3": "Ideogram 3.0",
        "ideogram-3-transparent": "Ideogram 3.0 Transparent",
        "ideogram": "Ideogram Auto",
        "ideogram-auto": "Ideogram Auto",
    }.get(model_id, model_id)


@router.post("/api/images", status_code=201)
async def create_studio_image(
    body: CreateImage,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    is_ideogram = providers.is_ideogram_model(body.model)
    is_google = is_google_model(body.model)
    is_nb3 = providers.is_nano_banana_3_model(body.model)
    if is_ideogram and not settings.enabled(settings.ideogram_api_key):
        raise HTTPException(503, "La génération d'image avec Ideogram nécessite IDEOGRAM_API_KEY et un mode IA réel")
    if is_google and (settings.demo_mode or not settings.google_cloud_enabled):
        raise HTTPException(
            503,
            "Les modèles d'image Gemini passent exclusivement par Google Cloud (Vertex AI) ; vérifiez GOOGLE_CLOUD_MODE et GOOGLE_CLOUD_PROJECT.",
        )
    if not is_ideogram and not is_google and not has_llm_access(settings, body.model):
        raise HTTPException(503, "La génération d'image avec ce modèle nécessite LLM_API_KEY et un mode IA réel")
    if body.aspect_ratio not in IMAGE_ASPECT_RATIOS:
        raise HTTPException(422, "Ratio d'image non pris en charge")
    reference_image = _resolve_reference_image(
        body.reference_image_data, body.source_image_id, upload_dir, user, sessions
    )
    mask_image = _resolve_mask_image(body.mask_image_data, reference_image)
    _validate_edit_request(body, is_ideogram, reference_image, mask_image, is_nb3=is_nb3)
    with sessions() as db:
        count = db.scalar(select(func.count()).select_from(GeneratedImage).where(GeneratedImage.user_id == user.id))
        if count >= MAX_GENERATED_IMAGES:
            raise HTTPException(422, f"Limite de {MAX_GENERATED_IMAGES} images sauvegardées atteinte ; supprimez d'anciennes images")
    lock = claim(request, user.id, "image-studio")
    await lock.acquire()
    written_paths: list[Any] = []
    try:
        out_metadata: dict[str, Any] | None = (
            {} if body.edit_action in {"layerize", "decompose_layers"} else None
        )
        gen_kwargs = _build_generate_kwargs(
            reference_image,
            mask_image,
            body.image_weight,
            edit_action=body.edit_action,
            transparent_background=body.transparent_background,
            out_metadata=out_metadata,
            is_nb3=is_nb3,
            image_size=body.image_size,
            thinking_level=body.thinking_level,
            background_mode=body.background_mode,
            grounding_search=body.grounding_search,
            hex_colors=body.hex_colors or None,
            typography_font=body.typography_font,
        )
        generation_prompt = _apply_image_style_keywords(body.prompt, body.style_keywords)
        content, mime = await providers.generate_image(
            settings, generation_prompt, body.aspect_ratio, body.negative_prompt, model=body.model, **gen_kwargs
        )
        model_prefix = re.sub(r"[^a-zA-Z0-9_-]", "-", body.model if is_ideogram else body.model.split("/")[-1])[:24]
        effective_prompt = _fallback_prompt_for_action(body.prompt, body.edit_action)

        extracted_layers = (
            out_metadata.get("layers")
            if (body.edit_action == "decompose_layers" and out_metadata and isinstance(out_metadata.get("layers"), list))
            else None
        )

        if extracted_layers and len(extracted_layers) > 1:
            with sessions() as db:
                current_count = db.scalar(
                    select(func.count()).select_from(GeneratedImage).where(GeneratedImage.user_id == user.id)
                )
                remaining = max(1, MAX_GENERATED_IMAGES - int(current_count or 0))
                to_save = extracted_layers[:remaining]
                saved_rows: list[GeneratedImage] = []
                for idx, (layer_bytes, layer_mime) in enumerate(to_save):
                    storage_name = str(uuid4())
                    layer_path = upload_dir / storage_name
                    layer_path.write_bytes(layer_bytes)
                    written_paths.append(layer_path)
                    ext = {"image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(layer_mime, "png")
                    layer_id = str(uuid4())
                    layer_label = "Arrière-plan (Calque 0)" if idx == 0 else f"Calque {idx}"
                    row = GeneratedImage(
                        id=layer_id,
                        user_id=user.id,
                        prompt=f"{layer_label} — {effective_prompt}"[:4000],
                        aspect_ratio=body.aspect_ratio,
                        filename=f"{model_prefix}-layer{idx}-{layer_id[:8]}.{ext}",
                        mime_type=layer_mime,
                        size=len(layer_bytes),
                        storage_name=storage_name,
                    )
                    db.add(row)
                    saved_rows.append(row)
                db.commit()
                for row in saved_rows:
                    db.refresh(row)
                layers_json = [generated_image_json(row) for row in saved_rows]
                result = dict(layers_json[0])
                result["edit_action"] = "decompose_layers"
                result["layers"] = layers_json
                return result

        storage_name = str(uuid4())
        path = upload_dir / storage_name
        path.write_bytes(content)
        written_paths.append(path)
        extension = {"image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(mime, "jpg")
        with sessions() as db:
            image_id = str(uuid4())
            item = GeneratedImage(
                id=image_id,
                user_id=user.id,
                prompt=effective_prompt,
                aspect_ratio=body.aspect_ratio,
                filename=f"{model_prefix}-{image_id[:8]}.{extension}",
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            result = generated_image_json(item)
            if body.edit_action is not None:
                result["edit_action"] = body.edit_action
            if out_metadata and "text_blocks" in out_metadata:
                result["text_blocks"] = out_metadata["text_blocks"]
            if body.edit_action == "decompose_layers":
                result["layers"] = [generated_image_json(item)]
            return result
    except providers.ProviderError as exc:
        for p in written_paths:
            p.unlink(missing_ok=True)
        raise HTTPException(502, str(exc)) from exc
    except Exception:
        for p in written_paths:
            p.unlink(missing_ok=True)
        raise
    finally:
        lock.release()


@router.post("/api/images/upscale", status_code=201)
async def create_upscaled_image(
    body: UpscaleImageRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    is_nb3_upscale = body.model == "nano-banana-3"
    if is_nb3_upscale:
        if settings.demo_mode or not settings.google_cloud_enabled:
            raise HTTPException(
                503,
                "L'upscale Nano Banana 3 (2K/4K/8K) nécessite Google Cloud (Vertex AI) et un mode IA réel",
            )
    elif settings.demo_mode or not settings.enabled(settings.ideogram_api_key):
        raise HTTPException(503, "L'upscale d'image nécessite IDEOGRAM_API_KEY et un mode IA réel")
    upload_dir = get_upload_dir(request)
    reference_image = _resolve_reference_image(
        body.reference_image_data, body.source_image_id, upload_dir, user, sessions
    )
    if reference_image is None:
        raise HTTPException(400, "Une image source est requise pour l'agrandissement.")

    source_ratio = "1:1"
    source_prompt = ""
    if body.source_image_id:
        with sessions() as db:
            src_row = db.scalar(
                select(GeneratedImage).where(
                    GeneratedImage.id == body.source_image_id,
                    GeneratedImage.user_id == user.id,
                )
            )
            if src_row:
                source_ratio = src_row.aspect_ratio or "1:1"
                source_prompt = src_row.prompt or ""

    with sessions() as db:
        count = db.scalar(select(func.count()).select_from(GeneratedImage).where(GeneratedImage.user_id == user.id))
        if count >= MAX_GENERATED_IMAGES:
            raise HTTPException(422, f"Limite de {MAX_GENERATED_IMAGES} images sauvegardées atteinte ; supprimez d'anciennes images")

    spec = (
        NANO_BANANA_3_UPSCALE_MODEL
        if is_nb3_upscale
        else providers.UPSCALE_MODELS_BY_ID.get(body.model, {})
    )
    model_name = spec.get("name", body.model)
    scale_badge = (
        body.resolution_tier
        if body.model in {"nano-banana-pro", "nano-banana-3"}
        else body.upscale_factor.upper()
    )
    upscale_kwargs = {
        k: v
        for k, v in body.model_dump(
            exclude={"model", "reference_image_data", "source_image_id", "thinking_level"},
            exclude_none=True,
        ).items()
    }

    lock = claim(request, user.id, "image-studio")
    await lock.acquire()
    path = None
    try:
        out_meta: dict[str, Any] = {}
        if is_nb3_upscale:
            content, mime = await providers.upscale_image_with_nb3(
                settings,
                reference_image,
                resolution_tier=body.resolution_tier,
                prompt=body.prompt,
                thinking_level=body.thinking_level or "MEDIUM",
            )
        else:
            content, mime = await providers.upscale_image(
                settings,
                body.model,
                reference_image,
                out_metadata=out_meta,
                **upscale_kwargs,
            )
        storage_name = str(uuid4())
        path = upload_dir / storage_name
        path.write_bytes(content)
        extension = {"image/png": "png", "image/webp": "webp"}.get(mime, "jpg")
        safe_prefix = re.sub(r"[^a-zA-Z0-9_-]", "-", f"upscale-{body.model}")[:28]
        dim_suffix = (
            f" ({out_meta['width']}×{out_meta['height']} px)"
            if "width" in out_meta and "height" in out_meta
            else ""
        )
        effective_prompt = (
            body.prompt
            or (f"Upscale {scale_badge} ({model_name}){dim_suffix} — {source_prompt}" if source_prompt else f"Upscale {scale_badge} ({model_name}){dim_suffix}")
        )[:4000]
        with sessions() as db:
            image_id = str(uuid4())
            item = GeneratedImage(
                id=image_id,
                user_id=user.id,
                prompt=effective_prompt,
                aspect_ratio=source_ratio[:16],
                filename=f"{safe_prefix}-{image_id[:8]}.{extension}",
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            result = generated_image_json(item)
            result["edit_action"] = "upscale"
            if "width" in out_meta and "height" in out_meta:
                result["output_width"] = out_meta["width"]
                result["output_height"] = out_meta["height"]
            return result
    except providers.ProviderError as exc:
        if path:
            path.unlink(missing_ok=True)
        raise HTTPException(502, str(exc)) from exc
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise
    finally:
        lock.release()


@router.post("/api/images/svg", status_code=201)
async def create_svg_studio_image(
    body: CreateSvgRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    is_nb3_svg = body.engine == "nano-banana-3"
    if is_nb3_svg:
        if settings.demo_mode or not settings.google_cloud_enabled:
            raise HTTPException(
                503,
                "Les outils SVG en calques Nano Banana 3 nécessitent Google Cloud (Vertex AI) et un mode IA réel",
            )
    elif settings.demo_mode or not settings.enabled(settings.ideogram_api_key):
        raise HTTPException(503, "Les outils vectoriels SVG nécessitent IDEOGRAM_API_KEY et un mode IA réel")
    upload_dir = get_upload_dir(request)
    reference_image = _resolve_reference_image(
        body.reference_image_data, body.source_image_id, upload_dir, user, sessions
    )
    if body.operation == "vectorize" and reference_image is None:
        raise HTTPException(400, "Une image source est requise pour convertir une image en SVG.")

    source_ratio = "auto"
    source_prompt = ""
    if body.source_image_id:
        with sessions() as db:
            src_row = db.scalar(
                select(GeneratedImage).where(
                    GeneratedImage.id == body.source_image_id,
                    GeneratedImage.user_id == user.id,
                )
            )
            if src_row:
                source_ratio = src_row.aspect_ratio or "auto"
                source_prompt = src_row.prompt or ""

    with sessions() as db:
        count = db.scalar(select(func.count()).select_from(GeneratedImage).where(GeneratedImage.user_id == user.id))
        if count >= MAX_GENERATED_IMAGES:
            raise HTTPException(422, f"Limite de {MAX_GENERATED_IMAGES} images sauvegardées atteinte ; supprimez d'anciennes images")

    lock = claim(request, user.id, "image-studio")
    await lock.acquire()
    path = None
    try:
        out_meta: dict[str, Any] = {}
        if is_nb3_svg:
            content, mime = await providers.generate_svg_with_nb3(
                settings,
                body.operation,
                prompt=body.prompt,
                reference_image=reference_image,
                aspect_ratio=body.aspect_ratio,
                thinking_level=body.thinking_level or "MEDIUM",
            )
        else:
            content, mime = await providers.generate_svg_image(
                settings,
                body.operation,
                prompt=body.prompt,
                reference_image=reference_image,
                aspect_ratio=body.aspect_ratio,
                quality=body.quality,
                mode=body.mode,
                shape_density=body.shape_density,
                color_variety=body.color_variety,
                use_gradient=body.use_gradient,
                seed=body.seed,
                out_metadata=out_meta,
            )
        storage_name = str(uuid4())
        path = upload_dir / storage_name
        path.write_bytes(content)
        mode_labels = {"auto": "Auto", "simple": "Simple", "detailed": "Détaillé"}
        engine_label = "Nano Banana 3 SVG" if is_nb3_svg else "Ideogram Vector 1.0"
        if body.operation == "generate":
            effective_prompt = body.prompt
            stored_ratio = body.aspect_ratio[:16]
            prefix = "nb3-svg" if is_nb3_svg else "ideogram-svg"
        else:
            m_lbl = mode_labels.get(body.mode, body.mode)
            effective_prompt = (
                f"Vectorisation SVG ({engine_label}) — {source_prompt}"
                if source_prompt
                else f"Vectorisation Image → SVG ({m_lbl}, {engine_label})"
            )[:4000]
            stored_ratio = source_ratio[:16]
            prefix = "nb3-vectorize" if is_nb3_svg else "ideogram-vectorize"

        with sessions() as db:
            image_id = str(uuid4())
            item = GeneratedImage(
                id=image_id,
                user_id=user.id,
                prompt=effective_prompt,
                aspect_ratio=stored_ratio,
                filename=f"{prefix}-{image_id[:8]}.svg",
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            result = generated_image_json(item)
            result["edit_action"] = "generate_svg" if body.operation == "generate" else "image_to_svg"
            return result
    except providers.ProviderError as exc:
        if path:
            path.unlink(missing_ok=True)
        raise HTTPException(502, str(exc)) from exc
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise
    finally:
        lock.release()


@router.get("/api/images/{image_id}/file")
def generated_image_file(
    image_id: str,
    download: bool = False,
    request: Request = None,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        item = db.scalar(select(GeneratedImage).where(GeneratedImage.id == image_id, GeneratedImage.user_id == user.id))
        if not item or not (upload_dir / item.storage_name).is_file():
            raise HTTPException(404, "Image introuvable")
        resp_headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"}
        if item.mime_type == "image/svg+xml":
            resp_headers["Content-Security-Policy"] = _SVG_SAFE_CSP
        return FileResponse(
            upload_dir / item.storage_name,
            media_type=item.mime_type,
            filename=item.filename,
            content_disposition_type="attachment" if download else "inline",
            headers=resp_headers,
        )


@router.delete("/api/images/{image_id}", status_code=204)
def delete_generated_image(
    image_id: str,
    request: Request,
    user: User = Depends(current_user),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    with sessions() as db:
        item = db.scalar(
            select(GeneratedImage)
            .where(GeneratedImage.id == image_id, GeneratedImage.user_id == user.id)
            .with_for_update()
        )
        if not item:
            raise HTTPException(404, "Image introuvable")
        storage_name = item.storage_name
        db.delete(item)
        db.commit()
    (upload_dir / storage_name).unlink(missing_ok=True)
    return Response(status_code=204)


@router.post("/api/conversations/{conversation_id}/images", status_code=201)
async def create_image(
    conversation_id: str,
    body: CreateImage,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    is_ideogram = providers.is_ideogram_model(body.model)
    is_google = is_google_model(body.model)
    if is_ideogram and not settings.enabled(settings.ideogram_api_key):
        raise HTTPException(503, "La génération d'image avec Ideogram nécessite IDEOGRAM_API_KEY et un mode IA réel")
    if is_google and (settings.demo_mode or not settings.google_cloud_enabled):
        raise HTTPException(
            503,
            "Les modèles d'image Gemini passent exclusivement par Google Cloud (Vertex AI) ; vérifiez GOOGLE_CLOUD_MODE et GOOGLE_CLOUD_PROJECT.",
        )
    if not is_ideogram and not is_google and not has_llm_access(settings, body.model):
        raise HTTPException(503, "La génération d'image avec ce modèle nécessite LLM_API_KEY et un mode IA réel")
    if body.aspect_ratio not in IMAGE_ASPECT_RATIOS:
        raise HTTPException(422, "Ratio d'image non pris en charge")
    reference_image = _resolve_reference_image(
        body.reference_image_data, body.source_image_id, upload_dir, user, sessions
    )
    mask_image = _resolve_mask_image(body.mask_image_data, reference_image)
    _validate_edit_request(body, is_ideogram, reference_image, mask_image)
    lock = claim(request, user.id, conversation_id)
    await lock.acquire()
    path = None
    try:
        with sessions() as db:
            get_conversation(db, conversation_id, user.id)
        gen_kwargs = _build_generate_kwargs(
            reference_image,
            mask_image,
            body.image_weight,
            edit_action=body.edit_action,
            transparent_background=body.transparent_background,
        )
        generation_prompt = _apply_image_style_keywords(body.prompt, body.style_keywords)
        content, mime = await providers.generate_image(
            settings, generation_prompt, body.aspect_ratio, body.negative_prompt, model=body.model, **gen_kwargs
        )
        storage_name = str(uuid4())
        path = upload_dir / storage_name
        path.write_bytes(content)
        model_label = _image_model_label(body.model) if is_ideogram else body.model
        model_prefix = re.sub(r"[^a-zA-Z0-9_-]", "-", body.model if is_ideogram else body.model.split("/")[-1])[:24]
        effective_prompt = _fallback_prompt_for_action(body.prompt, body.edit_action)
        with sessions() as db:
            conversation = get_conversation(db, conversation_id, user.id)
            prompt_prefix = "Modifie l'image :" if reference_image is not None else "Génère une image :"
            answer_prefix = "Image modifiée avec" if reference_image is not None else "Image générée avec"
            prompt = Message(conversation_id=conversation_id, role="user", content=f"{prompt_prefix} {effective_prompt}")
            answer = Message(
                conversation_id=conversation_id,
                role="assistant",
                content=f"{answer_prefix} {model_label} : {effective_prompt}",
            )
            db.add_all([prompt, answer])
            db.flush()
            extension = {"image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(mime, "jpg")
            attachment = Attachment(
                user_id=user.id,
                filename=f"{model_prefix}.{extension}",
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
                message_id=answer.id,
            )
            db.add(attachment)
            conversation.updated_at = now()
            db.commit()
            db.refresh(answer)
            return message_json(answer)
    except providers.ProviderError as exc:
        if path:
            path.unlink(missing_ok=True)
        raise HTTPException(502, str(exc)) from exc
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise
    finally:
        lock.release()


@router.post("/api/images/comic/storyboard")
async def create_comic_storyboard(
    body: CreateComicStoryboardRequest,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
):
    model = (
        (body.model.strip() if body.model and body.model.strip() else None)
        or settings.image_prompt_model
        or "google/gemini-helium"
        or settings.default_model
    )
    if settings.demo_mode or not has_llm_access(settings, model):
        raise HTTPException(
            503,
            "La génération de storyboard BD nécessite une clé LLM_API_KEY ou Google Cloud et un mode IA réel",
        )
    try:
        return await comic_studio.generate_comic_storyboard(
            settings,
            model,
            idea=body.idea,
            layout=body.layout,
            tone=body.tone,
            language=body.language,
            panel_count=body.panel_count,
            style_summary=body.style_summary,
            style_do=body.style_do,
            style_dont=body.style_dont,
        )
    except providers.ProviderError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.post("/api/images/comic/render", status_code=201)
async def render_comic_page(
    body: RenderComicRequest,
    request: Request,
    user: User = Depends(current_user),
    settings: Settings = Depends(get_settings),
    sessions: sessionmaker = Depends(get_sessions),
):
    upload_dir = get_upload_dir(request)
    is_ideogram = providers.is_ideogram_model(body.model)
    is_google = is_google_model(body.model)
    is_nb3 = providers.is_nano_banana_3_model(body.model)
    if is_ideogram and not settings.enabled(settings.ideogram_api_key):
        raise HTTPException(503, "La génération de planche BD avec Ideogram nécessite IDEOGRAM_API_KEY et un mode IA réel")
    if is_google and (settings.demo_mode or not settings.google_cloud_enabled):
        raise HTTPException(
            503,
            "Les modèles d'image Gemini passent exclusivement par Google Cloud (Vertex AI) ; vérifiez GOOGLE_CLOUD_MODE et GOOGLE_CLOUD_PROJECT.",
        )
    if not is_ideogram and not is_google and not has_llm_access(settings, body.model):
        raise HTTPException(503, "La génération de planche BD avec ce modèle nécessite LLM_API_KEY et un mode IA réel")
    if body.aspect_ratio not in IMAGE_ASPECT_RATIOS:
        raise HTTPException(422, "Ratio d'image non pris en charge")

    reference_image = _resolve_reference_image(
        body.reference_image_data, body.source_image_id, upload_dir, user, sessions
    )
    if reference_image is not None and not (is_ideogram or is_nb3):
        raise HTTPException(
            400,
            "L'image de référence en mode BD est prise en charge avec Ideogram ou Google Nano Banana 3.",
        )

    with sessions() as db:
        count = db.scalar(select(func.count()).select_from(GeneratedImage).where(GeneratedImage.user_id == user.id))
        if count >= MAX_GENERATED_IMAGES:
            raise HTTPException(422, f"Limite de {MAX_GENERATED_IMAGES} images sauvegardées atteinte ; supprimez d'anciennes images")

    compiled_prompt, negative_prompt = comic_studio.compile_comic_prompt(
        title=body.title or "",
        layout=body.layout,
        language=body.language,
        characters=[c.model_dump() for c in body.characters],
        panels=[p.model_dump() for p in body.panels],
        style_summary=body.style_summary,
        style_do=body.style_do,
        style_dont=body.style_dont,
    )
    final_prompt = (body.custom_prompt or compiled_prompt).strip()[:4000]

    lock = claim(request, user.id, "image-studio")
    await lock.acquire()
    path = None
    try:
        gen_kwargs = _build_generate_kwargs(
            reference_image,
            None,
            body.image_weight,
            is_nb3=is_nb3,
            image_size=body.image_size,
            thinking_level=body.thinking_level,
            grounding_search=body.grounding_search,
        )
        content, mime = await providers.generate_image(
            settings,
            final_prompt,
            body.aspect_ratio,
            negative_prompt,
            model=body.model,
            **gen_kwargs,
        )
        storage_name = str(uuid4())
        path = upload_dir / storage_name
        path.write_bytes(content)
        extension = {"image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(mime, "png")
        comic_title = (body.title or "").strip()
        stored_prompt = (
            f"BD · {comic_title} — {final_prompt}" if comic_title else f"BD · {final_prompt}"
        )[:4000]
        with sessions() as db:
            image_id = str(uuid4())
            item = GeneratedImage(
                id=image_id,
                user_id=user.id,
                prompt=stored_prompt,
                aspect_ratio=body.aspect_ratio,
                filename=f"comic-{image_id[:8]}.{extension}",
                mime_type=mime,
                size=len(content),
                storage_name=storage_name,
            )
            db.add(item)
            db.commit()
            db.refresh(item)
            result = generated_image_json(item)
            result["edit_action"] = "comic"
            result["compiled_prompt"] = final_prompt
            return result
    except providers.ProviderError as exc:
        if path:
            path.unlink(missing_ok=True)
        raise HTTPException(502, str(exc)) from exc
    except Exception:
        if path:
            path.unlink(missing_ok=True)
        raise
    finally:
        lock.release()

