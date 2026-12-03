from paddlex import create_pipeline


ocr_pipeline = create_pipeline(
    pipeline="OCR",
    device="cpu"
)


def extract_text(image_path):
    results = ocr_pipeline.predict(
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