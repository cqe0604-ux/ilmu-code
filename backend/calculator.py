import pandas as pd

def calculate_split(
        items : pd.DataFrame,
        assignments : dict[int, list[str]],
        people : list[str]
        ) -> dict[str, float]:
    """
    Calculate each participant's total share of the bill.

    Args:
        items: Bill items DataFrame with 'Item' and 'Price' columns.
        assignments: Maps item indices to assigned participants.
            Missing indices default to all participants.
        people: List of participant names.

    Returns:
        A dictionary mapping participant names to amounts owed.

    Notes:
        Splits each item equally. Skips unassigned items.
        Excludes tax and service charges.
    """
    owed = {person: 0.0 for person in people}

    for i, row in items.iterrows():
        chosen = assignments.get(i, people)

        if not chosen:
            continue

        share = row["Price"] / len(chosen)

        for person in chosen:
            owed[person] += share

    return owed

def calculate_tax(
        owed: dict[str, float],
        tax: int
        ) -> dict[str, float]:
    """
    Apply tax to each participant's amount owed.

    Args:
        owed (dict[str, float]): Dictionary mapping participant names
            to their amounts owed.
        tax (float): Tax percentage to apply (e.g. 6 for 6%).

    Returns:
        dict[str, float]: A new dictionary containing the updated
        amounts after tax has been applied.
    """
    return {
        name : amount * (1 + tax / 100)
        for name, amount in owed.items()
    }