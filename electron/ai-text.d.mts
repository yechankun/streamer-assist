export const AI_REQUEST_BYTES: number;
export const AI_REQUEST_UNITS: number;
export function analysisRequestLimit(mode?: string): number;
export function utf8Length(value: unknown): number;
export function clipUtf8(value: unknown, maxBytes: number, maxUnits?: number): string;
