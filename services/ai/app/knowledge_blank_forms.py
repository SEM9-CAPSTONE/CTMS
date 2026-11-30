"""Identify label-only worksheets with repeated blank field rules."""

import re

from app.knowledge_chunking import CRITICAL


def is_blank_worksheet(page, text: str) -> bool:
    lines = [line.strip() for line in text.splitlines() if any(c.isalnum() for c in line)]
    # A PDF font run may wrap in the middle of a label. Only join it when
    # the same complete field label is independently present on the page.
    field_keys = {"".join(line.casefold().split()) for line in lines if line.endswith(":")}
    joined = []
    for line in lines:
        if (joined and ":" in joined[-1] and not joined[-1].endswith(":")
                and "".join((joined[-1] + line).casefold().split()) in field_keys):
            joined[-1] += " " + line
        else:
            joined.append(line)
    lines = joined
    if len(lines) < 12 or any(
        len(line.split()) > 10 or re.search(r"\d|[.!;]$", line) or CRITICAL.search(line)
        or (":" in line.lstrip(":") and not line.endswith(":"))
        for line in lines
    ):
        return False
    # Count labels with their separator followed by whitespace or another
    # empty label. A dense page of short bullets without fields is insufficient.
    labels = sum(line.endswith(":") and not line.startswith(":") for line in lines)
    if labels < 12 or labels * 5 < len(lines) * 3:
        return False
    for reference in page.get("/Annots") or []:
        annotation = reference.get_object()
        if annotation.get("/Subtype") == "/Widget":
            parent = annotation.get("/Parent")
            parent = parent.get_object() if parent else {}
            value = annotation.get("/V", parent.get("/V"))
            if value is not None and str(value) not in {"", "/Off", "NullObject"}:
                return False
    contents = page.get_contents()
    if contents is None:
        return False
    rules = set()
    current = None
    for operands, operator in contents.operations:
        if operator == b"m":
            current = tuple(map(float, operands))
        elif operator == b"l" and current is not None:
            x, y = map(float, operands)
            if abs(y - current[1]) < 0.5 and abs(x - current[0]) >= 12:
                rules.add((round(min(x, current[0]), 1), round(y, 1), round(abs(x - current[0]), 1)))
            current = (x, y)
        elif operator == b"re":
            x, y, width, height = map(float, operands)
            if abs(width) >= 12 and 0 < abs(height) <= 2:
                rules.add((round(x, 1), round(y, 1), round(abs(width), 1)))
            current = None
        else:
            current = None
    return len(rules) >= 12


def detach_worksheet_items(document, worksheet_pages):
    """Keep page geometry and item references while removing worksheet content from traversal."""
    if not worksheet_pages:
        return
    items = [item for item, _ in document.iterate_items(traverse_pictures=True)]
    removed = {item.self_ref for item in items if item.prov
               and all(origin.page_no in worksheet_pages for origin in item.prov)}
    for item in [document.body, document.furniture, *items]:
        item.children = [ref for ref in item.children if ref.cref not in removed]
