import { activeExpedition, change } from './first-night.js';
import { fishingWeather } from './fishing.js';
import { lifeProducts, lifeState } from './life.js';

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

const seasons = [['冬季', 2], ['春季', 0], ['夏季', -2], ['秋季', 1]];
const weatherRates = { 晴天: 0, 細雨: 5, 河霧: -4, 倒懸潮: 0 };
const supplyNews = [['旅店添置庫存', 4], ['補給車到貨', -2], ['幾家商舖清理存貨', -4], ['渡口增開補給站', 2]];
const cycleIndex = (value, count) => ((value % count) + count) % count;

export function marketConditions(day) {
  const date = new Date(day);
  const days = date.valueOf() / 86_400_000;
  const week = Math.floor(days / 7);
  const weather = fishingWeather(day);
  const [season, seasonRate] = seasons[Math.floor((date.getUTCMonth() + 1) / 3) % 4];
  const [bulletin, supplyRate] = supplyNews[cycleIndex(week, supplyNews.length)];
  const baseline = rates[cycleIndex(days + 2 * week, rates.length)];
  const percent = Math.max(70, Math.min(130, baseline + seasonRate + weatherRates[weather] + supplyRate));
  return { season, weather, bulletin, baseline, percent };
}

function quoteAtRate(baseMaterialPrice, percent) {
  const rate = percent / 100;
  const material = Math.round(baseMaterialPrice * rate);
  return { material, herbs: material, fish: material, salve: Math.round(baseMaterialPrice * 2 * rate) };
}

export function marketQuote(day, { base } = tiers[0]) {
  return quoteAtRate(base, marketConditions(day).percent);
}

export function previousMarketQuote(day, { base }) {
  return quoteAtRate(base, marketConditions(day).baseline);
}

export const marketSaleAction = /^market-sell-(material|herbs|fish|salve)-([1-9][0-9]*)-([1-9][0-9]*)$/;
export const marketQuantityAction = /^market-quantity-(material|herbs|fish|salve)-([1-9][0-9]*)$/;

export function isMarketSale(action) {
  return action === 'sell-one' || action === 'sell-all' || action?.startsWith('life-sell-') || marketSaleAction.test(action);
}

export function marketSaleOffer(profile, item, quantity, quote) {
  const product = item === 'material' ? { name: '普通材料', unit: '份' } : lifeProducts[item];
  const available = (item === 'material' ? profile.materials : profile.life?.stock?.[item]) ?? 0;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > available) return;
  const price = quote[item];
  return { item, ...product, quantity, price, total: quantity * price };
}

export function sellMarketQuantity(profile, day, quote, item, quantity, confirmedPrice) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  if (confirmedPrice !== quote[item]) return { notice: '收購報價已更新，請確認下方的新價格後再出售。' };
  const offer = marketSaleOffer(profile, item, quantity, quote);
  if (!offer) return { notice: '可出售的數量不足，請重新選擇。' };
  const updated = item === 'material' ? { materials: profile.materials - quantity } : {
    life: { ...lifeState(profile, day), stock: { ...profile.life.stock, [item]: profile.life.stock[item] - quantity } }
  };
  return change({ ...profile, ...updated, balance: profile.balance + offer.total },
    `出售${offer.name} ${quantity} ${offer.unit}`, offer.total);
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
