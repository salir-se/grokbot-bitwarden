import base64, hashlib, json, os, pathlib, re, stat, sys
from urllib.parse import urlsplit
def require(condition):
    if not condition:
        raise ValueError("Invalid promotion inputs or artifact")
def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result)
        result[key] = value
    return result
def run():
    env = os.environ
    require(env["DRY_RUN"] in ("true", "false"))
    dry = env["DRY_RUN"] == "true"
    target = env["TARGET_ENV"]
    require(target in ("staging", "production"))
    source = env["SOURCE_SHA"]
    expected = env["EXPECTED_MANIFEST_SHA256"]
    require(re.fullmatch(r"[0-9a-f]{40}", source) is not None)
    require(re.fullmatch(r"[0-9a-f]{64}", expected) is not None)
    if not dry:
        require(env["SOURCE_REF"] == "refs/heads/main")
        require(env.get("CALLER_SHA") == source and env.get("CALLER_MANIFEST_SHA256") == expected)
    artifact = pathlib.Path(env["ARTIFACT_DIR"])
    output = pathlib.Path(env["CONFIG_DIR"])
    require(not artifact.is_symlink() and artifact.is_dir())
    require(not output.is_symlink() and output.is_dir())
    bundles = {"ap-relay.mjs", "mcp-plugin.mjs", "install-site.mjs"}
    require({p.name for p in artifact.iterdir()} == bundles | {"manifest.json", "install-assets"})
    for path in artifact.iterdir():
        require(not path.is_symlink() and path.resolve().parent == artifact.resolve())
        if path.name == "install-assets":
            require(stat.S_ISDIR(path.lstat().st_mode))
            continue
        require(stat.S_ISREG(path.lstat().st_mode))
        require(0 < path.stat().st_size <= 10_000_000)
    # Static site assets: walk with lstat only; every file and directory must be plain and listed.
    site = artifact / "install-assets"
    segment = r"[A-Za-z0-9][A-Za-z0-9._+-]{0,127}"
    disk_files, disk_dirs = set(), set()
    def walk(directory, prefix, depth):
        require(depth <= 4)
        for child in directory.iterdir():
            require(re.fullmatch(segment, child.name) is not None)
            mode = child.lstat().st_mode
            if stat.S_ISDIR(mode):
                disk_dirs.add(prefix + child.name)
                walk(child, prefix + child.name + "/", depth + 1)
            else:
                require(stat.S_ISREG(mode))
                disk_files.add(prefix + child.name)
    walk(site, "", 1)
    data = (artifact / "manifest.json").read_bytes()
    require(len(data) <= 65536 and hashlib.sha256(data).hexdigest() == expected)
    manifest = json.loads(data, object_pairs_hook=unique_object)
    require(type(manifest) is dict and set(manifest) == {"version", "sourceSha", "wranglerVersion", "files", "assets"})
    require(type(manifest["version"]) is int and manifest["version"] == 2)
    require(manifest["sourceSha"] == source and manifest["wranglerVersion"] == "4.170.0")
    require(type(manifest["files"]) is list and len(manifest["files"]) == 3)
    found = set()
    for entry in manifest["files"]:
        require(type(entry) is dict and set(entry) == {"name", "size", "sha256"})
        require(type(entry["name"]) is str and entry["name"] in bundles and entry["name"] not in found)
        found.add(entry["name"])
        require(type(entry["size"]) is int and 0 < entry["size"] <= 10_000_000)
        require(type(entry["sha256"]) is str and re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]) is not None)
        content = (artifact / entry["name"]).read_bytes()
        require(len(content) == entry["size"] and hashlib.sha256(content).hexdigest() == entry["sha256"])
    require(type(manifest["assets"]) is list and 0 < len(manifest["assets"]) <= 256)
    listed, total = [], 0
    for entry in manifest["assets"]:
        require(type(entry) is dict and set(entry) == {"path", "size", "sha256"})
        require(type(entry["path"]) is str and re.fullmatch(segment + "(?:/" + segment + "){0,3}", entry["path"]) is not None)
        require(entry["path"] in disk_files)
        require(type(entry["size"]) is int and 0 < entry["size"] <= 10_000_000)
        require(type(entry["sha256"]) is str and re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]) is not None)
        content = (site / entry["path"]).read_bytes()
        require(len(content) == entry["size"] and hashlib.sha256(content).hexdigest() == entry["sha256"])
        listed.append(entry["path"])
        total += entry["size"]
    require(listed == sorted(set(listed)) and set(listed) == disk_files and total <= 50_000_000)
    require({"index.html", "404.html"} <= disk_files)
    require(disk_dirs == {"/".join(path.split("/")[:i]) for path in listed for i in range(1, path.count("/") + 1)})
    def identifier(key, pattern, fixture):
        value = env.get(key, "")
        if not value and dry:
            return fixture
        require(re.fullmatch(pattern, value) is not None and set(value.replace("-", "")) != {"0"})
        return value
    account = identifier("CF_ACCOUNT_ID", r"[0-9a-f]{32}", "1" * 32)
    database = identifier("CF_D1_ID", r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", "11111111-1111-1111-1111-111111111111")
    namespace = identifier("CF_KV_ID", r"[0-9a-f]{32}", "2" * 32)
    audience, controllers = "", {}
    if not dry:
        audience = env.get("CF_PRESENCE_AUDIENCE", "")
        controllers = json.loads(env.get("CF_PRESENCE_CONTROLLERS", "") or "{}", object_pairs_hook=unique_object)
        require(type(controllers) is dict)
        require(bool(audience) == bool(controllers))
        if audience:
            origin = urlsplit(audience)
            require(origin.scheme == "https" and origin.hostname and not origin.username and not origin.password and not origin.path and not origin.query and not origin.fragment)
            require(len(origin.hostname) <= 253 and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in origin.hostname.split(".")))
            require(origin.port is None or 0 < origin.port <= 65535)
            require(audience == "https://" + origin.hostname + (f":{origin.port}" if origin.port and origin.port != 443 else ""))
        for name, root in controllers.items():
            require(re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name) is not None)
            require(type(root) is dict and set(root) == {"public_key", "cert_sha256", "users"})
            require(type(root["public_key"]) is str and type(root["cert_sha256"]) is str and re.fullmatch(r"[0-9a-f]{64}", root["cert_sha256"]) is not None)
            key = base64.b64decode(root["public_key"], validate=True)
            require(len(key) == 32 and base64.b64encode(key).decode("ascii") == root["public_key"])
            require(type(root["users"]) is list and all(type(user) is str and 0 < len(user) <= 256 for user in root["users"]))
    if not dry:
        protection = json.loads((output / "protection.json").read_bytes(), object_pairs_hook=unique_object)
        require(type(protection) is dict and type(protection.get("protection_rules")) is list)
        require(any(type(rule) is dict and rule.get("type") == "required_reviewers" and rule.get("prevent_self_review") is True and rule.get("reviewers") for rule in protection["protection_rules"]))
    for worker in ("ap-relay", "mcp-plugin"):
        config = {"name": f"grokbot-bitwarden-{worker}-{target}", "main": str((artifact / f"{worker}.mjs").resolve()), "account_id": account,
            "compatibility_date": "2025-07-01" if worker == "ap-relay" else "2026-12-01", "compatibility_flags": ["nodejs_compat"],
            "observability": {"enabled": True}, "vars": {"APP_ENV": "production"}}
        if worker == "ap-relay":
            config["vars"].update({"PRESENCE_AUDIENCE": audience, "PRESENCE_CONTROLLERS": json.dumps(controllers, sort_keys=True, separators=(",", ":"))})
            config.update({"durable_objects": {"bindings": [{"name": "PEER_RELAY_DO", "class_name": "PeerRelayDurableObject"}, {"name": "CONNECTION_GATEWAY_DO", "class_name": "ConnectionGatewayDurableObject"}, {"name": "PRESENCE_BINDING_DO", "class_name": "PresenceBindingDurableObject"}]},
                "migrations": [{"tag": "v1", "new_sqlite_classes": ["PeerRelayDurableObject"]}, {"tag": "v2-connection-gateway", "new_sqlite_classes": ["ConnectionGatewayDurableObject"]}, {"tag": "v3-presence-binding", "new_sqlite_classes": ["PresenceBindingDurableObject"]}],
                "triggers": {"crons": ["0 4 * * *"]},
                "d1_databases": [{"binding": "DB", "database_name": f"grokbot-bitwarden-db-{target}", "database_id": database}],
                "kv_namespaces": [{"binding": "STATUS_KV", "id": namespace}]})
        else:
            config.update({"durable_objects": {"bindings": [{"name": "PAIRING_SESSIONS", "class_name": "PairingSessionDurableObject"}]},
                "migrations": [{"tag": "v1-pairing-sessions", "new_sqlite_classes": ["PairingSessionDurableObject"]}]})
        (output / f"{worker}.json").write_text(json.dumps(config, sort_keys=True) + "\n")
    # The install site mirrors sites/gbb/wrangler.toml. Only staging has a reviewed domain
    # (gbb.salir.one), so production never receives a site config.
    site_note = "install site not published: staging only, production has no reviewed domain"
    if target == "staging":
        config = {"name": f"grokbot-bitwarden-install-{target}", "main": str((artifact / "install-site.mjs").resolve()), "account_id": account,
            "compatibility_date": "2026-12-01", "workers_dev": True,
            "assets": {"directory": str(site.resolve()), "binding": "ASSETS", "not_found_handling": "404-page", "html_handling": "auto-trailing-slash",
                "run_worker_first": ["/mcp", "/pair", "/pair/*", "/vault/identity/*", "/vault/api/*", "/admin", "/admin/*"]},
            "services": [{"binding": "MCP", "service": f"grokbot-bitwarden-mcp-plugin-{target}"}],
            "routes": [{"pattern": "gbb.salir.one", "custom_domain": True}]}
        (output / "install-site.json").write_text(json.dumps(config, sort_keys=True) + "\n")
        site_note = f"install site grokbot-bitwarden-install-{target} at gbb.salir.one ({len(listed)} assets)"
    summary = f"Verified source {source}; manifest {expected}; environment {target}; Wrangler 4.170.0; dry_run={str(dry).lower()}; {site_note}; native activation OFF.\n"
    if env.get("GITHUB_STEP_SUMMARY"):
        with open(env["GITHUB_STEP_SUMMARY"], "a") as report:
            report.write(summary)
    print(summary, end="")
try:
    run()
except (ValueError, KeyError, TypeError, OSError):
    print("Promotion validation failed", file=sys.stderr)
    sys.exit(1)
