from ocr import extract_text
from extract_receipt import extract_receipt


ocr_text = extract_text("receipt.jpg")

print("===== OCR TEXT =====")
print(ocr_text)

receipt = extract_receipt(ocr_text)

print("\n===== EXTRACTED RECEIPT =====")
print(receipt)