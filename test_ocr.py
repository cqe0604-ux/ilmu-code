from ocr import extract_text


text = extract_text("receipt.jpg")

print("----- OCR TEXT -----")
print(text)
print("--------------------")