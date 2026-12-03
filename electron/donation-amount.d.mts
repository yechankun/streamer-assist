export const donationCurrencies: readonly string[];
export function defaultDonationPrice(currency: string): string;
export function minimumDonationMicros(currency: string): number;
export function donationAmountStep(currency: string): number;
export function validDonationAmount(currency: string, amountMicros: number): boolean;
