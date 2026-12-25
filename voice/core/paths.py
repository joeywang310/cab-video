"""Read-only resources live with the code. User files can live elsewhere."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "audio"
MODEL = ROOT / "models/Qwen3-TTS-12Hz-1.7B-Base-8bit"
DESIGN = ROOT / "models/Qwen3-TTS-12Hz-1.7B-VoiceDesign-4bit"
REFERENCES = ROOT / "audio/references"
SAMPLES = {
    "peach": ROOT / "audio/offline/peach.wav",
    "yuzu": ROOT / "audio/yuzu/warm.wav",
    "dacey": ROOT / "audio/offline/dacey.wav",
}
