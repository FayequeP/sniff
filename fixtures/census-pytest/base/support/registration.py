from functools import wraps


def make_rows(values):
    return list(values)


def wrapped(function):
    @wraps(function)
    def invoke(*args, **kwargs):
        return function(*args, **kwargs)

    return invoke
