import json
import os
from typing import Any

from openai import OpenAI

ILMU_BASE_URL = "https://api.ilmu.ai/v1"
ILMU_MODEL = "ilmu-glm-5.3"

_client: OpenAI | None = None
_dotenv_loaded = False


def _ensure_env_loaded() -> None:
    global _dotenv_loaded
    if _dotenv_loaded:
        return
    _dotenv_loaded = True
    try:
        from dotenv import load_dotenv

        load_dotenv()
    except ImportError:
        pass


def get_client() -> OpenAI:
    global _client
    if _client is None:
        _ensure_env_loaded()
        api_key = os.getenv("ILMU_API_KEY")
        if not api_key:
            raise RuntimeError(
                "ILMU_API_KEY is not set. Add it to your environment or .env file."
            )
        _client = OpenAI(base_url=ILMU_BASE_URL, api_key=api_key)
    return _client


def extract_receipt(ocr_text: str) -> dict[str, Any]:
    if not ocr_text or not ocr_text.strip():
        return {
            "items": [],
            "tax": 0,
            "service": 0,
            "total": 0.0,
        }

    prompt = f"""
You are extracting information from a restaurant receipt.

Convert the OCR text below into JSON.

Rules:
- Only include actual food or drink items.
- Do not include table numbers, bill numbers, dates, times, headings, or other receipt metadata as items.
- Each item must have a name, quantity, and price.
- Price should be the price of that item.
- Extract the tax amount as an integer if present.(for example, "6% SST" or "SST 6%" -> 6. Do not include the "%")
- Extract the service charge amount as an integer if present.(for example, "10%" -> 10. Do not include the "%")
- If tax is not present, use 0.
- If service charge is not present, use 0.
- Extract the final total if present.
- If the total is not present, use 0.
- Return ONLY valid JSON. Do not include markdown or explanations.

Use exactly this structure:

{{
    "items": [
        {{
            "name": "string",
            "quantity": 1,
            "price": 0.00
        }}
    ],
    "tax": 0,
    "service": 0,
    "total": 0.00
}}

OCR text:

{ocr_text}
"""

    response = get_client().chat.completions.create(
        model=ILMU_MODEL,
        messages=[
            {
                "role": "user",
                "content": prompt,
            }
        ],
        response_format={
            "type": "json_object"
        },
    )

    result = response.choices[0].message.content

    return json.loads(result)