import type { FocusedInput, WorkArea } from '../../../packages/desktop-host-contract/index.d.ts';
export interface InputRect { x: number; y: number; width: number; height: number }
export interface BodyExtent { above: number; below: number; halfWidth: number }

/** AX uses global screen points; the native host reports physical pixels like the cursor. */
export function inputProtectedRegions(input: FocusedInput | null, area: WorkArea, body: BodyExtent): InputRect[] {
  if (!input || !Number.isFinite(area.scaleFactor) || area.scaleFactor <= 0) return [];
  const sf = area.scaleFactor;
  const convert = (r: InputRect) => ({ x: (r.x - area.x) / sf, y: (r.y - area.y) / sf, width: r.width / sf, height: r.height / sf });
  const field = convert(input.field);
  if (!Object.values(field).every(Number.isFinite) || field.width <= 0 || field.height <= 0) return [];
  const width = area.width / sf, height = area.height / sf;
  const x = Math.max(0, field.x), y = Math.max(0, field.y);
  const right = Math.min(width, field.x + field.width), bottom = Math.min(height, field.y + field.height);
  if (right <= x || bottom <= y) return []; // another monitor, never clamp it onto this one
  let protectedField = { x, y, width: right - x, height: bottom - y };
  const caret = input.caret ? convert(input.caret) : null;
  const caretValid = Boolean(
    caret
    && Object.values(caret).every(Number.isFinite)
    && caret.height > 0
    && caret.height < 120
    && caret.y >= y
    && caret.y < bottom
    && caret.x >= x
    && caret.x <= right,
  );
  if (caretValid && caret && field.height > 320 && field.width * field.height > width * height * 0.18) {
    // A full-window editor is different from a chat box: focus avoidance right around the
    // typing caret (vertical line band + generous local horizontal zone) so the companion
    // stays out of the user's typing sightline without getting banished off the whole screen.
    const bandTop = Math.max(y, caret.y - 12);
    const bandBottom = Math.min(bottom, caret.y + caret.height + 12);
    const bandLeft = Math.max(x, caret.x - 180);
    const bandRight = Math.min(right, caret.x + Math.max(2, caret.width) + 220);
    protectedField = {
      x: bandLeft,
      y: bandTop,
      width: Math.max(1, bandRight - bandLeft),
      height: Math.max(1, bandBottom - bandTop),
    };
  }
  const padding = 16;
  const regions: InputRect[] = [{
    x: protectedField.x - body.halfWidth - padding,
    y: protectedField.y - body.below - padding,
    width: protectedField.width + body.halfWidth * 2 + padding * 2,
    height: protectedField.height + body.above + body.below + padding * 2,
  }];
  // Even for compact fields, also add a direct caret buffer if caret sits near an edge
  // so typing cursor visibility is always prioritized.
  if (caretValid && caret && protectedField.width === right - x && protectedField.height === bottom - y) {
    const caretPadX = 64;
    const caretPadY = 20;
    const cx = Math.max(0, caret.x - caretPadX);
    const cy = Math.max(0, caret.y - caretPadY);
    const cr = Math.min(width, caret.x + Math.max(2, caret.width) + caretPadX);
    const cb = Math.min(height, caret.y + caret.height + caretPadY);
    if (cr > cx && cb > cy) {
      regions.push({
        x: cx - body.halfWidth,
        y: cy - body.below,
        width: (cr - cx) + body.halfWidth * 2,
        height: (cb - cy) + body.above + body.below,
      });
    }
  }
  return regions;
}
