#!/usr/bin/env python3
"""Phase-4 preflight: verify the reflection LM endpoint answers a chat completion.

Reads endpoint + key from the OpenCode provider config (single source of
truth; the key never appears in command lines or the repo)."""
import json
import os
import sys
import urllib.request
from pathlib import Path

CONFIG = Path.home() / ".config" / "opencode" / "opencode.json"


def lm_config():
    cfg = json.loads(CONFIG.read_text())
    prov = cfg["provider"]["blackbox"]
    model = next(iter(prov["models"]))
    return (prov["options"]["baseURL"].rstrip("/") + "/chat/completions",
            model,
            prov["options"].get("apiKey", ""))


def main():
    url, model, key = lm_config()
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": "Reply with exactly: OK"}],
        "max_tokens": 5,
    }
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.loads(r.read().decode())
    except urllib.error.HTTPError as exc:
        sys.exit(f"LM preflight FAILED: HTTP {exc.code} from {url}")
    print("endpoint:", url)
    print("model:", data.get("model"))
    print("reply:", data["choices"][0]["message"]["content"][:50])
    print("LM preflight OK")


if __name__ == "__main__":
    main()