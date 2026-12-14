"""Façade de configuration interne à `app.flashback`."""

from .config_adapter import FlashbackSettingsAdapter, get_fb_settings

AppSettings = FlashbackSettingsAdapter

__all__ = ["AppSettings", "FlashbackSettingsAdapter", "get_fb_settings"]
