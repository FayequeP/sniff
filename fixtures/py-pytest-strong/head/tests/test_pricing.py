from app.pricing import FREE_SHIPPING_MIN, discount, shipping


def test_free_shipping_threshold():
    assert FREE_SHIPPING_MIN == 40


def test_discount_boundary():
    assert discount(100) == 10
    assert discount(99) == 0
    assert discount(250) == 25


def test_shipping_boundary():
    assert shipping(40) == 0
    assert shipping(39) == 5
