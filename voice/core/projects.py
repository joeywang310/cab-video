"""Prepare a narration for the CAB Video sentence editor."""

import video


def prepare(
    *,
    script=None,
    title="未命名旁白",
    voice=None,
    dialogue=False,
    precise=False,
    target=None,
    mood=None,
    strength=None,
    tempo=None,
    pause=None,
    seed=None,
    reference_only=None,
):
    if dialogue and voice is not None:
        raise ValueError("对白模式由每行的人物 ID 指定音色。")
    rows = video.split_script(script, voice or "yuzu", dialogue=dialogue)
    if seed is not None and (type(seed) is not int or not 0 <= seed < 2**31):
        raise ValueError("seed 必须是 0 至 2147483647 的整数。")
    if not 1 <= len(rows) <= video.MAX_LINES:
        raise ValueError(f"工程需包含 1 到 {video.MAX_LINES} 句。")
    overrides = {
        k: v
        for k, v in {
            "voice": voice,
            "tempo": tempo,
            "pause": pause,
            "referenceOnly": reference_only,
        }.items()
        if v is not None
    }
    changed = []
    for row in rows:
        if not isinstance(row, dict):
            raise TypeError("每条分句都需为 JSON 对象。")
        item = {**row, **overrides}
        if mood is not None:
            item["mood"] = (
                video.guess(item["text"])
                if mood == "auto" and isinstance(item.get("text"), str)
                else mood
            )
            item["strength"] = 0.75
        if strength is not None:
            item["strength"] = strength
        changed.append(item)
    video.validate_project(title, changed, target, precise)
    if precise:
        changed = video.segment(changed)
    if seed is not None:
        for i, row in enumerate(changed):
            row["seed"] = (seed + i) % 2**31
            row.pop("variants", None)
    return {
        "title": title.strip(),
        "lines": changed,
        "precise": precise,
        "target": target,
    }
