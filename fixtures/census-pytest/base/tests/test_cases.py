import os

import pytest

from support import make_rows, wrapped


@wrapped
def test_wrapped():
    assert os.environ["CENSUS_FIXTURE_SETUP"] == "ready"
    assert 2 + 2 == 4


@pytest.mark.parametrize("value", make_rows([1, 2]))
def test_table(value):
    assert value > 0


def make_loop(value):
    def test_generated():
        assert value > 0

    return test_generated


for value in [3, 4]:
    globals()[f"test_loop_{value}"] = make_loop(value)


if True:
    def test_conditional():
        assert True


def test_stable():
    assert 2 + 2 == 4
    assert len("sniff") == 5


def test_zero():
    pass


@pytest.mark.skip(reason="baseline skip")
def test_baseline_skip():
    assert False
