import Decimal from "decimal.js";

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 30
});

export type MoneyInput = Decimal.Value | null | undefined;

export function decimal(value: MoneyInput) {
  if (value === null || value === undefined || value === "") return new Decimal(0);
  try {
    return new Decimal(value);
  } catch {
    return new Decimal(0);
  }
}

export function money(value: MoneyInput, scale = 2) {
  return decimal(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}

export function moneyNumber(value: MoneyInput, scale = 2) {
  return money(value, scale).toNumber();
}

export function percent(value: MoneyInput) {
  return decimal(value).div(100);
}

export function sumMoney(values: MoneyInput[]) {
  return money(values.reduce<Decimal>((total, value) => total.plus(decimal(value)), new Decimal(0)));
}

export function clampMoney(value: MoneyInput, minimum: MoneyInput = 0) {
  return money(Decimal.max(decimal(value), decimal(minimum)));
}
