from paddlex import create_pipeline


_ocr_pipeline = None


def get_ocr_pipeline():
    global _ocr_pipeline
    if _ocr_pipeline is None:
        _ocr_pipeline = create_pipeline(pipeline="OCR", device="cpu")
    return _ocr_pipeline


def extract_text(image_path: str) -> str:
    results = get_ocr_pipeline().predict(
        input=image_path,
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
    )

    for result in results:
        data = result.json
        texts = data["res"]["rec_texts"]

        return "\n".join(texts)

    return ""