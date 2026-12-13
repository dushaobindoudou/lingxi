// The lines the cat says again and again, in one place: they ship recorded (scripts/build-voice-pack.mjs makes
// public/voice/ from this list) and so play at once, offline. A line said anywhere else is spoken as it comes (voice.ts).
// Change a line here, and run the script: test/voice.test.mjs fails while the pack is behind the list.
import { AFFECTION_LINES } from '../anim/interactions.ts';
import { dubbingLines } from '../fx/performance-dubbing.ts';

/** Being petted, by where (main.ts). */
export const PETTING_LINES = { head: '呼噜…再摸摸头～', body: '顺毛好舒服…', belly: '轻一点点，喵～' } as const;
/** 玩法 / 摸摸: the hint when petting mode is turned on (main.ts). */
export const PETTING_HINT = '按住左键，轻轻摸摸我～';
/** The round-number milestones (src-tauri lib.rs record_completion). */
export const MILESTONE_LINES = [10, 50, 100, 250, 500, 1000].map((count) => `我们一起完成 ${count} 件事啦`);
/** What the agent hooks most often have the cat say (src-tauri lib.rs). */
export const AGENT_LINES = ['新一轮对话开始', '本轮回复结束', '需要授权', '想用 Bash，等你批一下', '想用 Edit，等你批一下', '想用 Write，等你批一下'];

export const FIXED_LINES: readonly string[] = [...new Set([
  ...AFFECTION_LINES, ...Object.values(PETTING_LINES), PETTING_HINT, ...dubbingLines(), ...MILESTONE_LINES, ...AGENT_LINES,
])];
