import unittest

import pytest

from app.calc import add, divide


class TestAddition:
    def test_commutative(self):
        assert add(2, 3) == add(3, 2)


def test_division_by_zero_raises():
    with pytest.raises(ZeroDivisionError):
        divide(1, 0)


def test_add():
    # covers positive and mixed-sign inputs
    assert add(2, 3) == 5
    assert add(-1, 1) == 0


def test_divide():
    assert divide(6, 3) == 2


def test_divide_negative():
    assert divide(-6, 3) == -2


class DivideCase(unittest.TestCase):
    def test_fraction(self):
        self.assertEqual(divide(1, 4), 0.25)
