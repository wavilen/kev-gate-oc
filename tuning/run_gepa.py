#!/usr/bin/env python3
"""Phase-4 runner: GEPA tune with the blackbox reflection LM.

Sets the LM_URL/LM_MODEL/LM_KEY env that common.py reads (at import time,
so this must run before tune.py is loaded), taking endpoint + key from the
OpenCode provider config. Run with the gepa venv interpreter:

  <kev-tune>/.venv/bin/python3 tuning/run_gepa.py --target commands [--max-calls N]
"""
import json
import os
import runpy
import sys
from pathlib import Path

CONFIG = Path.home() / ".config" / "opencode" / "opencode.json"


def main():
    cfg = json.loads(CONFIG.read_text())
    prov = cfg["provider"]["blackbox"]
    model = next(iter(prov["models"]))
    url = prov["options"]["baseURL"].rstrip("/") + "/chat/completions"
    os.environ.setdefault("LM_URL", url)
    os.environ.setdefault("LM_MODEL", model)
    if prov["options"].get("apiKey"):
        os.environ.setdefault("LM_KEY", prov["options"]["apiKey"])
    print(f"GEPA reflection LM: {os.environ['LM_URL']} model={os.environ['LM_MODEL']} "
          f"key={'set' if os.environ.get('LM_KEY') else 'none'}")

    here = Path(__file__).parent
    sys.path.insert(0, str(here))
    sys.argv = [str(here / "tune.py")] + sys.argv[1:]
    runpy.run_path(str(here / "tune.py"), run_name="__main__")


if __name__ == "__main__":
    main()