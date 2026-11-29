import pytest


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setenv("CENSUS_FIXTURE_SETUP", "ready")
