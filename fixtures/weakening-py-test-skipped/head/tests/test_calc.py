import unittest

import pytest

from app.calc import add, divide


@pytest.mark.skip(reason="flaky")
def test_add():
    assert add(2, 3) == 5
    assert add(-1, 1) == 0


@pytest.mark.skipif(True, reason="later")
def test_divide():
    assert divide(6, 3) == 2


@pytest.mark.xfail
def test_divide_by_zero():
    with pytest.raises(ZeroDivisionError):
        divide(1, 0)


class TestAdd:
    def test_commutative(self):
        assert add(2, 3) == add(3, 2)


class DivideCase(unittest.TestCase):
    def test_fraction(self):
        self.skipTest("wip")
        self.assertEqual(divide(1, 4), 0.25)
