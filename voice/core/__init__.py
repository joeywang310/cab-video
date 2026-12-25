"""Local Qwen3-TTS services for CAB Video."""
import json

from .paths import ROOT

__version__ = json.loads((ROOT / "version.json").read_text())["version"]
