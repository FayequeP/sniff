from app.pricing import subtotal


def test_subtotal():
    assert subtotal([1, 2, 3]) == 6
