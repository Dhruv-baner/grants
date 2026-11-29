/** Haiku 5.5 list prices in USD per million tokens, for an estimate only. */
export const PRICE = { in: 0.10, out: 0.50 };
export const costUsd = (u: { in: number; out: number }) => (u.in * PRICE.in + u.out * PRICE.out) / 1e6;
