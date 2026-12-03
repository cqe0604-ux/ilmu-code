import json
import os

from openai import OpenAI


client = OpenAI(
    base_url="https://api.ilmu.ai/v1",
    api_key=os.environ["ILMU_API_KEY"],
)


def extract_receipt(ocr_text):
    prompt = f"""
You are extracting information from a restaurant receipt.

Convert the OCR text below into JSON.

Rules:
- Only include actual food or drink items.
- Do not include table numbers, bill numbers, dates, times, headings, or other receipt metadata as items.
- Each item must have a name, quantity, and price.
- Price should be the price of that item.
- Extract the tax amount if present.
- Extract the service charge amount if present.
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
    "tax": 0.00,
    "service": 0.00,
    "total": 0.00
}}

OCR text:

{ocr_text}
"""

    response = client.chat.completions.create(
        model="ilmu-glm-5.3",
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

    # print("\n===== ILMU RAW RESPONSE =====")
    # print(result)
    # print("=============================")

    return json.loads(result)