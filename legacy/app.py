import string
import os
import tempfile
import pandas as pd
import streamlit as st
from backend.calculator import (calculate_split, calculate_tax)
from backend.extract_receipt import extract_receipt
from backend.ocr import extract_text

st.set_page_config(page_title ="Bill Splitter", page_icon="🧾")

# ---------- session state (this is how the app remembers things between clicks) ----------

defaults = {
    "page": "main",          #main/ upload/ calc/ summary
    "bill_name": "",
    "items": pd.DataFrame({"Item": ["", ""], "Price": [0.0, 0.0]}),
    "tax": 0,
    "service": 0,
    "n_people": 2,
    "assignments": {},       # item index -> list of people
    "saved_bills": [],       # list of finished bills for the "Bills" box

}

for key, value in defaults.items():
    if key not in st.session_state:
        st.session_state[key] = value


def go(page):
    st.session_state.page = page

def people_names(n):
    # Anonymous A, B, C ... like in your sketch
    return [f"Anonymous {string.ascii_uppercase[i]}" for i in range(n)]


# ---------- Pop-up: number of participants ----------
@st.dialog("Number of participants")
def participants_dialog():
    n = st.number_input(
        "How many people?", min_value=1, max_value=26,
        value=st.session_state.n_people, step=1,
    )
    if st.button("OK", width='stretch'):
        st.session_state.n_people = int(n)
        st.session_state.assignments = {}  # reset choices
        go("calc")
        st.rerun()

# ---------- Page 1: Main page ----------
def _reset_new_bill() -> None:
    st.session_state.bill_name = ""
    st.session_state.items = pd.DataFrame({"Item": ["", ""], "Price": [0.0, 0.0]})
    st.session_state.tax = 0
    st.session_state.service = 0
    st.session_state.n_people = 2
    st.session_state.assignments = {}
    st.session_state.pop("processed_receipt_key", None)


def main_page():
    st.title("Main Page")
    c1, c2, c3 = st.columns(3)
    with c1:
        if st.button("➕ New bill", width='stretch'):
            _reset_new_bill()
            go("upload")
            st.rerun()
    with c2:
        if st.button("🧾 Bills", width='stretch'):
            st.session_state.show_bills = True
    with c3:
        if st.button("✈️ Trip", width='stretch'):
            st.info("Trip feature coming soon.")

    if st.session_state.get("show_bills"):
        st.subheader("Saved bills")
        if not st.session_state.saved_bills:
            st.write("No bills yet.")
        for bill in st.session_state.saved_bills:
            st.write(f"**{bill['name']}** - total RM {bill['total']:.2f}")


# ---------- Page 2: Upload bill ----------
def _run_receipt_extraction(uploaded_file) -> dict:
    suffix = os.path.splitext(uploaded_file.name)[1] or ".png"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(uploaded_file.getvalue())
        tmp_path = tmp.name

    try:
        ocr_text = extract_text(tmp_path)
        return extract_receipt(ocr_text)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def upload_page():
    st.title("Upload bill")

    left, right = st.columns([2, 1])
    with left:
        st.session_state.bill_name = st.text_input(
            "Bill name", value=st.session_state.bill_name
        )
    with right:
        receipt = st.file_uploader("Upload receipt", type=["png", "jpg", "jpeg"])

    if receipt:
        st.image(receipt, width=200)
        file_key = f"{receipt.name}:{receipt.size}"

        if st.session_state.get("processed_receipt_key") != file_key:
            with st.spinner("Reading receipt and extracting items..."):
                extracted = _run_receipt_extraction(receipt)

            rows = []
            for item in extracted.get("items", []):
                name = str(item.get("name", "")).strip()
                raw_qty = item.get("quantity", 1)
                try:
                    qty = max(1, int(round(float(raw_qty))))
                except (ValueError, TypeError):
                    qty = 1

                unit_price = round(float(item.get("price", 0.0) or 0.0), 2)
                if name:
                    for _ in range(qty):
                        rows.append({"Item": name, "Price": unit_price})

            if rows:
                st.session_state["items"] = pd.DataFrame(rows)
            
            st.session_state.tax = extracted.get("tax", 0) or 0
            st.session_state.service = extracted.get("service", 0) or 0
            st.session_state.processed_receipt_key = file_key

    st.write("Items (use the empty row at the bottom to add an item)")
    
    if not isinstance(st.session_state["items"], pd.DataFrame):
        st.session_state["items"] = pd.DataFrame({"Item": [""], "Price": [0.0]})

    st.session_state["items"] = st.data_editor(
        st.session_state["items"],
        num_rows="dynamic",
        width='stretch',
        column_config={"Price": st.column_config.NumberColumn(format="%.2f", min_value=0.0)},
    )

    c1, c2 = st.columns(2)
    st.session_state.tax = c1.number_input("Tax %", 0, 100, st.session_state.tax)
    st.session_state.service = c2.number_input(
        "Service charge %", 0, 100, st.session_state.service
    )

    if st.button("Confirm", type="primary"):
        items = st.session_state["items"].dropna()
        items = items[items["Item"].astype(str).str.strip() != ""]
        if st.session_state.bill_name.strip() == "":
            st.error("Please enter a bill name.")
        elif items.empty:
            st.error("Please add at least one item.")
        else:
            st.session_state["items"] = items.reset_index(drop=True)
            participants_dialog()


# ---------- Page 3: Calculation ----------
def calc_page():
    st.title(st.session_state.bill_name)
    people = people_names(st.session_state.n_people)
    st.caption("Everyone shares each item equally by default. "
               "Remove a person from an item if they did not have it.")

    for i, row in st.session_state["items"].iterrows():
        chosen = st.multiselect(
            f"{i + 1}. {row['Item']}  (RM {row['Price']:.2f})",
            options=people,
            default=st.session_state.assignments.get(i, people),
            key=f"item_{i}",
        )
        st.session_state.assignments[i] = chosen

    st.write(f"Tax: {st.session_state.tax}%  |  Service charge: {st.session_state.service}%")

    if st.button("Summary", type="primary"):
        go("summary")
        st.rerun()


# ---------- Page 4: Summary ----------
def summary_page():
    st.title("Summary")
    people = people_names(st.session_state.n_people)

    owed = calculate_split(st.session_state["items"], st.session_state.assignments, people)
    owed = calculate_tax(owed, st.session_state.tax + st.session_state.service)

    result = pd.DataFrame(
        {"Person": list(owed.keys()),
         "Amount (RM)": [round(v, 2) for v in owed.values()]}
    )
    st.dataframe(result, hide_index=True, width='stretch')
    total = result["Amount (RM)"].sum()
    st.subheader(f"Total: RM {total:.2f}")

    c1, c2 = st.columns(2)
    if c1.button("⬅ Back"):
        go("calc")
        st.rerun()
    if c2.button("Save and finish", type="primary"):
        st.session_state.saved_bills.append(
            {"name": st.session_state.bill_name, "total": total}
        )
        st.session_state.bill_name = ""
        go("main")
        st.rerun()


# ---------- router ----------
{
    "main": main_page,
    "upload": upload_page,
    "calc": calc_page,
    "summary": summary_page,
}[st.session_state.page]()