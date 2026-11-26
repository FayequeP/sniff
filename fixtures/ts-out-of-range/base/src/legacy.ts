export function shippingCost(weightKg: number, express: boolean): number {
  if (weightKg <= 0) return 0;
  const base = weightKg > 10 ? 25 : 10;
  return express ? base * 2 : base;
}
