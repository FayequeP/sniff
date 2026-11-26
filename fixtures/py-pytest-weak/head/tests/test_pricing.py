from app.pricing import discount, shipping


def test_discount():
    assert discount(150) is not None


def test_shipping():
    assert shipping(10)
