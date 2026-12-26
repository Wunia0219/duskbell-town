import { readFile } from 'node:fs/promises';
import { avatars } from './first-night.js';

const portraits = {
  cropped: 'traveler-short-hair-v1.png',
  braid: 'traveler-single-braid-v1.png',
  bob: 'traveler-shoulder-length-v1.png',
  tied: 'traveler-tied-hair-v1.png',
  wavy: 'traveler-long-wavy-v1.png',
  straight: 'traveler-long-straight-v1.png'
};

const scenes = {
  prologue: ['prologue-v1.png', '暮色透進鐘樓，奶油用前爪翻開旅人名冊，旁邊備著墨水和羽毛筆。'],
  theater: ['theater-v1.png', '酒紅布幕拉開，月牙懸在木舞臺上，小凳上放著紙冠與半張面具。'],
  finale: ['finale-v1.png', '鐘樓底下四座石棺敞著，每座棺裡都留著一頂王冠和一張入場券。'],
  dinner: ['dinner-v1.png', '四位國王在鐘樓等你吃晚餐。瑟洛胸前別著紅玫瑰，奶油坐在空椅旁。'],
  'friend-slime': ['companion-slime-v1.png', '迷你史萊姆頂著一片綠葉，肚裡浮著銅扣和兩個小泡泡。'],
  'friend-dragon': ['companion-dragon-v1.png', '胖胖龍仰起頭，一隻爪子搭在空木碗的邊緣。'],
  'friend-chest': ['companion-chest-v1.png', '寶箱怪幼體掀開蓋子，舌尖勾著一把黃銅鑰匙。'],
  'friend-frog': ['companion-frog-v1.png', '王冠蛙披著酒紅色披風，金冠歪向一邊。'],
  'friend-cat': ['companion-cat-v1.png', '透明幽靈貓躍向半空，頸上掛著小銅鈴，尾巴像一縷淡紫色的煙。'],
  'friend-mushroom': ['companion-mushroom-v1.png', '尖叫蘑菇頂著紅褐色斑點傘蓋，舉起雙手放聲高唱。'],
  'friend-chick': ['companion-chick-v1.png', '黃金小雞叼著麥穗，抬起一隻腳往前邁。'],
  'friend-stone': ['companion-stone-v1.png', '神祕石頭閉著眼睛，金色細紋一路延伸到頭頂的蕨葉。'],
  tower: ['duskbell-bell-tower-v2.png', '暮色中的鐘樓，奶油把鐘繩遞給你。'],
  corridor: ['red-heart-outer-corridor-v2.png', '紅心側門前，一隻銀兔胸口缺了齒輪。'],
  river: ['club-sky-river-v1.png', '天河倒懸，空船的兩條纜繩分別繫在岸樁和浮島上。'],
  banquet: ['spade-rose-gate-v1.png', '白薔門裡，烏鴉叼著白玫瑰停在椅背上。長桌邊有餅乾和一只空碟。'],
  library: ['diamond-wordless-library-v1.png', '藍蝶停在月下的窗扣上，鏡中卻已天亮。書桌上有本藍線裝訂的書。'],
  'crown-heart': ['red-heart-crown-v1.png', '暗紅絨布上擱著一頂銀質細冠，正中鑲著一顆紅心。'],
  'crown-club': ['club-crown-v1.png', '碼頭的舊船繩旁，一頂金冠擱在灰綠絨布上。'],
  'crown-spade': ['spade-crown-v1.png', '雕花椅上留著一頂尖齒鐵冠、一根黑羽和一朵白玫瑰。'],
  'crown-diamond': ['diamond-crown-v1.png', '月光照在銀冠的菱形藍寶石上，一隻藍蝶歇在書角。'],
  youran: ['youran-first-meeting-v1.png', '優然把燭台往你這邊挪了挪。'],
  xiache: ['xiache-first-meeting-v1.png', '夏澄把食指抵在唇邊，身後有兩尾金鯉游過。'],
  selo: ['selo-first-meeting-v2.png', '瑟洛手持一朵深紅玫瑰，烏鴉停在身後的椅背上。'],
  wanshi: ['wanshi-first-meeting-v1.png', '萬世遞來一杯熱茶，茶杯上方飛著一隻藍蝶。'],
  'fourth-heart': ['youran-fourth-act-v1.png', '優然皺起眉，攤開畫著貨船的紙。'],
  'fourth-club': ['xiache-fourth-act-v1.png', '夏澄笑著提起藍緞帶上的魚鱗金徽章。'],
  'fourth-spade': ['selo-fourth-act-v1.png', '瑟洛仍捏著深紅玫瑰，聽到流言時瞇起一隻眼。'],
  'fourth-diamond': ['wanshi-fourth-act-v1.png', '萬世低下頭，望著停在指尖的藍蝶。']
};

export async function cardArt({ avatar, preview, scene }, previous) {
  const files = [];
  const attachments = [];
  const embed = {};

  async function attach(name, description) {
    const existing = previous?.find(file => file.name === name);
    if (existing) {
      attachments.push({ id: existing.id });
    } else {
      try {
        const attachment = await readFile(new URL(`../docs/mockups/${name}`, import.meta.url));
        files.push({ attachment, name, description });
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('讀取卡片插圖失敗', name, error.code);
        return;
      }
    }
    return { url: `attachment://${name}` };
  }

  if (Object.hasOwn(portraits, avatar)) {
    const portrait = await attach(portraits[avatar], `旅人頭像 · ${avatars[avatar]}`);
    if (portrait) {
      if (preview) embed.image = portrait;
      else embed.thumbnail = portrait;
      embed.title = `${preview ? '預覽' : '旅人名冊'} · ${avatars[avatar]}`;
    }
  }
  if (scene) embed.image = await attach(...scenes[scene]);
  const embeds = embed.thumbnail || embed.image ? [{ ...embed, color: 0xb59566 }] : [];
  return { embeds, files, attachments };
}
