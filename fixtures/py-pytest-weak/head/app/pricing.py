FREE_SHIPPING_MIN = 40


def subtotal(prices):
    return sum(prices)


def discount(total):
    if total >= 100:
        return total * 0.1
    return 0


def shipping(total):
    if total >= FREE_SHIPPING_MIN:
        return 0
    return 5
