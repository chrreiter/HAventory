"""The card bundle's two frontend loaders and the sidebar panel.

Both loaders and the panel get one versioned URL: two URLs define the custom element twice and the
second throws. aiohttp cannot unregister a route, so the static path is registered once per run.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

from homeassistant.components.frontend import (
    add_extra_js_url,
    async_remove_panel,
    remove_extra_js_url,
)
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace import LOVELACE_DATA
from homeassistant.components.lovelace.resources import (
    ResourceStorageCollection,
    ResourceYAMLCollection,
)
from homeassistant.components.panel_custom import async_register_panel
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .config_flow import clean_card_title
from .const import (
    CONF_CARD_TITLE,
    CONF_SIDEBAR_PANEL_ENABLED,
    DEFAULT_SIDEBAR_PANEL_ENABLED,
    DOMAIN,
    INTEGRATION_VERSION,
    PANEL_ELEMENT_NAME,
    PANEL_ICON,
    PANEL_URL_PATH,
)
from .logs import context_logger

LOGGER = context_logger(__name__)

# The card bundle ships inside the integration package — the only tree HACS
# copies for an integration-category repo — and is served from there.
_CARD_FILENAME = "haventory-card.js"
_WWW_DIR = Path(__file__).parent / "www"
_CARD_BUNDLE_PATH = _WWW_DIR / _CARD_FILENAME
_STATIC_URL_PATH = "/haventory_static"
_CARD_URL_PATH = f"{_STATIC_URL_PATH}/{_CARD_FILENAME}"

# hass.data[DOMAIN] keys that outlive an entry: the static path is registered once, and the module
# URL is removed by its exact string.
_STATIC_PATH_KEY = "static_path_registered"
_EXTRA_JS_URL_KEY = "extra_js_url"

# The panel's (title, module URL). Survives an unload because a reload passes through one, and
# removing the panel redirects an open browser.
_PANEL_STATE_KEY = "panel_state"


def _card_url() -> str:
    """The URL both loaders receive, versioned as `?v=` because the bundle has no
    `Cache-Control`.
    """
    return f"{_CARD_URL_PATH}?v={quote(INTEGRATION_VERSION, safe='')}"


def _points_at_card(resource_url: Any) -> bool:
    """Does an existing Lovelace resource serve the card? Compares paths, not `?v=`, so one
    module is never registered twice.
    """
    if not isinstance(resource_url, str):
        return False
    return urlsplit(resource_url).path == _CARD_URL_PATH


async def _async_lovelace_resources(
    hass: HomeAssistant,
) -> ResourceYAMLCollection | ResourceStorageCollection:
    """Return the Lovelace resource collection, loaded when it is a storage one."""
    resources = hass.data[LOVELACE_DATA].resources

    # `async_items` reports nothing until the collection is loaded, and `async_load` leaves `loaded`
    # False, so set it here or the next write re-adds every item.
    if isinstance(resources, ResourceStorageCollection) and not resources.loaded:
        await resources.async_load()
        resources.loaded = True

    return resources


async def _async_register_static_path(hass: HomeAssistant) -> bool:
    """Serve the card directory over HTTP, at most once per Home Assistant run."""
    bucket = hass.data.setdefault(DOMAIN, {})
    if bucket.get(_STATIC_PATH_KEY):
        return True

    try:
        # No Cache-Control (ETag and Last-Modified only): a release changes `?v=` and chunks are
        # content-hashed; a same-version rebuild needs a hard reload.
        await hass.http.async_register_static_paths(
            [StaticPathConfig(_STATIC_URL_PATH, str(_WWW_DIR), cache_headers=False)]
        )
    except OSError, RuntimeError, ValueError:
        # What aiohttp raises building and routing a static resource.
        # ERROR: without the route neither card loader has anything to load.
        LOGGER.error(
            "Failed to serve the HAventory card directory; the card cannot load",
            extra={"op": "frontend_register", "path": str(_WWW_DIR)},
            exc_info=True,
        )
        return False

    bucket[_STATIC_PATH_KEY] = True
    LOGGER.debug(
        "Serving the HAventory card bundle",
        extra={
            "op": "frontend_register",
            "url": _STATIC_URL_PATH,
            "path": str(_WWW_DIR),
        },
    )
    return True


def _register_extra_js_url(hass: HomeAssistant, url: str) -> None:
    """Load the card as an extra module on every dashboard; reaches YAML resource mode, which HA
    Cast ignores.
    """
    try:
        add_extra_js_url(hass, url)
    except KeyError:
        # The frontend has not set up its URL manager.
        LOGGER.debug(
            "Frontend not ready for an extra module URL; the card relies on the Lovelace resource",
            extra={"op": "frontend_register", "url": url},
            exc_info=True,
        )
        return

    hass.data.setdefault(DOMAIN, {})[_EXTRA_JS_URL_KEY] = url
    LOGGER.debug(
        "Registered the HAventory card as a frontend module URL",
        extra={"op": "frontend_register", "url": url},
    )


def release_extra_js_url(hass: HomeAssistant, fallback_url: str | None = None) -> None:
    """Remove the module URL registered at setup, by its stored string (the version may have
    moved on).
    """
    url = hass.data.setdefault(DOMAIN, {}).pop(_EXTRA_JS_URL_KEY, None) or fallback_url
    if url is None:
        return

    try:
        remove_extra_js_url(hass, url)
    except KeyError:
        # The frontend has not set up its URL manager.
        LOGGER.debug(
            "Could not remove the frontend module URL",
            extra={"op": "frontend_unregister", "url": url},
            exc_info=True,
        )
        return

    LOGGER.debug(
        "Removed the HAventory card frontend module URL",
        extra={"op": "frontend_unregister", "url": url},
    )


def _sidebar_panel_enabled(entry: ConfigEntry) -> bool:
    """Whether the config entry asks for a sidebar entry; an unset option reads as on."""
    return bool(entry.options.get(CONF_SIDEBAR_PANEL_ENABLED, DEFAULT_SIDEBAR_PANEL_ENABLED))


def remove_sidebar_panel(hass: HomeAssistant) -> None:
    """Take the sidebar entry back, whether or not one is registered."""
    hass.data.setdefault(DOMAIN, {}).pop(_PANEL_STATE_KEY, None)
    async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)


async def async_apply_sidebar_panel(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Converge the sidebar entry on the options and the build.

    An unchanged registration is left alone. A change must remove it first (`async_register_panel`
    raises `Overwriting panel`), which briefly redirects anyone on the page.
    """
    bucket = hass.data.setdefault(DOMAIN, {})

    def give_back() -> None:
        """Drop the panel if there is one; say nothing when there never was."""
        if bucket.get(_PANEL_STATE_KEY) is not None:
            remove_sidebar_panel(hass)

    if not _sidebar_panel_enabled(entry):
        give_back()
        LOGGER.debug(
            "Sidebar panel disabled in the options; not registering",
            extra={"op": "panel_register"},
        )
        return

    # The panel element lives in the card bundle.
    if not os.path.isfile(_CARD_BUNDLE_PATH):  # noqa: ASYNC240
        give_back()
        LOGGER.debug(
            "Card bundle not built; skipping sidebar panel registration",
            extra={
                "op": "panel_register",
                "path": str(_CARD_BUNDLE_PATH),
            },
        )
        return

    title = clean_card_title(entry.options.get(CONF_CARD_TITLE))
    # The exact string both card loaders receive, or the element is defined twice.
    url = _card_url()
    wanted = (title, url)

    if bucket.get(_PANEL_STATE_KEY) == wanted:
        LOGGER.debug(
            "Sidebar panel already registered as asked; leaving it in place",
            extra={
                "op": "panel_register",
                "url": PANEL_URL_PATH,
                "module_url": url,
            },
        )
        return

    give_back()

    try:
        await async_register_panel(
            hass,
            frontend_url_path=PANEL_URL_PATH,
            webcomponent_name=PANEL_ELEMENT_NAME,
            sidebar_title=title,
            sidebar_icon=PANEL_ICON,
            module_url=url,
            embed_iframe=False,
            trust_external=False,
            config={"title": title},
            require_admin=False,
        )
    except ValueError:
        # "Overwriting panel": something other than this integration holds the path.
        LOGGER.warning(
            "Failed to register the HAventory sidebar panel",
            extra={"op": "panel_register", "url": PANEL_URL_PATH},
            exc_info=True,
        )
        return

    bucket[_PANEL_STATE_KEY] = wanted
    LOGGER.debug(
        "Registered the HAventory sidebar panel",
        extra={
            "op": "panel_register",
            "url": PANEL_URL_PATH,
            "module_url": url,
        },
    )


async def _rewrite_card_resource(
    resources: ResourceStorageCollection, stale: dict[str, Any], url: str
) -> None:
    """Point an existing card entry at the current URL, rather than adding a second."""
    # The collection loads its store on first use and can raise anything reading that file raises,
    # so the resource writes below catch everything. A refused resource is a warning.
    try:
        await resources.async_update_item(stale["id"], {"res_type": "module", "url": url})
        LOGGER.info(
            "Updated HAventory card Lovelace resource to the current version",
            extra={
                "op": "frontend_register",
                "url": url,
                "previous_url": stale.get("url"),
            },
        )
    except Exception:
        LOGGER.warning(
            "Failed to update frontend resource",
            extra={"op": "frontend_register", "url": url},
            exc_info=True,
        )


async def _create_card_resource(resources: ResourceStorageCollection, url: str) -> None:
    """Add the card to the Lovelace resource list."""
    try:
        await resources.async_create_item({"res_type": "module", "url": url})
        LOGGER.info(
            "Registered HAventory card as Lovelace resource",
            extra={"op": "frontend_register", "url": url},
        )
    except Exception:  # Same reasons as in `_rewrite_card_resource`.
        LOGGER.warning(
            "Failed to register frontend resource",
            extra={"op": "frontend_register", "url": url},
            exc_info=True,
        )


async def _delete_card_resource(
    resources: ResourceStorageCollection, item: dict[str, Any], *, op: str
) -> None:
    """Remove one Lovelace resource entry for the card."""
    item_id = item["id"]
    try:
        await resources.async_delete_item(item_id)
        LOGGER.info(
            "Removed HAventory card Lovelace resource",
            extra={
                "op": op,
                "url": item.get("url"),
                "resource_id": item_id,
            },
        )
    except Exception:  # Same reasons as in `_rewrite_card_resource`.
        LOGGER.warning(
            "Failed to remove frontend resource",
            extra={
                "op": op,
                "url": item.get("url"),
                "resource_id": item_id,
            },
            exc_info=True,
        )


async def _async_register_lovelace_resource(hass: HomeAssistant, url: str) -> None:
    """Leave exactly one Lovelace resource for the card, pointing at `url`."""
    resources = await _async_lovelace_resources(hass)
    if isinstance(resources, ResourceYAMLCollection):
        LOGGER.debug(
            "Lovelace in YAML mode; the card loads through the frontend module URL instead",
            extra={"op": "frontend_register", "url": url},
        )
        return

    ours = [item for item in resources.async_items() if _points_at_card(item.get("url"))]
    if not ours:
        await _create_card_resource(resources, url)
        return

    keep, *duplicates = ours
    if keep.get("url") == url:
        LOGGER.debug(
            "HAventory card resource already registered at the current version",
            extra={"op": "frontend_register", "url": url},
        )
    else:
        await _rewrite_card_resource(resources, keep, url)

    # Anything beyond the first entry defines the same element a second time.
    for item in duplicates:
        await _delete_card_resource(resources, item, op="frontend_register")


async def async_register_frontend_module(hass: HomeAssistant) -> None:
    """Serve the built card and hand the same URL to both frontend loaders."""
    # A single stat at setup is not worth an executor round-trip.
    if not os.path.isfile(_CARD_BUNDLE_PATH):  # noqa: ASYNC240
        LOGGER.debug(
            "Card bundle not built; skipping frontend registration",
            extra={
                "op": "frontend_register",
                "path": str(_CARD_BUNDLE_PATH),
            },
        )
        return

    if not await _async_register_static_path(hass):
        return

    url = _card_url()
    _register_extra_js_url(hass, url)
    await _async_register_lovelace_resource(hass, url)


async def async_unregister_frontend_module(hass: HomeAssistant) -> None:
    """Take back both frontend registrations for the card."""
    release_extra_js_url(hass, _card_url())

    resources = await _async_lovelace_resources(hass)

    # YAML mode: resources come from configuration.yaml and the collection is
    # read-only, so an entry there is the user's to remove.
    if isinstance(resources, ResourceYAMLCollection):
        LOGGER.info(
            "Lovelace in YAML mode; remove any HAventory card resource from configuration.yaml",
            extra={"op": "frontend_unregister", "url": _CARD_URL_PATH},
        )
        return

    # Snapshot the collection: deleting mutates what async_items() reflects.
    for item in list(resources.async_items()):
        if _points_at_card(item.get("url")):
            await _delete_card_resource(resources, item, op="frontend_unregister")
