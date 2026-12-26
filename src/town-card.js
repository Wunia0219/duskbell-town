import { ButtonStyle, ComponentType, escapeMarkdown } from 'discord.js';
import { activeExpedition, avatars, clues, dailyTrips, masks, origins, prices, tripsUsed } from './first-night.js';
import { dailyLifeActions, lifeJobs, lifeProducts, lifeState, masteryLimit } from './life.js';
import { breadHealing, guardHealth, guardTurn, maxHealth } from './red-heart.js';

export const cardPrefix = 'duskbell:v2:';

const row = (...components) => ({ type: ComponentType.ActionRow, components });

function signed(silver) {
  return silver > 0 ? `+${silver}` : String(silver);
}

function receiptLine(receipt) {
  const detail = receipt.silver ? `　${signed(receipt.silver)} 銀 · 餘額 ${receipt.balance} 銀` : '';
  return `收據 #${receipt.id}　${receipt.label}${detail}`;
}

function produceStock(stock) {
  return Object.entries(lifeProducts).map(([id, item]) => `${item.name} ×${stock[id] ?? 0}`).join('　');
}

function redHeartScene(profile, day, preview) {
  const expedition = activeExpedition(profile);
  if (!expedition) {
    if (!preview) return null;
    const lines = ['### 再探紅心王陵', '目的地是永夜雙兔王陵的紅心工坊。發條守衛擋在路上，可交戰或循線索繞過。',
      `確認出發會花 ${prices.entry} 銀與今日 1 趟。倒下或撤退會結束本趟。`];
    if (tripsUsed(profile, day) >= dailyTrips) {
      lines.push('今日的王陵趟次已用完。台灣時間 05:00 補滿兩趟。');
      return { lines, actions: [] };
    }
    if (profile.balance < prices.entry) {
      lines.push('銀幣不足，無法支付入陵費。');
      return { lines, actions: [] };
    }
    return { lines, actions: [['heart-enter', `確認再入陵 · ${prices.entry} 銀`]] };
  }

  const lines = ['### 繼續探索 · 紅心工坊', `出發日 ${expedition.day}　｜　此趟已付入陵費`];
  switch (expedition.phase) {
    case 'approach':
      lines.push('發條守衛堵在工坊門口。它每走三步，右臂就會停一下。牆邊有塊鬆動的銘牌。');
      return { lines, expedition, actions: [['heart-fight', '回合戰鬥'], ['heart-investigate', '和平調查']] };
    case 'investigate':
      if (!expedition.observed) {
        lines.push('銘牌畫著三格齒輪。最後一格的齒輪下面，有道細得像裂縫的門。');
        return { lines, expedition, actions: [['heart-observe', '觀察停擺順序']] };
      }
      lines.push('守衛右臂停下時，維修門的門閂也會鬆開。你可以等第三聲喀噠響起再推門。');
      return { lines, expedition, actions: [['heart-door', '等第三聲喀噠，推開維修門']] };
    case 'fight': {
      lines.push(`**第 ${expedition.round + 1} 回合**　生命 ${expedition.health}/${maxHealth}　｜　發條守衛 ${expedition.enemyHealth}/${guardHealth}`,
        `守衛意圖　${guardTurn(expedition.round).intent}`);
      if (expedition.detail) lines.push(expedition.detail);
      const actions = [['heart-attack', '攻擊'], ['heart-defend', '防禦']];
      if (profile.bread > 0 && expedition.health < maxHealth) {
        actions.push(['heart-bread', `吃黑麥麵包 · 最多回復 ${breadHealing}（剩 ${profile.bread}）`]);
      }
      return { lines, expedition, actions };
    }
  }
}

export function renderCard(player, state, page = 'home', history = []) {
  const { day, profile, version, receipt, notice } = state;
  const id = action => `${cardPrefix}${player}:${version}:${action}`;
  const button = (action, label, style = ButtonStyle.Primary) => ({
    type: ComponentType.Button, style, custom_id: id(action), label
  });
  const select = (action, placeholder, options) => row({
    type: ComponentType.StringSelect, custom_id: id(action), placeholder,
    options: Object.entries(options).map(([value, option]) => typeof option === 'string'
      ? { value, label: option } : { value, label: option.name, description: option.keepsake })
  });
  const secondary = (action, label) => button(action, label, ButtonStyle.Secondary);
  const lines = ['## 🔔 暮鐘鎮'];
  const components = [];
  const adventure = profile?.stage === 'complete' && redHeartScene(profile, day, page === 'red-heart');
  const inTown = profile?.stage === 'complete' && !adventure?.expedition;

  if (profile?.balance !== undefined) {
    lines.push(`**${escapeMarkdown(profile.name)}**　｜　${profile.balance} 銀`,
      `-# 遊戲日 ${day}　·　王陵剩 ${dailyTrips - tripsUsed(profile, day)} 趟`);
  }
  if (notice) lines.push(notice);

  if (page === 'bag' && profile?.balance !== undefined) {
    lines.push('### 角色與背包',
      `${avatars[profile.avatar]} · ${masks[profile.mask]} · ${origins[profile.origin].name}`,
      `黑麥麵包 ×${profile.bread}　火把 ×${profile.torch}　普通材料 ×${profile.materials}`,
      `${profile.tools.join('、')}　｜　${profile.keepsake}　｜　住處 ${profile.lodging}`,
      `經驗 ${profile.experience}　｜　紅心研究 ${profile.research}`,
      `圖鑑 ${profile.catalog.length ? profile.catalog.join('、') : '尚無登錄'}`);
    if (profile.stage === 'complete') lines.push(produceStock(lifeState(profile, day).stock));
    if (history.length) lines.push('### 近期銀幣收據', ...history.map(item => `${item.day} · ${receiptLine(item)}`));
    components.push(row(secondary('home', adventure?.expedition ? '繼續探索' : '回到城鎮')));
  } else if (page === 'market' && inTown) {
    lines.push('### 啵啵的雜貨店', `黑麥麵包 ${prices.bread} 銀／份　｜　火把 ${prices.torch} 銀／份`,
      `背包　黑麥麵包 ×${profile.bread}　火把 ×${profile.torch}　普通材料 ×${profile.materials}`);
    components.push(row(button('buy-bread', `買麵包 · −${prices.bread} 銀`),
      button('buy-torch', `買火把 · −${prices.torch} 銀`)));
    if (profile.materials) {
      const sales = [button('sell-one', `賣材料 1 份 · +${prices.material} 銀`)];
      if (profile.materials > 1) sales.push(button('sell-all',
        `全賣 ${profile.materials} 份 · +${profile.materials * prices.material} 銀`));
      components.push(row(...sales));
    }
    components.push(row(button('produce', '賣生活產物'), secondary('home', '回到城鎮'), secondary('bag', '角色與背包')));
  } else if (page === 'life' && inTown) {
    const life = lifeState(profile, day);
    const remaining = dailyLifeActions - life.used;
    const skills = Object.entries(lifeJobs).map(([id, job]) => `${job.name} ${life.mastery[id] ?? 0}`).join('　');
    lines.push('### 生活', `今日生活剩 ${remaining}/${dailyLifeActions} 次　｜　台灣時間 05:00 補滿`,
      `背包　${produceStock(life.stock)}`, `熟練度　${skills}　｜　每項上限 ${masteryLimit.toLocaleString('en-US')}`,
      `製作配方　1 份${lifeProducts[lifeJobs.craft.input].name} → 1 份${lifeProducts[lifeJobs.craft.output].name}`,
      `市集收購　${Object.values(lifeProducts).map(item => `${item.name} ${item.price} 銀／${item.unit}`).join('　')}`);
    if (remaining > 0) {
      components.push(row(...Object.entries(lifeJobs).map(([id, job]) => ({
        ...button(`life-${id}`, job.label), disabled: Boolean(job.input && !life.stock[job.input])
      }))));
    }
    components.push(row(secondary('market', '去市集'), secondary('home', '回到城鎮')));
  } else if (page === 'produce' && inTown) {
    const { stock } = lifeState(profile, day);
    lines.push('### 啵啵收購生活產物');
    for (const [id, item] of Object.entries(lifeProducts)) {
      const count = stock[id] ?? 0;
      lines.push(`${item.name} ×${count}　｜　${item.price} 銀／${item.unit}`);
      if (!count) continue;
      const sales = [button(`life-sell-${id}-one`, `賣${item.name} 1 ${item.unit} · +${item.price} 銀`)];
      if (count > 1) sales.push(button(`life-sell-${id}-all`,
        `全賣${item.name} ${count} ${item.unit} · +${count * item.price} 銀`));
      components.push(row(...sales));
    }
    components.push(row(secondary('market', '回市集'), secondary('life', '去生活'), secondary('home', '回到城鎮')));
  } else if (adventure) {
    lines.push(...adventure.lines);
    if (adventure.actions.length) components.push(row(...adventure.actions.map(([action, label]) => button(action, label))));
    components.push(adventure.expedition
      ? row(secondary('bag', '角色與背包'), button('heart-retreat', '撤退 · 結束本趟', ButtonStyle.Danger))
      : row(secondary('home', '回到城鎮')));
  } else {
    switch (profile?.stage) {
      case undefined:
        lines.push('🐈 奶油把鐘繩遞給你。', '「拉一下就好。上次有人拉了三下，四位陛下都醒了。」');
        components.push(row(button('open-name', '敲一下暮鐘')));
        break;
      case 'avatar':
        lines.push(`「${escapeMarkdown(profile.name)}，對吧？」奶油翻到旅人名冊的空白頁。`, '選一款固定旅人頭像。');
        components.push(select('avatar', '選擇髮型', avatars));
        break;
      case 'mask':
        lines.push('奶油把面具盒推近了一些。');
        components.push(select('mask', '選擇面具', masks));
        break;
      case 'origin':
        lines.push('「進鎮前，你是做什麼的？」');
        components.push(select('origin', '選擇出身', origins));
        break;
      case 'enroll':
        lines.push('### 確認旅人資料', `${escapeMarkdown(profile.name)}　·　${avatars[profile.avatar]}　·　${masks[profile.mask]}`,
          `${origins[profile.origin].name}　｜　紀念品 ${origins[profile.origin].keepsake}`,
          '入住後領 150 銀、黑麥麵包與火把各兩份、基礎工具和免費旅館房間。');
        components.push(row(button('enroll', '確認創角並入住')));
        break;
      case 'bell':
        lines.push('### 消失的鐘聲', `奶油讓你先把${profile.keepsake}收好，然後把耳朵貼上鐘樓的石牆。`,
          '「裡面有人在敲。你聽見了嗎？」', '鐘繩底下有一枚黃銅齒輪。旁邊的腳印只有進去的那一半。');
        components.push(row(...Object.entries(clues).map(([value, clue]) => button(`clue-${value}`, clue.label))));
        break;
      case 'ready':
        lines.push('### 紅心側門', clues[profile.clue].text,
          `目的地是永夜雙兔王陵的紅心外廊。確認出發會花 ${prices.entry} 銀與今日 1 趟。`);
        components.push(row(button('enter', `確認入陵 · ${prices.entry} 銀`)));
        break;
      case 'tomb':
        lines.push('### 繼續探索 · 紅心外廊', `出發日 ${profile.departureDay}　｜　此趟已付入陵費`,
          '左側的銀兔胸口有個齒輪缺口。優然隔著工坊門說：「試著沿兔耳的方向轉一下。」');
        components.push(row(button('clear', '轉動機關')));
        break;
      case 'report':
        lines.push('### 回鐘樓交差', '機關停了下來。你帶回兩份普通材料，並把銀兔齒輪登錄到圖鑑。',
          `回報「消失的鐘聲」可領 ${prices.reward} 銀，並使用今日的委託額度。`);
        components.push(row(button('report', `交差 · +${prices.reward} 銀`)));
        break;
      case 'complete':
        if (profile.expedition?.phase === 'ended') {
          lines.push('### 紅心工坊 · 上一趟結果', profile.expedition.detail);
          if (profile.expedition.result === 'success') lines.push(profile.expedition.rewards);
          else lines.push('出發時已扣除本趟額度與入陵費。本趟未獲得材料、研究或收藏。');
        } else {
          lines.push('### 第一晚已完成', '奶油收起委託單。「旅館替你留了房。要補明天的火把，就去找啵啵。」');
        }
        components.push(row(button('red-heart', '再探紅心王陵'), button('life', '生活'), secondary('market', '去市集')));
        break;
    }
    if (profile?.balance !== undefined) components.push(row(secondary('bag', '角色與背包')));
  }

  if (receipt) lines.push(`-# ${receiptLine(receipt)}`);
  return { content: lines.join('\n'), components, allowedMentions: { parse: [] } };
}
