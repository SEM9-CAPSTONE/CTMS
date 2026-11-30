from types import SimpleNamespace

from app.knowledge_blank_forms import is_blank_worksheet


class Worksheet(dict):
    def get_contents(self):
        return SimpleNamespace(operations=[
            ([24, y, 120, 1], b"re") for y in range(20, 300, 20)
        ])


LABELS = "\n".join(["Contact details", *["Your name:"] * 12])


def test_blank_worksheet_requires_field_rules_and_preserves_filled_content():
    page = Worksheet()
    assert is_blank_worksheet(page, LABELS)
    assert not is_blank_worksheet(page, LABELS + "\nLast name: Nguyen")
    assert not is_blank_worksheet(page, LABELS + "\nWeight: 50 kg")
    assert not is_blank_worksheet(page, LABELS + "\nWarning: check the weather")
    page.get_contents = lambda: SimpleNamespace(operations=[])
    assert not is_blank_worksheet(page, LABELS)
