// The tool surface an agent sees.
//
// Kept deliberately small. An agent driving a desktop pet does not need forty knobs; it needs
// to be able to answer "what can this thing do", "what is it doing", and then to express
// something. Every tool here maps to one intention, and the descriptions are written for the
// agent rather than for a human reading source - they are the only documentation the model gets.
import { bridge, autoStartNotice } from './bridge.mjs';

/** Trim a tool result to something a model can actually read without burning its context. */
function ok(summary, data) {
  return { summary, ...(data === undefined ? {} : { data }) };
}

/**
 * Append the attribution warning, if the server could not register the identity it speaks for.
 *
 * Silent degradation is the thing to avoid: a reaction that shows up with the neutral two-letter
 * fallback badge instead of the caller's own looks, from the model's side, exactly like success.
 */
function attributed(summary) {
  const notes = [];
  // Said once, on the first result after we started the app. The model should know the cat was
  // not there a moment ago - it changes whether "no reaction" is a bug or a cold start, and it
  // is the sort of thing worth mentioning to the user once rather than silently doing.
  const started = autoStartNotice();
  if (started) notes.push(started);
  const warning = bridge.identityWarning();
  if (warning) notes.push(warning);
  return notes.length ? `${summary} (${notes.join('; ')})` : summary;
}

/**
 * The `priority` knob, mirroring the field the app reads on POST /control.
 *
 * The app quietly rewrites an unrecognised value to "status"; declaring the enum here means a
 * typo is refused by the schema the model reads instead of being silently downgraded. Every
 * stage-contending tool defaults to the priority that fits it, so the common case needs no
 * thought - pass one only when this particular reaction is unusually urgent or unusually cheap.
 */
const PRIORITY = {
  type: 'string',
  enum: ['ambient', 'status', 'report', 'alert'],
  description:
    'How much the user needs to see this, when another agent is already driving the cat. ' +
    'ambient = atmosphere, droppable; status = something changed; report = something finished; ' +
    'alert = the user must look now. Defaults to the right one for this tool. A reaction that ' +
    'does not outrank what is already playing is DROPPED rather than queued - that is intended, ' +
    'do not retry it.',
};

export const tools = [
  {
    name: 'lingxi_capabilities',
    description:
      'List everything the cat can be asked to do: every action clip (with its category and ' +
      'duration), every expression, every theme, every camera angle, every toy and every ' +
      'full-screen performance. CALL THIS FIRST and use ids from it - the library is ' +
      'user-editable, so ids differ between installs and hardcoding them will fail.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const caps = await bridge.capabilities();
      return ok('The cat\'s current capability set.', {
        actions: (caps.actions ?? []).map((a) => ({ id: a.id, name: a.name, category: a.category, duration: a.duration, source: a.source })),
        // `source` says which of these the USER wrote. It matters because actions.json and
        // expressions.json are replaced wholesale: an agent adding a clip has to start from the
        // user's file if there is one, or it silently deletes everything they authored.
        expressions: caps.expressions ?? [],
        assets: caps.assets ?? null,
        performances: (caps.performances ?? []).map((p) => ({ id: p.id, name: p.name, description: p.description })),
        toys: caps.toys ?? [],
        cameras: (caps.cameras ?? []).map((c) => c.id),
        skins: (caps.skins ?? []).map((s) => ({ id: s.id, name: s.name, source: s.source })),
        ...(caps.autoEffects !== undefined ? { autoEffects: caps.autoEffects } : {}),
        ...(caps.humanLines !== undefined ? { humanLines: caps.humanLines } : {}),
        ...(caps.style !== undefined ? { style: caps.style } : {}),
        ...(caps.form !== undefined ? { form: caps.form } : {}),
        ...(caps.model !== undefined ? { model: caps.model } : {}),
        ...(caps.coat !== undefined ? { coat: caps.coat } : {}),
        ...(caps.expectedForm !== undefined ? { expectedForm: caps.expectedForm } : {}),
        ...(caps.expectedHumanModel !== undefined ? { expectedHumanModel: caps.expectedHumanModel } : {}),
        ...(caps.stale !== undefined ? { stale: caps.stale } : {}),
        ...(caps.accessories !== undefined ? { accessories: caps.accessories } : {}),
      });
    },
  },
  {
    name: 'lingxi_state',
    description:
      'What the cat is doing right now: where it is on screen, whether it is walking, resting, ' +
      'playing with a toy or being dragged, which clip is playing, and how engaged the user has ' +
      'been. Use it to avoid interrupting - do not fire a full-screen performance at someone ' +
      'who is mid-drag.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const [status, perception] = await Promise.all([bridge.status(), bridge.perception()]);
      return ok('Current state.', { status, perception });
    },
  },
  {
    name: 'lingxi_say',
    description:
      'Put one short line in a comic speech bubble above the cat\'s head. This is the cat ' +
      'talking, so write it as the cat: short, warm, first person. Not a place for status dumps ' +
      '- one sentence, and never more than about 40 characters if you want it read at a glance.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What the cat says. Max 140 chars; shorter is better.' },
        seconds: { type: 'number', description: 'How long to leave it up. Defaults to a length-based guess.' },
        priority: PRIORITY,
      },
      required: ['text'],
    },
    async run({ text, seconds, priority }) {
      const result = await bridge.control({
        say: text,
        ...(seconds ? { sayMs: Math.round(seconds * 1000) } : {}),
        priority: priority ?? 'status',
      });
      // The bridge reports what it actually did with the text, including any truncation. This
      // used to echo the caller's own string back unconditionally, so a 150-character line came
      // back in full while the cat displayed 140 - the model then told the user something the
      // cat never said.
      return ok(
        attributed(
          `Said: ${result.saidText ?? text}${result.truncated ? ` (truncated to ${result.saidText.length} characters - the bubble holds no more)` : ''}`,
        ),
      );
    },
  },
  {
    name: 'lingxi_act',
    description:
      'High-level compound cat choreography in one call: play an action (supports both canonical ids like ' +
      'paw-wave / nod-yes / shake-head / spin / bow / cheer / belly-up / sit / loaf / stretch-front / meow ' +
      'and Chinese/English aliases like 打招呼 / 点头 / 摇头 / 转圈 / 鞠躬 / 欢呼 / 翻肚皮 / 坐下 / 趴下 / 喵), ' +
      'optionally paired with an expression, a short bubble line, and/or moving to a screen coordinate.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'Action id or natural Chinese/English alias (e.g. paw-wave / 打招呼 / nod-yes / 点头 / spin / 转圈 / bow / 鞠躬 / cheer / 欢呼 / belly-up / 翻肚皮).' },
        expression: { type: 'string', description: 'Optional expression name (e.g. 开心 / 认真 / 好奇 / 温柔 / 闪亮 / 不爽).' },
        say: { type: 'string', description: 'Optional short bubble text to say alongside the action.' },
        moveTo: {
          type: 'object',
          description: 'Optional desktop logical coordinates to walk toward.',
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          required: ['x', 'y'],
        },
        seconds: { type: 'number', description: 'Optional hold duration in seconds (default 4).' },
        priority: PRIORITY,
      },
    },
    async run({ action, expression, say, moveTo, seconds, priority }) {
      if (!action && !expression && !say && !moveTo) {
        throw new Error('Provide at least one of action, expression, say, or moveTo.');
      }
      const holdMs = Math.round((seconds ?? 4) * 1000);
      const summary = [];
      if (action || expression || say) {
        const result = await bridge.control({
          ...(action ? { action } : {}),
          ...(expression ? { expression, holdMs } : {}),
          ...(say ? { say, sayMs: Math.min(8000, Math.max(1800, holdMs)) } : {}),
          priority: priority ?? 'status',
        });
        if (result.applied?.length) summary.push(...result.applied);
      }
      if (moveTo && Number.isFinite(moveTo.x) && Number.isFinite(moveTo.y)) {
        await bridge.intent({ targetPoint: { x: moveTo.x, y: moveTo.y }, holdMs });
        summary.push(`moveTo=(${Math.round(moveTo.x)},${Math.round(moveTo.y)})`);
      }
      return ok(attributed(`Acted: ${summary.join(', ') || 'ok'}`));
    },
  },
  {
    name: 'lingxi_express',
    description:
      'Set the cat\'s face and/or play one action clip. This is the main way to reflect how work ' +
      'is going without saying anything: 认真 while building, 开心 on a green test run, 不爽 on a ' +
      'failure. Use ids from lingxi_capabilities.',
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'Expression name, e.g. 开心 / 认真 / 不爽.' },
        action: { type: 'string', description: 'Action clip id, e.g. paw-wave / stretch-front.' },
        seconds: { type: 'number', description: 'How long to hold the expression.' },
        holdMs: { type: 'number', description: 'Optional hold duration in milliseconds (alternative to seconds).' },
        priority: PRIORITY,
      },
    },
    async run({ expression, action, seconds, holdMs, priority }) {
      if (!expression && !action) throw new Error('Give an expression, an action, or both.');
      const resolvedHoldMs = Number.isFinite(holdMs) ? Math.round(holdMs) : Math.round((seconds ?? 4) * 1000);
      const result = await bridge.control({
        ...(expression ? { expression, holdMs: resolvedHoldMs } : {}),
        ...(action ? { action } : {}),
        priority: priority ?? 'status',
      });
      return ok(attributed(`Applied: ${result.applied?.join(', ')}`));
    },
  },
  {
    name: 'lingxi_perform',
    description:
      'Run one of the scripted full-screen set pieces (it charges the screen, speed lines, ' +
      'impact flash, the lot). These take over the screen for several seconds, so save them for ' +
      'moments that earn it. Automatic use obeys the user setting and cooldown; set automatic=false only for an explicit user request.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Performance id from lingxi_capabilities.' },
        automatic: { type: 'boolean', default: true, description: 'True for an agent-chosen surprise. False only when the user explicitly requested this performance.' },
        priority: PRIORITY,
      },
      required: ['id'],
    },
    async run({ id, automatic = true, priority }) {
      const caps = await bridge.capabilities();
      const policy = caps.autoEffects;
      if (automatic && policy?.enabled !== true) {
        return ok('Automatic effects are disabled or unsupported; skipped. Do not enable them for the user.', { skipped: true });
      }
      if (automatic && policy.remainingCooldownMs > 0) {
        return ok('Automatic effects are cooling down; skip this moment without retrying.', { skipped: true });
      }
      const result = await bridge.control({ perform: id,
        ...(policy ? { performAutomatic: automatic } : {}),
        priority: priority ?? (automatic ? 'ambient' : 'report') });
      return ok(attributed(result.queued ? `Queued ${id}.` : `Requested ${id}.`), result);
    },
  },
  {
    name: 'lingxi_play',
    description:
      'Put a toy on the desktop or take it away. The cat drops what it is doing and plays with ' +
      'it: the yarn ball arrives on the pointer to be thrown, the wand is chased and jumped at, ' +
      'the laser is chased and never caught; petting lets the user stroke its head, body or offered belly. Good for "you have been at this for two hours".',
    inputSchema: {
      type: 'object',
      properties: {
        toy: { type: 'string', enum: ['yarn', 'feather', 'laser', 'pet', 'petting', 'none'] },
        priority: PRIORITY,
      },
      required: ['toy'],
    },
    async run({ toy, priority }) {
      await bridge.control({ toy, priority: priority ?? 'status' });
      return ok(attributed(toy === 'none' ? 'Put the toy away.' : `Put out the ${toy}.`));
    },
  },
  {
    name: 'lingxi_remember',
    description:
      'Write one thing the cat should remember about its owner. This is what makes it feel like ' +
      'it knows them over time. Write ONE fact per call, in plain language, as an observation: ' +
      '"prefers TypeScript over JS", "works late on Thursdays", "gets frustrated by flaky tests". ' +
      'Do not store secrets, credentials, or anything the user would not want written to a plain ' +
      'file on their disk - this is saved as readable JSON they can open.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'One fact, one sentence.' },
        kind: {
          type: 'string',
          enum: ['owner', 'project', 'preference', 'moment'],
          description: 'owner = about the person, project = about what they are building, preference = how they like to work, moment = something that happened.',
        },
      },
      required: ['text'],
    },
    async run({ text, kind }) {
      await bridge.remember(text, kind ?? 'moment');
      return ok(`Remembered: ${text}`);
    },
  },
  {
    name: 'lingxi_recall',
    description:
      'Everything the cat currently remembers about its owner, plus how many tasks it has seen ' +
      'through with them. Read this before deciding how to greet them or what to bring up.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const memory = await bridge.memory();
      return ok(`${memory.notes?.length ?? 0} notes, ${memory.completed_tasks ?? 0} tasks completed together.`, memory);
    },
  },
  {
    name: 'lingxi_remind',
    description:
      'Have the cat bring something up later. It surfaces as the cat looking up and saying the ' +
      'line, not as a system notification - so phrase it as the cat would. Set one without being ' +
      'asked when the user says they will do something later ("等下", "明天", "开完会"), when you ' +
      'see something with a deadline (a meeting, an expiring cert), or after hours of unbroken ' +
      'work (a tender 45-minute break). Tell them you set it. A reminder that comes due while ' +
      'nobody is at the machine waits until they are back. For a standing one ("every day at ' +
      '09:30", "every hour") give dueAt for the first time and repeatEveryMinutes; it keeps its ' +
      'own schedule.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What the cat should say when the time comes.' },
        inMinutes: { type: 'number', description: 'How long from now. Use this OR dueAt.' },
        dueAt: { type: 'number', description: 'Unix milliseconds. Use this OR inMinutes.' },
        mood: {
          type: 'string',
          enum: ['focused', 'proud', 'tender', 'sad', 'frustrated', 'anxious', 'weary', 'playful', 'curious'],
          description: 'The tone it is delivered in: tender for "drink some water", anxious for "taxes are due".',
        },
        repeatEveryMinutes: {
          type: 'number',
          description: 'Make it a standing reminder that re-arms itself (minimum 5). 1440 = daily at the same time.',
        },
      },
      required: ['text'],
    },
    async run({ text, inMinutes, dueAt, mood, repeatEveryMinutes }) {
      if (inMinutes == null && dueAt == null) throw new Error('Give inMinutes or dueAt.');
      if (inMinutes != null && !Number.isFinite(inMinutes)) throw new Error('inMinutes must be a finite number.');
      if (dueAt != null && !Number.isFinite(dueAt)) throw new Error('dueAt must be a finite unix timestamp in ms.');
      if (repeatEveryMinutes != null && !Number.isFinite(repeatEveryMinutes)) throw new Error('repeatEveryMinutes must be a finite number.');
      const when = dueAt != null ? { dueAt } : { inMinutes };
      const extra = {
        ...(mood ? { mood } : {}),
        ...(repeatEveryMinutes ? { repeatEveryMinutes } : {}),
      };
      const result = await bridge.remind(text, { ...when, ...extra });
      const due = new Date(dueAt ?? Date.now() + inMinutes * 60_000).toLocaleString();
      return ok(
        `Reminder set (${result.id}) for ${due}` +
          (repeatEveryMinutes ? `, repeating every ${repeatEveryMinutes} min` : '') + '.',
      );
    },
  },
  {
    name: 'lingxi_reminders',
    description:
      'List all scheduled reminders (including recurring health plan items) with their ids, ' +
      'next due timestamps, text, mood, repeat interval, and source. Call this before adding ' +
      'or tuning a health plan so you never create duplicate reminders.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const items = await bridge.reminders();
      const pending = Array.isArray(items) ? items.filter((r) => !r.done) : [];
      return ok(`${pending.length} pending reminder(s).`, { reminders: pending });
    },
  },
  {
    name: 'lingxi_cancel_reminder',
    description:
      'Cancel and remove one reminder by its id from lingxi_reminders. Use this when updating ' +
      'a user\'s personalized health plan or removing a noisy/superseded schedule.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, description: 'Exact reminder id from lingxi_reminders.' },
      },
      required: ['id'],
    },
    async run({ id }) {
      const result = await bridge.cancelReminder(id);
      return ok(`Cancelled reminder ${result.removed ?? id}.`, result);
    },
  },
  {
    name: 'lingxi_wellness',
    description:
      'Read the user\'s live AI usage load (continuous active minutes, today active minutes, ' +
      '15m/60m interaction frequency, recent failure/frustration streak, cooldown, adaptiveHealth) ' +
      'and inferred healthy behavior recommendations (calm_down / hydrate / stand_stretch / ' +
      'walk_around / eye_rest / wind_down). More than advice: pass nudge:true to DRIVE ' +
      'Lingxi\'s built-in health reminder channel - the desktop companion itself shows the 健康关怀 ' +
      'bubble, expression, action and system notification (when hidden), and records the 25-minute ' +
      'cooldown. Use nudge:true when the user explicitly asks to be reminded now (e.g. 提醒我喝水 / ' +
      '起来走走 / 看看远处) or when shouldNudgeNow is true at a natural pause. Omit kind to use the ' +
      'inferred primaryRecommendation, or pass kind for an explicitly requested action. Pass text ' +
      'for a personalised short line (<=120 chars) and force:true only when the user explicitly ' +
      'asks for an immediate reminder (bypasses cooldown/away; requires trusted permission). ' +
      'Do not send a duplicate lingxi_say after nudge succeeds. ackKind is only for a manual ' +
      'reminder you delivered yourself, or "break" when the user took a rest.',
    inputSchema: {
      type: 'object',
      properties: {
        nudge: {
          type: 'boolean',
          description: 'Deliver a built-in health reminder through Lingxi now (bubble + expression + action + notification if hidden) and record cooldown.',
        },
        kind: {
          type: 'string',
          enum: ['calm_down', 'hydrate', 'stand_stretch', 'walk_around', 'eye_rest', 'wind_down'],
          description: 'With nudge:true, request a specific health action; omit to use the inferred primaryRecommendation.',
        },
        text: {
          type: 'string',
          maxLength: 120,
          description: 'With nudge:true, optional custom short line spoken by the companion (<=120 chars, no character-name prefix).',
        },
        force: {
          type: 'boolean',
          description: 'With nudge:true, bypass cooldown/away checks. Use ONLY when the user explicitly asks for an immediate reminder; requires trusted agent permission.',
        },
        ackKind: {
          type: 'string',
          enum: ['calm_down', 'hydrate', 'stand_stretch', 'walk_around', 'eye_rest', 'wind_down', 'break'],
          description: 'Optional: mark that you just delivered a gentle nudge yourself (or pass "break" when the user took a rest) to start the 25-minute cooldown.',
        },
      },
    },
    async run({ nudge, kind, text, force, ackKind } = {}) {
      if (nudge) {
        const payload = {};
        if (kind) payload.kind = kind;
        if (text) payload.text = text;
        if (force) payload.force = true;
        const result = await bridge.nudgeWellness(payload);
        const snapshot = result?.snapshot ?? result;
        const delivered = result?.delivered === true;
        const summary = delivered
          ? `Health reminder delivered by Lingxi (${result.kind}): ${result.text ?? ''}${result.force ? ' [forced]' : ''}; 25-minute cooldown started.`
          : `Health reminder not delivered (${result?.reason ?? 'unknown'})${result?.cooldownRemainingMinutes ? `, ${result.cooldownRemainingMinutes}m cooldown remaining` : ''}. ${result?.hint ?? ''}`.trim();
        return ok(summary, result ?? snapshot);
      }
      const snapshot = ackKind ? await bridge.ackWellness(ackKind) : await bridge.wellness();
      const top = snapshot.primaryRecommendation;
      const summary = ackKind
        ? `Wellness nudge recorded (${ackKind}); next auto-nudge after ${snapshot.cooldownRemainingMinutes ?? 25} min.`
        : top
          ? `Active ${snapshot.continuousActiveMinutes ?? 0}m (${snapshot.interactionsLast15m ?? 0} turns/15m, cadence=${snapshot.cadence ?? 'steady'}): suggest ${top.kind} (${top.title}). Call with nudge:true to deliver it through Lingxi.`
          : `Active ${snapshot.continuousActiveMinutes ?? 0}m (${snapshot.interactionsLast15m ?? 0} turns/15m, cadence=${snapshot.cadence ?? 'idle'}): user looks balanced. adaptiveHealth=${snapshot.adaptiveHealth === true}.`;
      return ok(summary, snapshot);
    },
  },
  {
    name: 'lingxi_look',
    description:
      'Change how the companion is framed or styled: camera angle, theme/skin, companion form, ' +
      'character model, or character wardrobe/appearance details (humanLooks).',
    inputSchema: {
      type: 'object',
      properties: {
        camera: { type: 'string', description: 'Camera preset id from lingxi_capabilities.' },
        skin: { type: 'string', description: 'Theme id from lingxi_capabilities.' },
        form: { type: 'string', enum: ['cat', 'human'], description: 'Switch between cat and humanoid companion.' },
        humanModel: { type: 'string', description: 'Humanoid character id (keqing, huangquan, jinliu, yaemiko, raiden, furina).' },
        humanLooks: {
          type: 'object',
          description: 'Wardrobe & appearance detail overrides merged onto the active humanoid character (e.g. hosiery, hosieryPreset, knitPattern, cuffDesign, hosieryDenier, hosieryGloss, shoes, outfit, hair, raindrops, wind, or custom keys).',
        },
        humanName: { type: 'string', description: 'Custom display name for the active humanoid character.' },
        kittenModel: { type: 'string', description: '3D cat body id (lingxi, a, b, c, e).' },
        kittenCoat: { type: 'string', description: '3D cat coat id (lingxi, original, or 0..35).' },
        accessory: { type: 'string', description: 'Accessory id (bell-collar, ribbon, scarf, sprout, flower, none).' },
      },
    },
    async run({ camera, skin, form, humanModel, humanLooks, humanName, kittenModel, kittenCoat, accessory }) {
      const patch = {
        ...(camera ? { camera } : {}),
        ...(skin ? { skin } : {}),
        ...(form ? { form } : {}),
        ...(humanModel ? { humanModel } : {}),
        ...(humanLooks ? { humanLooks } : {}),
        ...(humanName ? { humanName } : {}),
        ...(kittenModel ? { kittenModel } : {}),
        ...(kittenCoat ? { kittenCoat } : {}),
        ...(accessory ? { accessory } : {}),
      };
      if (!Object.keys(patch).length) throw new Error('Provide at least one appearance field to change.');
      const result = await bridge.control(patch);
      return ok(`Applied: ${result.applied?.join(', ')}`);
    },
  },
  {
    name: 'lingxi_configure',
    description:
      'Read or customize ANY Lingxi setting and character detail: scale, visible, camera, scene ' +
      '(system/atelier/mist/dusk/night/guofeng), autoEffects (automatic surprise FX), healthPlan ' +
      '(adaptive wellness nudges), form, humanModel, humanLooks (wardrobe/hosiery/shoes/outfit/rain/wind/custom keys), ' +
      'humanName, humanLines (per-character custom speech lines; keys keqing/huangquan/jinliu/yaemiko/raiden/furina, <=8 lines each, empty array restores defaults), ' +
      'humanGame (butterfly/stargaze/breeze/rain/touch/none), kittenModel, kittenCoat, accessory, ' +
      'catName, catPersonality, behaviorPreset (quiet/balanced/lively), personalityTraits, voice, and ' +
      'inputAvoidance. Call with no arguments to inspect all current settings and available options.',
    inputSchema: {
      type: 'object',
      properties: {
        scale: { type: 'number', enum: [0.25, 0.5, 1], description: 'Desktop size preset.' },
        visible: { type: 'boolean', description: 'Show or hide the desktop companion.' },
        resetPosition: { type: 'boolean', description: 'Recenter the companion on the desktop floor/work area.' },
        camera: { type: 'string', description: 'Camera angle preset.' },
        skin: { type: 'string', description: 'Cat theme/skin id from lingxi_capabilities.' },
        scene: { type: 'string', enum: ['system', 'atelier', 'mist', 'dusk', 'night', 'guofeng'], description: 'Studio & speech-bubble space backdrop theme (includes traditional Chinese guofeng courtyard and system dark/light sync).' },
        autoEffects: { type: 'boolean', description: 'Enable or disable automatic surprise FX performances and musical cues.' },
        healthPlan: { type: 'boolean', description: 'Enable or disable adaptive frequency/duration-based health care reminders.' },
        form: { type: 'string', enum: ['cat', 'human'], description: 'Companion form.' },
        humanModel: { type: 'string', description: 'Humanoid character id.' },
        humanLooks: { type: 'object', description: 'Arbitrary key-value appearance/wardrobe overrides for the active humanoid character.' },
        humanName: { type: 'string', description: 'Custom display name for the active humanoid character.' },
        humanLines: {
          type: 'object',
          description: 'Per-character custom speech lines, keyed by keqing / huangquan / jinliu / yaemiko / raiden / furina; each value is an array of up to 8 strings (<=48 chars). Pass an empty array for a character to restore the lingxi-lines defaults.',
          additionalProperties: { type: 'array', items: { type: 'string' }, maxItems: 8 },
        },
        humanGame: { type: 'string', enum: ['butterfly', 'stargaze', 'breeze', 'rain', 'touch', 'none'], description: 'Start or stop an interactive desktop game with the humanoid companion.' },
        kittenModel: { type: 'string', description: '3D cat body model id.' },
        kittenCoat: { type: 'string', description: '3D cat coat id.' },
        accessory: { type: 'string', description: 'Cat accessory id.' },
        catName: { type: 'string', description: 'Custom cat name.' },
        catPersonality: { type: 'string', description: 'Custom cat personality note.' },
        behaviorPreset: { type: 'string', enum: ['quiet', 'balanced', 'lively'], description: 'Cursor avoidance preset.' },
        personalityTraits: {
          type: 'object',
          properties: {
            independence: { type: 'number' },
            curiosity: { type: 'number' },
            gentleness: { type: 'number' },
            playfulness: { type: 'number' },
            sleepiness: { type: 'number' },
          },
        },
        voice: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            sfx: { type: 'boolean' },
            volume: { type: 'number' },
            voice: { type: 'string' },
          },
        },
        inputAvoidance: { type: 'boolean', description: 'Avoid active text input regions.' },
      },
    },
    async run(args = {}) {
      const keys = Object.keys(args).filter((k) => args[k] !== undefined);
      if (!keys.length) {
        const status = await bridge.status();
        return ok('Current Lingxi configuration and available options.', status);
      }
      const patch = Object.fromEntries(keys.map((k) => [k, args[k]]));
      const result = await bridge.control(patch);
      return ok(`Updated: ${result.applied?.join(', ') || 'ok'}`, result);
    },
  },
  {
    name: 'lingxi_register',
    description:
      'Register yourself with the cat: a name, a badge emoji and a colour. That badge is how the '
      + 'user tells your reactions apart from another agent\'s when several drive the same cat, '
      + "so pick ONE emoji and keep it. If this server has a configured id to speak as "
      + '(~/.lingxi/agent.json, or LINGXI_AGENT), registration already happens automatically '
      + 'before every reaction and you do not need to call this - reach for it only to change '
      + 'that identity or to set a logo.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Stable id for you, e.g. "claude-code". Defaults to the id this server is configured with (~/.lingxi/agent.json), which is the one your reactions are already signed with.' },
        name: { type: 'string', maxLength: 24, description: 'Display name.' },
        badge: { type: 'string', description: 'One emoji you choose for yourself. Max 2 characters.' },
        color: { type: 'string', description: 'Badge ring colour, #rgb or #rrggbb.' },
        logo: {
          type: 'string',
          description:
            'A mark to show next to the cat when it speaks for you: a small flat SVG document ' +
            '(starting with <svg) or a data:image/(svg+xml|png|webp) URI. No <script>, no external ' +
            'hrefs, no <image> - they are refused. Readable at 22px.',
        },
      },
    },
    async run({ id, name, badge, color, logo }) {
      const target = (id ?? bridge.agentId() ?? '').trim();
      if (!target) throw new Error('Give an id, or configure one for this server in ~/.lingxi/agent.json.');
      const result = await bridge.register({ id: target, name, badge, color, logo });
      return ok(
        `Registered as ${result.agent?.badge ?? ''} ${result.agent?.name ?? target}.`,
        result.agent,
      );
    },
  },
  {
    name: 'lingxi_task',
    description:
      'Report a real user task, as DSH does: send running when it starts and a terminal state '
      + 'when it ends, reusing the same taskId. summary is required and must name the task, '
      + 'specific result, and next action or exact question when one exists; never say only '
      + '"done" or "turn ended". The cat chooses expression and action from state/kind/mood. '
      + 'Host lifecycle hooks are a fallback for an unreported turn, not a substitute for this report.',
    inputSchema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          // The same eight the app, the schema and the adapter speak - `needs_approval` was
          // added everywhere but here, and a model reading only this enum would never send
          // the one state that means "a tool call is blocked on the user, right now".
          enum: ['queued', 'running', 'blocked', 'needs_input', 'needs_approval', 'completed', 'failed', 'cancelled'],
        },
        kind: {
          type: 'string',
          enum: ['build', 'test', 'deploy', 'review', 'search', 'write', 'chat', 'other'],
        },
        mood: {
          type: 'string',
          enum: ['focused', 'proud', 'tender', 'sad', 'frustrated', 'anxious', 'weary', 'playful', 'curious'],
          description:
            'How the work FEELS, in one word. This is the dimension that makes the cat answer a ' +
            'person rather than a process - and you are the only one who can judge it, because ' +
            'you have the content. Send it whenever you can. The cat does not mirror the mood: ' +
            'frustrated is met with comfort, weary with an invitation to stop, anxious with ' +
            'steadiness. Only the good moods are joined.',
        },
        taskId: { type: 'string', minLength: 1, description: 'Stable internal id; reuse it from running through terminal state. Never show it to the user.' },
        session: { type: 'string', maxLength: 128, description: 'Actual host session/thread id, when known. Matches lifecycle hooks to this report; omit when unknown and never borrow another session id.' },
        summary: { type: 'string', maxLength: 140, description: 'Concrete task and result or exact question, in the user\'s language. Up to 140 characters; do not pre-truncate to a slogan.' },
        progress: { type: 'number', minimum: 0, maximum: 1, description: 'Optional 0..1 completion ratio for long-running tasks.' },
        action: {
          type: 'string',
          maxLength: 64,
          description:
            'Optional clip id from lingxi_capabilities, for a HIGHLIGHT only - a milestone, a risk cleared, a delivery. ' +
            'It overrides the mapped clip for this one event; the reaction map the user can retune stays the default, ' +
            'so do not use it for ordinary reports. An id that is not in the current library is ignored. ' +
            'At most one per task.',
        },
        agent: { type: 'string', description: 'Override who this is reported as. Defaults to the id this server is configured with - only set it to speak as someone else.' },
      },
      required: ['state', 'taskId', 'summary'],
    },
    async run({ state, kind, mood, taskId, session, summary, progress, action, agent }) {
      const who = agent ?? bridge.agentId();
      const result = await bridge.taskEvent({
        state,
        kind,
        mood,
        taskId,
        session,
        summary,
        ...(Number.isFinite(progress) ? { progress } : {}),
        ...(action ? { action } : {}),
        agent,
        provider: who ?? 'mcp',
      });
      return ok(
        attributed(
          result.recorded === false
            ? `Not recorded: ${result.reason ?? 'unrecognised event'}`
            : `Reported ${kind ?? 'other'} ${state}${mood ? ` (${mood})` : ''}${action ? ` with ${action}` : ''}.`,
        ),
      );
    },
  },
  {
    name: 'lingxi_reload_assets',
    description:
      "Re-read the user's assets folder after writing actions.json / expressions.json / "
      + 'skins.json / reactions.json, and report what loaded and what failed validation. '
      + 'IMPORTANT: actions.json and expressions.json are replaced WHOLESALE - check '
      + 'lingxi_capabilities for source:"custom" first and build on the user\'s existing file '
      + 'if there is one, or you will delete their work.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      await bridge.reloadAssets();
      await new Promise((resolve) => { setTimeout(resolve, 600); }); // the reload is asynchronous
      const status = await bridge.assets();
      return ok(
        status.lastErrors?.length
          ? `Reloaded with ${status.lastErrors.length} problem(s).`
          : 'Reloaded cleanly.',
        status,
      );
    },
  },
];

export const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));
