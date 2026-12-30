// Natural Chinese & English action alias mapping so AI agents and scripts can trigger
// expressive cat actions effortlessly without memorizing exact internal clip ids.

const ACTION_ALIASES: Record<string, string> = {
  // Greetings & social
  '打招呼': 'paw-wave',
  '招手': 'paw-wave',
  '挥手': 'paw-wave',
  'wave': 'paw-wave',
  'wave-paw': 'paw-wave',
  'hi': 'paw-wave',
  'hello': 'paw-wave',
  '问好': 'greeting',
  '看着你': 'look-at-you',
  'look': 'look-at-you',

  // Agreement / refusal / emotion
  '点头': 'nod-yes',
  '同意': 'nod-yes',
  '好的': 'nod-yes',
  'nod': 'nod-yes',
  'yes': 'nod-yes',
  '摇头': 'shake-head',
  '拒绝': 'shake-head',
  '不要': 'shake-head',
  'shake': 'shake-head',
  'no': 'shake-head',
  '鞠躬': 'bow',
  '致谢': 'bow',
  '谢谢': 'bow',
  'thanks': 'bow',
  '欢呼': 'cheer',
  '举爪': 'cheer',
  '庆祝': 'cheer',
  'celebrate': 'cheer',
  '转圈': 'spin',
  '转一圈': 'spin',
  '开心转圈': 'spin',
  'twirl': 'spin',
  '探头': 'peek-curious',
  '偷看': 'peek-curious',
  '歪头': 'curious-tilt',
  'peek': 'peek-curious',
  'tilt': 'curious-tilt',

  // Postures & rest
  '坐下': 'sit',
  '端坐': 'sit',
  '趴下': 'loaf',
  '揣手': 'loaf',
  '母鸡蹲': 'loaf',
  '站起来': 'stand-alert',
  '站起': 'stand-alert',
  'stand': 'stand-alert',
  '睡觉': 'curled-sleep',
  '打盹': 'curled-sleep',
  'sleep': 'curled-sleep',
  'nap': 'curled-sleep',
  '伸懒腰': 'stretch-front',
  '伸展': 'stretch-front',
  'stretch': 'stretch-front',

  // Cute / affection / play
  '翻肚皮': 'belly-up',
  '翻身': 'belly-up',
  '打滚': 'roll-right',
  'belly': 'belly-up',
  'roll': 'belly-up',
  '踩奶': 'knead',
  '蹭蹭': 'head-bump',
  '贴贴': 'affection',
  '撒娇': 'affection',
  '呼噜': 'purr-settle',
  '舔爪': 'lick-paw',
  '洗脸': 'wash-face',
  'groom': 'wash-face',
  '喵': 'meow',
  '叫一声': 'meow',
  '哈欠': 'yawn',
  '打哈欠': 'yawn',
  '扑': 'pounce',
  '潜伏': 'stalk-crouch',
  '拍爪': 'toy-swat',
  'swat': 'toy-swat',
  'jump': 'hop-catch',
  '跳': 'hop-catch',

  // WorkBuddy integration action fallbacks when custom pack isn't loaded
  'wb-wave-flag': 'cheer',
  'wb-deploy': 'stretch-front',
  'wb-review': 'curious-tilt',
  'wb-suspend': 'loaf',
};

export function resolveActionAlias(raw: string): string {
  const key = raw.trim().toLowerCase();
  return ACTION_ALIASES[key] ?? ACTION_ALIASES[raw.trim()] ?? raw.trim();
}

const EXPRESSION_ALIASES: Record<string, string> = {
  '收工': '得意',
  '待你确认': '好奇',
  '汇报': '认真',
  '思考': '认真',
  '专注': '专注',
  '完成': '开心',
  '疑惑': '困惑',
  '迷茫': '困惑',
  '享受': '陶醉',
  '舒服': '陶醉',
  '难过': '难过',
  '伤心': '委屈',
  '委屈巴巴': '委屈',
  '惊喜': '闪亮',
  '兴奋': '闪亮',
  '调皮': '调皮',
  '傲娇': '傲娇',
  '无语': '无语',
  '心动': '心动',
  '困倦': '困倦',
  '惊讶': '惊讶',
  '眨眼': '左眼眨',
  'wink': '左眼眨',
  'happy': '开心',
  'curious': '好奇',
  'sleepy': '困倦',
  'angry': '生气',
  'shy': '害羞',
  'proud': '得意',
  'calm': '安然',
  'love': '心动',
  'playful': '调皮',
  'tsundere': '傲娇',
  'speechless': '无语',
  'sad': '难过',
  'surprised': '惊讶',
  'purr': '陶醉',
};

export function resolveExpressionAlias(raw: string, available?: readonly string[]): string {
  const trimmed = raw.trim();
  if (available?.includes(trimmed)) return trimmed;
  const key = trimmed.toLowerCase();
  return EXPRESSION_ALIASES[trimmed] ?? EXPRESSION_ALIASES[key] ?? trimmed;
}
