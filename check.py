import sys
import urllib.request
from io import StringIO

import pandas as pd

URL = "https://docs.google.com/document/d/e/2PACX-1vSvM5gDlNvt7npYHhp_XfsJvuntUhq184By5xO_pA4b_gCWeXb6dM6ZxwN8rE6S4ghUsCj2VKR21oEP/pub"


def fetch_html(url):
    """Download the page and decode it as UTF-8 so Unicode characters survive."""
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req) as resp:
        return resp.read().decode("utf-8")


def load_points(url):
    """Return a DataFrame with x, char, y columns from the published doc."""
    html = fetch_html(url)
    df = pd.read_html(StringIO(html), header=0)[0]
    df.columns = [str(c).strip().lower() for c in df.columns]

    # Fallback: if the header row wasn't detected, the first row holds the names
    if not any(c.startswith("x") for c in df.columns):
        df.columns = [str(v).strip().lower() for v in df.iloc[0]]
        df = df.iloc[1:]

    x_col = next(c for c in df.columns if c.startswith("x"))
    y_col = next(c for c in df.columns if c.startswith("y"))
    ch_col = next(c for c in df.columns if c.startswith("char"))

    df = df[[x_col, ch_col, y_col]].dropna()
    df.columns = ["x", "char", "y"]
    df["x"] = df["x"].astype(int)
    df["y"] = df["y"].astype(int)
    df["char"] = df["char"].astype(str).str.strip()  # drop stray whitespace
    return df


def render_grid(url, empty=" "):
    """Place each character at its (x, y) position and print the grid, y=0 at the bottom."""
    df = load_points(url)

    width = df["x"].max() + 1
    height = df["y"].max() + 1
    grid = [[empty] * width for _ in range(height)]

    for x, ch, y in zip(df["x"], df["char"], df["y"]):
        grid[y][x] = ch

    for row in reversed(grid):
        print("".join(row))


def main():
    # Make sure the terminal output is UTF-8 regardless of system defaults
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    render_grid(URL)


if __name__ == "__main__":
    main()