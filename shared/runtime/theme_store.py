"""Harness Studio 统一主题状态与公共静态资源共享模块（Python 3.10+ stdlib）。

供全部带本地 HTTP 服务的业务模块复用：
1. 原子读写 ~/.harness-studio/theme.json，与 Node 端 theme-store.cjs 保持完全同构。
2. 统一映射 /shared/* 与 /design/* 到仓库唯一真源 REPO_ROOT/shared/。
3. 提供 GET /api/theme 与 POST /api/theme 的标准处理逻辑，打通独立网页端与宿主的实时联动。
"""
from __future__ import annotations

import json
import mimetypes
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
SHARED_DIR = REPO_ROOT / "shared"
DESIGN_DIR = SHARED_DIR / "design"
THEMES_DIR = SHARED_DIR / "themes"
RUNTIME_DIR = SHARED_DIR / "runtime"

SCHEMA_VERSION = 1

DEFAULT_OPTIONS: dict[str, Any] = {
    "frost": "medium",
    "companion": True,
    "chassis": True,
    "seasonal": "color",
    "reduceMotion": False,
    "showSidebarPill": True,
}

PACK_VARIANTS: dict[str, tuple[str, ...]] = {
    "suite": ("her", "spring", "night", "auto"),
    "archive": ("default",),
    "mochi": ("cloud", "peach", "sesame", "candy"),
    "candy-block": ("default",),
    "receipt": ("default",),
}

PACK_DEFAULT_VARIANT: dict[str, str] = {
    "suite": "spring",
    "archive": "default",
    "mochi": "peach",
    "candy-block": "default",
    "receipt": "default",
}

PACK_DEFAULT_ACCENT: dict[tuple[str, str], str] = {
    ("archive", "default"): "#ff6b00",
    ("mochi", "cloud"): "#318eff",
    ("mochi", "peach"): "#ff7e6b",
    ("mochi", "sesame"): "#222226",
    ("mochi", "candy"): "#7364ff",
}

LEGACY_ARCHIVE_ACCENTS = {
    "orange": "#ff6b00",
    "red": "#e52521",
    "blue": "#1d63b8",
    "mono": "#09090b",
}


def resolve_studio_home() -> Path:
    custom = (os.environ.get("HARNESS_STUDIO_HOME") or "").strip()
    if custom:
        return Path(os.path.expanduser(custom)).resolve()
    return (Path.home() / ".harness-studio").resolve()


def resolve_theme_path() -> Path:
    explicit = (os.environ.get("HARNESS_THEME_FILE") or "").strip()
    if explicit:
        return Path(os.path.expanduser(explicit)).resolve()
    return resolve_studio_home() / "theme.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _normalize_accent(val: Any) -> str:
    if not isinstance(val, str):
        return ""
    s = val.strip().lower()
    if not s:
        return ""
    if s in LEGACY_ARCHIVE_ACCENTS:
        return LEGACY_ARCHIVE_ACCENTS[s]
    raw = s[1:] if s.startswith("#") else s
    if len(raw) == 6 and all(c in "0123456789abcdef" for c in raw):
        return "#" + raw
    if len(raw) == 3 and all(c in "0123456789abcdef" for c in raw):
        return "#" + "".join(c * 2 for c in raw)
    return ""


def _normalize_options(raw: Any, fallback: dict[str, Any] | None = None) -> dict[str, Any]:
    base = dict(DEFAULT_OPTIONS)
    if isinstance(fallback, dict):
        base.update(fallback)
    src = raw if isinstance(raw, dict) else {}
    frost = str(src.get("frost", base.get("frost", "medium"))).strip().lower()
    if frost not in ("soft", "medium", "deep"):
        frost = str(base.get("frost", "medium"))
    seasonal_raw = src.get("seasonal", base.get("seasonal", "color"))
    if seasonal_raw is False:
        seasonal = "off"
    elif seasonal_raw is True:
        seasonal = "color"
    else:
        seasonal = str(seasonal_raw).strip().lower()
        if seasonal not in ("color", "mono", "off"):
            seasonal = str(base.get("seasonal", "color"))
    return {
        "frost": frost,
        "companion": src["companion"] if isinstance(src.get("companion"), bool) else bool(base.get("companion", True)),
        "chassis": src["chassis"] if isinstance(src.get("chassis"), bool) else bool(base.get("chassis", True)),
        "seasonal": seasonal,
        "reduceMotion": src["reduceMotion"] if isinstance(src.get("reduceMotion"), bool) else bool(base.get("reduceMotion", False)),
        "showSidebarPill": src["showSidebarPill"] if isinstance(src.get("showSidebarPill"), bool) else bool(base.get("showSidebarPill", True)),
    }


def _normalize_hidden_nav_items(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in raw:
        if not isinstance(item, str):
            continue
        clean = item.strip()
        if not clean or clean in seen:
            continue
        seen.add(clean)
        out.append(clean)
    return out


def normalize_selection(raw: Any, fallback: dict[str, Any] | None = None, include_enabled: bool = False) -> dict[str, Any]:
    fb = fallback if isinstance(fallback, dict) else {
        "enabled": False,
        "family": "suite",
        "variant": "spring",
        "appearance": "auto",
        "accent": "",
        "options": dict(DEFAULT_OPTIONS),
    }
    src = raw if isinstance(raw, dict) else {}
    family = str(src.get("family") or "").strip().lower()
    variant = str(src.get("variant") or "").strip().lower()
    appearance = str(src.get("appearance") or "").strip().lower()

    if not family and isinstance(src.get("palette"), str):
        p = src["palette"].strip().lower()
        if p in ("her", "spring", "night", "auto"):
            family, variant = "suite", p
        elif p in ("sky", "moss", "light"):
            family, variant = "suite", "her"
        elif p == "dark":
            family, variant = "suite", "night"

    if family in ("harness", "hos", "agy-harness-os"):
        family = "archive"
    elif family == "tiny-mochi":
        family = "mochi"
    if family not in PACK_VARIANTS:
        family = str(fb.get("family") or "suite")
        if family not in PACK_VARIANTS:
            family = "suite"

    if family == "suite":
        if variant in ("sky", "moss", "light"):
            variant = "her"
        elif variant == "dark":
            variant = "night"
    valid_variants = PACK_VARIANTS[family]
    if variant not in valid_variants:
        fb_var = str(fb.get("variant") or "")
        variant = fb_var if (fb.get("family") == family and fb_var in valid_variants) else PACK_DEFAULT_VARIANT[family]

    if family == "suite":
        appearance = "dark" if variant == "night" else ("auto" if variant == "auto" else "light")
    elif appearance not in ("light", "dark", "auto"):
        fb_app = str(fb.get("appearance") or "auto")
        appearance = fb_app if fb_app in ("light", "dark", "auto") else "auto"

    accent = ""
    if family in ("archive", "mochi"):
        accent = _normalize_accent(src.get("accent"))
        if not accent and fb.get("family") == family and fb.get("variant") == variant:
            accent = _normalize_accent(fb.get("accent"))
        if not accent:
            accent = PACK_DEFAULT_ACCENT.get((family, variant), "")

    out: dict[str, Any] = {
        "family": family,
        "variant": variant,
        "appearance": appearance,
        "accent": accent,
        "options": _normalize_options(src.get("options"), fb.get("options")),
    }
    if include_enabled:
        if isinstance(src.get("enabled"), bool):
            out["enabled"] = src["enabled"]
        else:
            out["enabled"] = bool(fb.get("enabled", False))
    return out


def default_theme_state() -> dict[str, Any]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "revision": 1,
        "updatedAt": _now_iso(),
        "updatedBy": "default",
        "global": {
            "enabled": False,
            "family": "suite",
            "variant": "spring",
            "appearance": "auto",
            "accent": "",
            "options": dict(DEFAULT_OPTIONS),
        },
        "overrides": {},
        "hiddenNavItems": [],
    }


def normalize_state(raw: Any) -> dict[str, Any]:
    base = default_theme_state()
    if not isinstance(raw, dict):
        return base
    global_sel = normalize_selection(raw.get("global") if isinstance(raw.get("global"), dict) else raw, base["global"], include_enabled=True)
    overrides: dict[str, Any] = {}
    raw_ov = raw.get("overrides")
    if isinstance(raw_ov, dict):
        for mod_id, sel in raw_ov.items():
            if not mod_id or not isinstance(sel, dict):
                continue
            overrides[str(mod_id)] = normalize_selection(sel, {"family": "suite", "variant": "her", "appearance": "auto", "accent": "", "options": global_sel["options"]}, include_enabled=False)
    try:
        rev = max(1, int(raw.get("revision", 1)))
    except Exception:
        rev = 1
    return {
        "schemaVersion": SCHEMA_VERSION,
        "revision": rev,
        "updatedAt": str(raw.get("updatedAt") or base["updatedAt"]),
        "updatedBy": str(raw.get("updatedBy") or "unknown"),
        "global": global_sel,
        "overrides": overrides,
        "hiddenNavItems": _normalize_hidden_nav_items(raw.get("hiddenNavItems")),
    }


def read_theme_state() -> dict[str, Any]:
    path = resolve_theme_path()
    if not path.exists():
        return default_theme_state()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return normalize_state(data)
    except Exception:
        return default_theme_state()


def get_theme_mtime_ns() -> int:
    try:
        return resolve_theme_path().stat().st_mtime_ns
    except Exception:
        return 0


def write_theme_state(state: dict[str, Any]) -> dict[str, Any]:
    path = resolve_theme_path()
    clean = normalize_state(state)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.tmp.{os.getpid()}.{int(time.time() * 1000)}")
    tmp.write_text(json.dumps(clean, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return clean


def apply_theme_patch(payload: dict[str, Any], default_module_id: str = "") -> dict[str, Any]:
    p = payload if isinstance(payload, dict) else {}
    cur = read_theme_state()
    cur_hidden = _normalize_hidden_nav_items(cur.get("hiddenNavItems"))
    scope = str(p.get("scope") or "").strip().lower()
    mod_id = str(p.get("moduleId") or default_module_id or "").strip()

    if p.get("action") == "setHiddenNav":
        return write_theme_state({
            "schemaVersion": SCHEMA_VERSION,
            "revision": cur["revision"] + 1,
            "updatedAt": _now_iso(),
            "updatedBy": str(p.get("updatedBy") or mod_id or "host"),
            "global": cur["global"],
            "overrides": cur.get("overrides") or {},
            "hiddenNavItems": _normalize_hidden_nav_items(p.get("hiddenNavItems")),
        })

    if scope == "module" and mod_id and mod_id != "host":
        next_ov = dict(cur.get("overrides") or {})
        sel = p.get("selection")
        if p.get("followGlobal") is True or sel is None and "family" not in p and "variant" not in p and "appearance" not in p and "palette" not in p:
            next_ov.pop(mod_id, None)
        else:
            raw_sel = sel if isinstance(sel, dict) else p
            prev = next_ov.get(mod_id) or cur["global"]
            fam_changed = raw_sel.get("family") and str(raw_sel.get("family")).lower() != str(prev.get("family")).lower()
            var_changed = raw_sel.get("variant") and str(raw_sel.get("variant")).lower() != str(prev.get("variant")).lower()
            merged = dict(prev)
            merged.update(raw_sel)
            if isinstance(raw_sel.get("options"), dict):
                opt = dict(prev.get("options") or cur["global"].get("options") or {})
                opt.update(raw_sel["options"])
                merged["options"] = opt
            if (fam_changed or var_changed) and not raw_sel.get("accent"):
                merged["accent"] = ""
            next_ov[mod_id] = normalize_selection(merged, prev, include_enabled=False)
        return write_theme_state({
            "schemaVersion": SCHEMA_VERSION,
            "revision": cur["revision"] + 1,
            "updatedAt": _now_iso(),
            "updatedBy": str(p.get("updatedBy") or mod_id),
            "global": cur["global"],
            "overrides": next_ov,
            "hiddenNavItems": cur_hidden,
        })

    if p.get("action") == "disable":
        next_global = dict(cur["global"])
        next_global["enabled"] = False
        return write_theme_state({
            "schemaVersion": SCHEMA_VERSION,
            "revision": cur["revision"] + 1,
            "updatedAt": _now_iso(),
            "updatedBy": str(p.get("updatedBy") or "web"),
            "global": next_global,
            "overrides": cur.get("overrides") or {},
            "hiddenNavItems": cur_hidden,
        })

    g_patch = p.get("global") if isinstance(p.get("global"), dict) else p
    fam_changed = g_patch.get("family") and str(g_patch.get("family")).lower() != str(cur["global"].get("family")).lower()
    var_changed = g_patch.get("variant") and str(g_patch.get("variant")).lower() != str(cur["global"].get("variant")).lower()
    merged = dict(cur["global"])
    merged.update(g_patch)
    if isinstance(g_patch.get("options"), dict):
        opt = dict(cur["global"].get("options") or {})
        opt.update(g_patch["options"])
        merged["options"] = opt
    if (fam_changed or var_changed) and not g_patch.get("accent"):
        merged["accent"] = ""
    if "enabled" not in g_patch:
        merged["enabled"] = True

    next_global = normalize_selection(merged, cur["global"], include_enabled=True)
    should_clear = p.get("clearOverrides")
    if should_clear is None:
        should_clear = bool(g_patch.get("family") or g_patch.get("variant") or g_patch.get("appearance") or g_patch.get("palette"))
    next_overrides = {} if (should_clear and next_global.get("enabled") is not False) else dict(cur.get("overrides") or {})
    return write_theme_state({
        "schemaVersion": SCHEMA_VERSION,
        "revision": cur["revision"] + 1,
        "updatedAt": _now_iso(),
        "updatedBy": str(p.get("updatedBy") or mod_id or "web"),
        "global": next_global,
        "overrides": next_overrides,
        "hiddenNavItems": cur_hidden,
    })


def resolve_shared_asset(url_path: str) -> tuple[Path | None, str]:
    """将 /shared/* 或 /design/* 解析到仓库根部 shared/ 唯一真源，返回 (Path, content_type)。"""
    clean = (url_path or "").split("?", 1)[0]
    rel = ""
    if clean.startswith("/shared/"):
        rel = clean[len("/shared/"):]
    elif clean.startswith("/design/"):
        rel = "design/" + clean[len("/design/"):]
    else:
        return None, ""
    rel_path = Path(rel)
    if ".." in rel_path.parts or rel_path.is_absolute():
        return None, ""
    target = (SHARED_DIR / rel_path).resolve()
    try:
        target.relative_to(SHARED_DIR.resolve())
    except ValueError:
        return None, ""
    if not target.exists() or not target.is_file():
        return None, ""
    ctype, _ = mimetypes.guess_type(str(target))
    if not ctype:
        ctype = "application/octet-stream"
    if ctype.startswith("text/") or ctype.endswith("javascript") or ctype.endswith("json"):
        ctype = f"{ctype}; charset=utf-8"
    return target, ctype
