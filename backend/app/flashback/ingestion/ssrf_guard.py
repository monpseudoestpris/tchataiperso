"""Protection anti-SSRF par saut (résolution DNS, blocage IP privées/métadonnées, épinglage IP + SNI)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import ipaddress
import socket
from urllib.parse import urljoin, urlparse

import httpx

DnsResolver = Callable[[str], list[str]]

_ALLOWED_SCHEMES = frozenset({"http", "https"})
_ALLOWED_PORTS = frozenset({80, 443})
_REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})
_CGNAT_NETWORK = ipaddress.ip_network("100.64.0.0/10")
_BLOCKED_HOSTNAMES = frozenset({"localhost", "metadata.google.internal", "metadata"})


class SsrfBlockedError(Exception):
    """URL ou redirection bloquée par la politique anti-SSRF par saut."""


@dataclass(frozen=True)
class SafeFetchedDocument:
    final_url: str
    content_type: str
    body_bytes: bytes


def default_dns_resolver(hostname: str) -> list[str]:
    try:
        infos = socket.getaddrinfo(hostname, None, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise SsrfBlockedError(f"Résolution DNS impossible pour l'hôte '{hostname}'.") from exc
    resolved: list[str] = []
    for info in infos:
        addr = info[4][0]
        if isinstance(addr, str) and addr not in resolved:
            resolved.append(addr)
    if not resolved:
        raise SsrfBlockedError(f"Aucune adresse IP résolue pour '{hostname}'.")
    return resolved


def is_public_ip_address(raw_ip: str) -> bool:
    """Rejette loopback, RFC1918, link-local/metadata AWS-GCP, CGNAT, multicast et IPv4-mapped privées."""
    try:
        ip_obj = ipaddress.ip_address(raw_ip)
    except ValueError:
        return False

    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped

    if (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    ):
        return False

    if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _CGNAT_NETWORK:
        return False

    return bool(ip_obj.is_global)


@dataclass(frozen=True)
class _ValidatedTarget:
    url: str
    scheme: str
    hostname: str
    port: int
    pinned_ip: str
    path_and_query: str


def _resolve_and_validate_url(
    url: str, *, dns_resolver: DnsResolver = default_dns_resolver
) -> _ValidatedTarget:
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in _ALLOWED_SCHEMES:
        raise SsrfBlockedError(f"Schéma d'URL interdit : '{scheme or 'vide'}'.")
    if parsed.username or parsed.password:
        raise SsrfBlockedError("Authentification intégrée dans l'URL interdite.")

    try:
        explicit_port = parsed.port
    except ValueError as exc:
        raise SsrfBlockedError("Port réseau invalide dans l'URL.") from exc
    if explicit_port is not None and explicit_port not in _ALLOWED_PORTS:
        raise SsrfBlockedError(
            f"Port réseau interdit : {explicit_port} (seuls 80 et 443 sont autorisés)."
        )
    effective_port = (
        explicit_port if explicit_port is not None else (443 if scheme == "https" else 80)
    )

    hostname = (parsed.hostname or "").strip().rstrip(".")
    lower_host = hostname.lower()
    if (
        not hostname
        or lower_host in _BLOCKED_HOSTNAMES
        or lower_host.endswith((".localhost", ".internal"))
    ):
        raise SsrfBlockedError("Hôte local ou métadonnées cloud interdit.")

    # Si l'hôte est déjà un littéral IP, validation directe sans requête DNS
    try:
        ipaddress.ip_address(hostname)
        addresses = [hostname]
    except ValueError:
        addresses = dns_resolver(hostname)

    for addr in addresses:
        if not is_public_ip_address(addr):
            raise SsrfBlockedError(
                f"Adresse IP non publique bloquée ({addr}) pour l'hôte '{hostname}'."
            )

    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"

    return _ValidatedTarget(
        url=cleaned,
        scheme=scheme,
        hostname=hostname,
        port=effective_port,
        pinned_ip=addresses[0],
        path_and_query=path,
    )


def validate_public_http_url(
    url: str, *, dns_resolver: DnsResolver = default_dns_resolver
) -> str:
    return _resolve_and_validate_url(url, dns_resolver=dns_resolver).url


def _build_pinned_request(
    target: _ValidatedTarget,
) -> tuple[str, dict[str, str], dict[str, object]]:
    ip_obj = ipaddress.ip_address(target.pinned_ip)
    ip_host = (
        f"[{target.pinned_ip}]" if isinstance(ip_obj, ipaddress.IPv6Address) else target.pinned_ip
    )
    default_port = 443 if target.scheme == "https" else 80
    pinned_url = f"{target.scheme}://{ip_host}:{target.port}{target.path_and_query}"
    host_header = (
        target.hostname if target.port == default_port else f"{target.hostname}:{target.port}"
    )
    headers = {"User-Agent": "clair-flashback-ingestor/1.0", "Host": host_header}
    extensions: dict[str, object] = {}
    if target.scheme == "https":
        extensions["sni_hostname"] = target.hostname.encode("ascii")
    return pinned_url, headers, extensions


def fetch_url_safely(
    url: str,
    *,
    max_bytes: int = 5 * 1024 * 1024,
    max_redirects: int = 5,
    timeout_seconds: float = 15.0,
    dns_resolver: DnsResolver = default_dns_resolver,
    http_client: httpx.Client | None = None,
) -> SafeFetchedDocument:
    """Télécharge une ressource HTTP(S) publique en épinglant l'IP validée à chaque saut de redirection."""
    from ...offline_mode import assert_online_provider

    assert_online_provider(None, "l'importation d'URL externe")
    target = _resolve_and_validate_url(url, dns_resolver=dns_resolver)
    pin_ip = http_client is None

    def _run_with_client(client: httpx.Client) -> SafeFetchedDocument:
        nonlocal target
        for _hop in range(max_redirects + 1):
            if pin_ip:
                req_url, headers, extensions = _build_pinned_request(target)
            else:
                req_url = target.url
                headers = {"User-Agent": "clair-flashback-ingestor/1.0"}
                extensions = {}

            with client.stream(
                "GET",
                req_url,
                headers=headers,
                extensions=extensions,
                follow_redirects=False,
            ) as resp:
                if resp.status_code in _REDIRECT_STATUSES:
                    location = resp.headers.get("location", "").strip()
                    if not location:
                        raise SsrfBlockedError("Redirection HTTP sans en-tête Location.")
                    next_url = urljoin(target.url, location)
                    target = _resolve_and_validate_url(next_url, dns_resolver=dns_resolver)
                    continue

                if resp.status_code >= 400:
                    raise SsrfBlockedError(
                        f"Échec téléchargement source externe (HTTP {resp.status_code})."
                    )

                chunks: list[bytes] = []
                total = 0
                for piece in resp.iter_bytes(chunk_size=32 * 1024):
                    total += len(piece)
                    if total > max_bytes:
                        raise SsrfBlockedError(
                            f"Réponse externe dépassant la limite de {max_bytes} octets."
                        )
                    chunks.append(piece)

                content_type = (
                    resp.headers.get("content-type", "text/html").split(";", 1)[0].strip()
                )
                return SafeFetchedDocument(
                    final_url=target.url,
                    content_type=content_type.lower(),
                    body_bytes=b"".join(chunks),
                )

        raise SsrfBlockedError(f"Trop de redirections HTTP (> {max_redirects}).")

    if http_client is not None:
        return _run_with_client(http_client)

    timeout = httpx.Timeout(timeout_seconds, connect=5.0)
    with httpx.Client(timeout=timeout, follow_redirects=False) as owned_client:
        return _run_with_client(owned_client)
