export const wheelColors = [
  "#1fbd88", "#268cda", "#7258cf", "#dc7850", "#bc5797", "#369ca4",
  "#5876d7", "#99804b", "#4aa66a", "#a666cf", "#bf5861", "#547d98",
];

export function rouletteChance(weight: number, total: number): string {
  if (!Number.isFinite(weight) || !Number.isFinite(total) || weight < 0 || total <= 0 || weight > total) return "—";
  const percent = weight / total * 100;
  if (weight > 0 && percent < 0.1) return "<0.1%";
  if (weight < total && percent > 99.9) return ">99.9%";
  return percent.toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "%";
}

function luminance(hex: string): number {
  return [1, 3, 5].map(offset => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}

export function wheelTextColor(background: string): string {
  const light = "#ffffff", dark = "#08090b", value = luminance(background);
  const lightContrast = (1.05) / (value + 0.05);
  const darkContrast = (value + 0.05) / (luminance(dark) + 0.05);
  return lightContrast > darkContrast ? light : dark;
}
