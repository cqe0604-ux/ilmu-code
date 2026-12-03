import string

import pandas as pd
import streamlit as st

st.set_page_config(page_title="Bill Splitter", page_icon="🧾")

# ---------- session state (this is how the app remembers things between clicks) ----------
defaults = {
    "page": "main",          # main / upload / calc / summary
    "bill_name": "",
    "bill_items": pd.DataFrame({"Item": ["", ""], "Price": [0.0, 0.0]}),
    "tax": 0.0,
    "service": 0.0,
    "n_people": 2,
    "assignments": {},       # item index -> list of people
    "saved_bills": [],       # list of finished bills for the "Bills" box
    "confirmed": False,      # True after the user confirms the bill and picks people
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
    if st.button("OK", use_container_width=True):
        st.session_state.n_people = int(n)
        st.session_state.assignments = {}  # reset choices
        st.session_state.confirmed = True
        go("calc")
        st.rerun()


# ---------- Page 1: Main page ----------
def main_page():
    st.title("Main Page")
    c1, c2, c3 = st.columns(3)
    with c1:
        if st.button("➕ New bill", use_container_width=True):
            go("upload")
            st.rerun()
    with c2:
        if st.button("🧾 Bills", use_container_width=True):
            st.session_state.show_bills = True
    with c3:
        if st.button("✈️ Trip", use_container_width=True):
            st.info("Trip feature coming soon.")

    if st.session_state.get("show_bills"):
        st.subheader("Saved bills")
        if not st.session_state.saved_bills:
            st.write("No bills yet.")
        for bill in st.session_state.saved_bills:
            st.write(f"**{bill['name']}** - total RM {bill['total']:.2f}")


# ---------- Page 2: Upload bill ----------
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
        st.caption("Reading the receipt automatically needs OCR. "
                   "For now, type the items below.")

    st.write("Items (use the empty row at the bottom to add an item)")
    st.session_state.bill_items = st.data_editor(
        st.session_state.bill_items,
        num_rows="dynamic",   # this gives you the "Add item" row
        use_container_width=True,
        column_config={"Price": st.column_config.NumberColumn(format="%.2f", min_value=0.0)},
    )

    c1, c2 = st.columns(2)
    st.session_state.tax = c1.number_input("Tax %", 0.0, 100.0, st.session_state.tax)
    st.session_state.service = c2.number_input(
        "Service charge %", 0.0, 100.0, st.session_state.service
    )

    if st.button("Confirm", type="primary"):
        items = st.session_state.bill_items.dropna()
        items = items[items["Item"].astype(str).str.strip() != ""]
        if st.session_state.bill_name.strip() == "":
            st.error("Please enter a bill name.")
        elif items.empty:
            st.error("Please add at least one item.")
        else:
            st.session_state.bill_items = items.reset_index(drop=True)
            participants_dialog()


# ---------- Page 3: Calculation ----------
def calc_page():
    st.title(st.session_state.bill_name)
    people = people_names(st.session_state.n_people)
    st.caption("Everyone shares each item equally by default. "
               "Remove a person from an item if they did not have it.")

    for i, row in st.session_state.bill_items.iterrows():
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
    owed = {p: 0.0 for p in people}

    for i, row in st.session_state.bill_items.iterrows():
        chosen = st.session_state.assignments.get(i, people)
        if not chosen:
            st.warning(f"Nobody is paying for '{row['Item']}'.")
            continue
        share = row["Price"] / len(chosen)
        for p in chosen:
            owed[p] += share

    # tax and service charge are added in proportion to what each person ordered
    factor = 1 + (st.session_state.tax + st.session_state.service) / 100
    result = pd.DataFrame(
        {"Person": list(owed.keys()),
         "Amount (RM)": [round(v * factor, 2) for v in owed.values()]}
    )
    st.dataframe(result, hide_index=True, use_container_width=True)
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
        st.session_state.confirmed = False
        go("main")
        st.rerun()


# ---------- Sidebar: jump to any page ----------
def sidebar():
    st.sidebar.title("🧾 Bill Splitter")
    pages = [
        ("main", "🏠 Main page", True),
        ("upload", "📤 Upload bill", True),
        # these two need a confirmed bill first, so they stay locked until then
        ("calc", "🧮 Calculation", st.session_state.confirmed),
        ("summary", "📊 Summary", st.session_state.confirmed),
    ]
    for page_id, label, enabled in pages:
        is_current = st.session_state.page == page_id
        if st.sidebar.button(
            label,
            key=f"nav_{page_id}",
            disabled=not enabled,
            type="primary" if is_current else "secondary",
            use_container_width=True,
        ):
            go(page_id)
            st.rerun()
    if not st.session_state.confirmed:
        st.sidebar.caption("Confirm a bill first to open Calculation and Summary.")


sidebar()

# ---------- router ----------
{
    "main": main_page,
    "upload": upload_page,
    "calc": calc_page,
    "summary": summary_page,
}[st.session_state.page]()