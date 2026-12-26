const rates = [100, 110, 90, 120, 80, 130, 70];
const tiers = [
  { min: 0, base: 14, reward: 30, entry: 6 },
  { min: 70, base: 20, reward: 42, entry: 8 },
  { min: 300, base: 29, reward: 58, entry: 11 },
  { min: 900, base: 41, reward: 76, entry: 16 },
  { min: 1800, base: 54, reward: 90, entry: 23 }
];

export function tariffFor(count) {
  return tiers.findLast(tier => count >= tier.min);
}

export function marketQuote(day, { base: baseMaterialPrice } = tiers[0]) {
  // Advance the cycle an extra two places each week so prices change across week boundaries too.
  const days = Date.parse(`${day}T00:00:00Z`) / 86_400_000;
  const index = days + 2 * Math.floor(days / 7);
  const rate = rates[((index % rates.length) + rates.length) % rates.length] / 100;
  const material = Math.round(baseMaterialPrice * rate);
  return { material, herbs: material, fish: material, salve: Math.round(baseMaterialPrice * 2 * rate) };
}

export function isMarketSale(action) {
  return action === 'sell-one' || action === 'sell-all' || action?.startsWith('life-sell-');
}
