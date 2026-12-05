import os

#environment flags
os.environ.setdefault("FLAGS_enable_pir_api", "0")
os.environ.setdefault("FLAGS_enable_pir_in_executor", "0")
os.environ.setdefault("FLAGS_use_mkldnn", "0")
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

import paddle

paddle.set_flags(
    {
        "FLAGS_enable_pir_api": 0,
        "FLAGS_enable_pir_in_executor": 0,
        "FLAGS_use_mkldnn": 0,
    }
)

from pathlib import Path
from typing import Any

from paddlex import create_pipeline


_ocr_pipeline: Any | None = None


#Create pipeline if not existed
def get_ocr_pipeline():
    global _ocr_pipeline
    if _ocr_pipeline is None:
        _ocr_pipeline = create_pipeline(pipeline="OCR", device="cpu")
    return _ocr_pipeline


def _extract_texts_from_result(result: Any) -> list[str]:
    data = getattr(result, "json", None)
    if callable(data):
        data = data()
    if not isinstance(data, dict):
        data = result if isinstance(result, dict) else {}

    res = data.get("res", data)
    rec_texts = res.get("rec_texts") if isinstance(res, dict) else None
    if not rec_texts:
        return []

    return [str(line).strip() for line in rec_texts if str(line).strip()]


def extract_text(image_path: str | Path) -> str:
    path = Path(image_path)
    if not path.is_file():
        raise FileNotFoundError(f"Receipt image not found: {path}")

    results = get_ocr_pipeline().predict(
        input=str(path),
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
    )

    lines: list[str] = []
    for result in results:
        lines.extend(_extract_texts_from_result(result))

    return "\n".join(lines)