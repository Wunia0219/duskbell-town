import { activeExpedition, change } from './first-night.js';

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

export const eventShopPages = /^shop-(ferry|blue)$/;
export const eventShopPurchase = /^shop-buy-(ferry|blue)$/;
const eventShops = {
  ferry: { name: '巡迴商人', visit: 'parcel', weekdays: [5, 6], schedule: '週五、週六',
    opening: '渡口的油布包裹已經送到了。順船而來的商人把乾糧和火把在攤上排開。',
    offer: '渡船補給包', contents: '黑麥麵包 2 份、火把 1 支', goods: { bread: 2, torch: 1 }, price: 9 },
  blue: { name: '神祕商店', visit: 'dry', weekdays: [3, 0], schedule: '週三、週日',
    opening: '退潮露出的藍門內亮著一盞小燈。一位店主把三支乾火把綁成一束，放在門邊。',
    offer: '藍門火把束', contents: '火把 3 支', goods: { torch: 3 }, price: 7 }
};

export function eventShop(profile, key, day) {
  const shop = eventShops[key];
  const known = [0, 1].includes(profile.walks?.[shop.visit]);
  const open = known && shop.weekdays.includes(new Date(day).getUTCDay());
  return { ...shop, known, open, purchased: profile.eventShopOrders?.[key] === day };
}

export function openEventShops(profile, day) {
  return Object.keys(eventShops).flatMap(key => {
    const shop = eventShop(profile, key, day);
    return shop.open ? [[`shop-${key}`, shop.name]] : [];
  });
}

export function buyEventSupplies(profile, key, day, confirmedDay) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  const shop = eventShop(profile, key, day);
  if (confirmedDay !== day) return { notice: '攤位已換日，請先確認今天的供應。' };
  if (!shop.open) return { notice: '今天這個攤位尚未開門。' };
  if (shop.purchased) return { notice: '今天已買過這組補給。' };
  if (profile.balance < shop.price) return { notice: '銀幣不足，這筆交易未成交。' };
  const inventory = Object.fromEntries(Object.entries(shop.goods).map(([item, amount]) => [item, profile[item] + amount]));
  return change({ ...profile, ...inventory, balance: profile.balance - shop.price,
    eventShopOrders: { ...profile.eventShopOrders, [key]: day } }, `購買${shop.offer}（${shop.contents}）`, -shop.price);
}
