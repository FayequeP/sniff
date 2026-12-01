export function shippingCents(orderCents) {
  return orderCents >= 5000 ? 0 : 499;
}
