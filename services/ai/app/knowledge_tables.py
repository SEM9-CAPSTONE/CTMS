"""Verify literal layout tables and repeat proven headers across page breaks."""

import re
import unicodedata

from app.knowledge_chunking import CRITICAL


def matches_native_table_rows(table, page_text, *, restore_lists=False):
    """Verify a complete grid against consecutive, independently extracted PDF lines."""
    data = table.data
    if data.num_rows < 2 or data.num_cols < 2 or len(data.table_cells) != data.num_rows * data.num_cols:
        return False
    grid = {}
    for cell in data.table_cells:
        row, col = cell.start_row_offset_idx, cell.start_col_offset_idx
        if (not 0 <= row < data.num_rows or not 0 <= col < data.num_cols
                or cell.end_row_offset_idx != row + 1 or cell.end_col_offset_idx != col + 1
                or (row, col) in grid or not cell.text.strip()
                  or cell.column_header != (row == 0)):
            return False
        grid[row, col] = cell

    def signature(line):
        line = unicodedata.normalize("NFKC", line)
        # Ignore PDF font-run spacing in words, while retaining numeric token
        # boundaries, signs and decimal separators.
        return "".join(line.split()), re.findall(r"\d+(?:[.,]\d+)*", line)

    rows = [signature(" ".join(grid[row, col].text for col in range(data.num_cols))) for row in range(data.num_rows)]
    lines = [line for line in page_text.splitlines() if line.strip()]
    signatures = [signature(line) for line in lines]
    matches = sum(signatures[i:i + len(rows)] == rows for i in range(len(lines) - len(rows) + 1))
    if matches:
        return matches == 1

    # Wrapped cells may occupy several physical lines. Require independent
    # cell geometry before allowing a row to match across line breaks.
    boxes = [cell.bbox for cell in grid.values()]
    if any(box is None or box.coord_origin != boxes[0].coord_origin for box in boxes):
        return False
    row_bounds = []
    for row in range(data.num_rows):
        row_boxes = [grid[row, col].bbox for col in range(data.num_cols)]
        if any(left.r > right.l for left, right in zip(row_boxes, row_boxes[1:])):
            return False
        direction = 1 if row_boxes[0].coord_origin.value == "TOPLEFT" else -1
        row_bounds.append((min(direction * box.t for box in row_boxes),
                           max(direction * box.b for box in row_boxes)))
    if any(upper[1] > lower[0] for upper, lower in zip(row_bounds, row_bounds[1:])):
        return False

    matched_lines = []
    for start, (first_line, _) in enumerate(signatures):
        if not rows[0][0].startswith(first_line):
            continue
        end = start
        row_lines = []
        for row_text, numbers in rows:
            parts = []
            length = 0
            while end < len(lines) and length < len(row_text):
                parts.append(lines[end])
                length += len(signatures[end][0])
                end += 1
            if signature(" ".join(parts)) != (row_text, numbers):
                break
            row_lines.append(parts)
        else:
            matches += 1
            matched_lines = row_lines
    if matches == 1 and restore_lists:
        for row, parts in enumerate(matched_lines):
            starts = set()
            offset = 0
            for part in parts:
                if re.match(r"\s*(?:\d+[.)]|[•▪◦]|[-–])\s+\S", part):
                    starts.add(offset)
                offset += len(signature(part)[0])
            offset = 0
            for col in range(data.num_cols):
                cell = grid[row, col]
                breaks = [match.start() for match in re.finditer(
                    r"\s+(?=(?:\d+[.)]|[•▪◦]|[-–])\s+\S)", cell.text)
                    if offset + len(signature(cell.text[:match.start()])[0]) in starts]
                offset += len(signature(cell.text)[0])
                for index in reversed(breaks):
                    cell.text = cell.text[:index] + "\n" + cell.text[index:].lstrip()
    return matches == 1


def restore_native_table_lists(document, native_pages):
    changed = set()
    for table in document.tables:
        if len(table.prov) != 1 or not 1 <= table.prov[0].page_no <= len(native_pages):
            continue
        before = [cell.text for cell in table.data.table_cells]
        matches_native_table_rows(table, native_pages[table.prov[0].page_no - 1], restore_lists=True)
        if before != [cell.text for cell in table.data.table_cells]:
            changed.add(table.self_ref)
    return changed


def combine_spanning_cell_text(table):
    """Rejoin text fragments assigned to slots covered by a vertical span."""
    cells = table.data.table_cells
    absorbed = set()
    for index, outer in enumerate(cells):
        if (index in absorbed or outer.bbox is None or not outer.text.strip()
                or outer.end_row_offset_idx - outer.start_row_offset_idx < 2):
            continue
        fragments = sorted(
            ((i, inner) for i, inner in enumerate(cells)
             if i not in absorbed and inner.bbox is not None
             and inner.bbox.coord_origin == outer.bbox.coord_origin
             and inner.start_col_offset_idx == outer.start_col_offset_idx
             and inner.end_col_offset_idx == outer.end_col_offset_idx
             and outer.start_row_offset_idx < inner.start_row_offset_idx
             and inner.end_row_offset_idx == inner.start_row_offset_idx + 1
             and inner.end_row_offset_idx <= outer.end_row_offset_idx
             and inner.bbox.l >= outer.bbox.l - 2 and inner.bbox.r <= outer.bbox.r + 2),
            key=lambda pair: pair[1].start_row_offset_idx,
        )
        if not fragments or len({item.start_row_offset_idx for _, item in fragments}) != len(fragments):
            continue
        outer.text = " ".join(part for part in [outer.text.strip(), *(item.text.strip() for _, item in fragments)] if part)
        boxes = [outer.bbox, *(item.bbox for _, item in fragments)]
        top_left = outer.bbox.coord_origin.value == "TOPLEFT"
        outer.bbox = outer.bbox.model_copy(update={
            "l": min(box.l for box in boxes), "r": max(box.r for box in boxes),
            "t": (min if top_left else max)(box.t for box in boxes),
            "b": (max if top_left else min)(box.b for box in boxes),
        })
        absorbed.update(i for i, _ in fragments)
    if absorbed:
        table.data.table_cells = [cell for i, cell in enumerate(cells) if i not in absorbed]
    return bool(absorbed)


def is_contents_table(table, native_pages):
    """Recognize navigation rows without treating measurements as page numbers."""
    if table.data.num_cols != 2 or not table.prov or not all(
        1 <= p.page_no <= len(native_pages)
        and re.search(r"(?im)^\s*(?:mục lục|(?:table of )?contents)\s*$", native_pages[p.page_no - 1])
        for p in table.prov
    ):
        return False
    rows = {}
    for cell in table.data.table_cells:
        if not cell.text.strip():
            continue
        col = cell.start_col_offset_idx
        row = rows.setdefault(cell.start_row_offset_idx, {})
        if col in row or cell.end_col_offset_idx != col + 1 or cell.end_row_offset_idx != cell.start_row_offset_idx + 1:
            return False
        row[col] = cell.text.strip()
    return (len(rows) >= 3
            and all(set(row) == {0, 1} and re.fullmatch(r"[0-9]{1,5}", row[1]) and re.search(r"[^\W\d_]", row[0]) for row in rows.values())
            and any(re.search(r"\.{3,}|…", row[0]) for row in rows.values()))


def continuation_columns(document, previous, table):
    """Map text columns only when source geometry proves a page continuation."""
    if not previous.prov or not table.prov:
        return None
    before, after = previous.prov[-1], table.prov[0]
    if after.page_no != before.page_no + 1:
        return None
    old_size, size = document.pages[before.page_no].size, document.pages[after.page_no].size
    old_box = before.bbox.to_top_left_origin(old_size.height)
    box = after.bbox.to_top_left_origin(size.height)
    if (abs(old_size.width - size.width) > 1 or
            abs(old_box.l - box.l) > size.width * 0.02 or abs(old_box.r - box.r) > size.width * 0.02 or
            old_box.b < old_size.height * 0.80 or box.t > size.height * 0.12):
        return None
    # A new section between the tables disqualifies a continuation even when
    # it happens to use the same number of columns and page margins.
    for item in document.texts:
        if item.label.value not in {"section_header", "title"}:
            continue
        if any((p.page_no == before.page_no and p.bbox.to_top_left_origin(old_size.height).t >= old_box.b) or
               (p.page_no == after.page_no and p.bbox.to_top_left_origin(size.height).b <= box.t)
               for p in item.prov):
            return None
    columns = []
    for index in range(previous.data.num_cols):
        boxes = [cell.bbox.to_top_left_origin(old_size.height) for cell in previous.data.table_cells
                 if cell.bbox is not None and cell.text.strip() and
                 cell.start_col_offset_idx == index and cell.end_col_offset_idx == index + 1]
        if not boxes:
            return None
        columns.append((min(b.l for b in boxes), max(b.r for b in boxes)))
    if any(left[1] >= right[0] for left, right in zip(columns, columns[1:])):
        return None
    edges = [old_box.l, *[(left[1] + right[0]) / 2 for left, right in zip(columns, columns[1:])], old_box.r]
    mapping = {}
    for cell in table.data.table_cells:
        if not cell.text.strip():
            continue
        if cell.bbox is None or cell.end_col_offset_idx != cell.start_col_offset_idx + 1:
            return None
        bounds = cell.bbox.to_top_left_origin(size.height)
        matches = [index for index in range(len(columns))
                   if bounds.l >= edges[index] - 2 and bounds.r <= edges[index + 1] + 2]
        if len(matches) != 1:
            return None
        index = cell.start_col_offset_idx
        if index in mapping and mapping[index] != matches[0]:
            return None
        mapping[index] = matches[0]
    if len(mapping) != table.data.num_cols or list(mapping[index] for index in sorted(mapping)) != sorted(set(mapping.values())):
        return None
    return mapping


def prepare_tables(document, pages):
    header_sources = {}
    literal_tables = set()
    by_page = {page.page_no: page for page in pages}
    previous = None
    for table, _ in document.iterate_items(traverse_pictures=True):
        if table.label.value not in {"table", "document_index"}:
            continue
        combine_spanning_cell_text(table)
        cells = table.data.table_cells
        if not cells:
            # This is only structural eligibility. The independent raster audit
            # must still prove that an OCR region contains no unread source text.
            has_text = False
            for origin in table.prov:
                page = by_page.get(origin.page_no)
                if page is None:
                    has_text = True
                    continue
                box = origin.bbox.to_top_left_origin(page.size.height)
                has_text |= any(any(c.isalnum() for c in cell.text) and
                                cell.rect.to_bounding_box().to_top_left_origin(page.size.height)
                                .intersection_area_with(box) > 0 for cell in page.cells)
            if not has_text:
                literal_tables.add(table.self_ref)
        elif not any(cell.column_header for cell in cells):
            # A continuation must be on the next physical page, with the same
            # column count and aligned horizontal edges. Never borrow headers
            # just because two tables have similar words or values.
            if previous is not None and previous.prov and table.prov:
                headers = [cell for cell in previous.data.table_cells if cell.column_header]
                mapping = continuation_columns(document, previous, table) if headers else None
                if mapping is not None:
                    depth = max(cell.end_row_offset_idx for cell in headers)
                    table.data.table_cells = [cell.model_copy(deep=True) for cell in headers] + [
                        cell.model_copy(update={"start_row_offset_idx": cell.start_row_offset_idx + depth,
                                                "end_row_offset_idx": cell.end_row_offset_idx + depth,
                                                "start_col_offset_idx": mapping.get(cell.start_col_offset_idx, cell.start_col_offset_idx),
                                                "end_col_offset_idx": mapping.get(cell.start_col_offset_idx, cell.start_col_offset_idx) + 1}, deep=True)
                        for cell in cells
                    ]
                    table.data.num_rows += depth
                    table.data.num_cols = previous.data.num_cols
                    header_sources[table.self_ref] = header_sources.get(previous.self_ref, previous)
            if not any(cell.column_header for cell in table.data.table_cells):
                # A one-column list/contents page has no column relationship to
                # infer. A blank form has source labels but no populated data
                # rows. Serialize both literally rather than inventing headings.
                rows = {}
                for cell in cells:
                    if cell.text.strip():
                        rows.setdefault(cell.start_row_offset_idx, set()).add(cell.start_col_offset_idx)
                first = min(rows, default=0)
                blank_form = (not any(re.search(r"\d", cell.text) or CRITICAL.search(cell.text) for cell in cells)
                              and all(len(columns) <= 1 for row, columns in rows.items() if row != first))
                if table.data.num_cols == 1 or blank_form:
                    literal_tables.add(table.self_ref)
        previous = table
    return header_sources, literal_tables
