export const donationCurrencies = Object.freeze(["KRW", "USD", "JPY", "EUR", "GBP", "CAD", "AUD"]);

export function defaultDonationPrice(currency) {
  return currency === "KRW" ? "1000" : currency === "JPY" ? "100" : "1";
}

// Match the existing whole-unit/cent keyboard controls. Explicit amounts above
// this minimum retain the API's integer-micro precision; no float rounding.
export function minimumDonationMicros(currency) {
  return currency === "KRW" || currency === "JPY" ? 1000000 : donationCurrencies.includes(currency) ? 10000 : NaN;
}
export function donationAmountStep(currency) {
  return minimumDonationMicros(currency) / 1000000;
}
export function validDonationAmount(currency, amountMicros) {
  return Number.isSafeInteger(amountMicros) && amountMicros >= minimumDonationMicros(currency) && amountMicros <= 1e15;
}
