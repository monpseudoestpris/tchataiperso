"""Façade d'authentification interne à `app.flashback` branchée sur la session clAIr."""

from .deps import CurrentUser, require_current_user

__all__ = ["CurrentUser", "require_current_user"]
