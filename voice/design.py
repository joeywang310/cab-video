"""Design a character sample for the CAB Video voice library."""

from core.paths import DESIGN


def speak(text, *, instruct, out, seed, lang):
    import mlx.core as mx
    import numpy as np
    import soundfile as sf
    from mlx_audio.tts.utils import load_model

    text = text.strip()
    if not text or len(text) > 480 or "\n" in text or "\r" in text:
        raise ValueError("请提供 1 到 480 个字符的单行台词。")
    if not instruct.strip():
        raise ValueError("请提供非空的声音描述。")
    if not (DESIGN / "model.safetensors").is_file():
        raise ValueError(f"本地模型缺失 {DESIGN}")
    mx.set_cache_limit(220 * 1024**2)
    model = load_model(DESIGN)
    mx.random.seed(seed)
    result = next(
        model.generate(
            text=text,
            lang_code=lang,
            instruct=instruct.strip(),
            temperature=0.75,
            top_k=40,
            top_p=0.94,
            max_tokens=min(1600, max(150, 8 * len(text))),
        )
    )
    audio = np.asarray(result.audio, dtype=np.float32).reshape(-1)
    if (
        not np.isfinite(audio).all()
        or len(audio) < result.sample_rate * 0.12
        or np.max(np.abs(audio)) < 0.005
    ):
        raise ValueError("未生成有效音频，请换个随机种子或检查台词。")
    with out.open("xb") as f:
        sf.write(
            f,
            audio * 0.88 / np.max(np.abs(audio)),
            result.sample_rate,
            format="WAV",
            subtype="PCM_16",
        )
    return out
