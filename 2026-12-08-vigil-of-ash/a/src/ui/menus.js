import { PALETTES as P } from '../data/codex.js';
import { drawWordmark } from '../art/type.js';
import { cartouche, inscription, printBlock } from './hud.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const entries = ['Resume', 'Saved vigil', 'Volume', 'Gentle flashes'];

export function createMenus(resources, options = {}) {
  const menus = { resources, selected: 0, volume: 1, gentle: false,
    open: false, axis: '', repeatAt: 0, clock: 0, last: null };
  syncMenuOptions(menus, options);
  return menus;
}

export function syncMenuOptions(m, o = {}) {
  m.volume = clamp([o.masterVolume, o.volume, o.master].find(Number.isFinite) ?? 1, 0, 1);
  m.gentle = !!o.reducedFlashes;
}

/*
 * The director owns the Start/Enter transition. Menus never toggle it a
 * second time. Z/south confirms, X/west returns. A held direction repeats
 * on the presentation clock even though the physics clock is parked.
 * Returned actions have no side effects until accepted by the loop.
 */
export function menuInput(m, cmd, state) {
  const actions = [];
  if (!state.paused) {
    m.open = false; m.axis = ''; m.last = null;
    return actions;
  }
  const now = state.nowMs ?? performance.now();
  if (!m.open) {
    m.open = true; m.selected = 0; m.axis = ''; m.repeatAt = now + 280;
    return actions;
  }
  if (cmd.pausePressed || m.last === cmd) return actions;
  m.last = cmd;
  if (cmd.strikePressed) return [{ type: 'resume' }];
  const vertical = Math.sign(cmd.aimY || 0);
  const horizontal = Math.sign(cmd.aimX || cmd.moveX || 0);
  const axis = vertical ? (vertical < 0 ? 'up' : 'down') :
    horizontal ? (horizontal < 0 ? 'left' : 'right') : '';
  const newPress = axis !== m.axis;
  const fire = axis && (newPress || now >= m.repeatAt);
  if (fire) m.repeatAt = now + (newPress ? 315 : 105);
  m.axis = axis;
  if (fire && vertical) {
    m.selected = (m.selected + entries.length + vertical) % entries.length;
    return actions;
  }
  const confirm = !!cmd.jumpPressed;
  if (confirm && m.selected === 0) return [{ type: 'resume' }];
  if (confirm && m.selected === 1) return [{ type: 'checkpoint' }];
  if (m.selected === 2 && (confirm || (fire && horizontal))) {
    const step = Math.round(m.volume * 10);
    const volume = confirm ? ((step + 1) % 11) / 10 : clamp(step + horizontal, 0, 10) / 10;
    m.volume = volume;
    return [{ type: 'options', patch: { volume } }];
  }
  if (m.selected === 3 && (confirm || (newPress && fire && horizontal))) {
    m.gentle = !m.gentle;
    return [{ type: 'options', patch: { reducedFlashes: m.gentle } }];
  }
  return actions;
}

function wordmark(ctx, m, cue, plan) {
  const b = plan.wordmark;
  if (!b || !(cue.logoAlpha > 0)) return;
  drawWordmark(ctx, m.resources.loom, b.pinX, b.pinY, {
    variant: b.variant, maxWidth: b.maxWidth, scale: b.scale, alpha: cue.logoAlpha
  });
}

function controls(ctx, cue, plan) {
  if (!plan.legend) return;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, cue.logoAlpha * 2);
  cartouche(ctx, plan.legend, .78);
  for (const col of plan.legend.columns) {
    printBlock(ctx, plan.layout, col, { color: P.ivory[4] });
  }
  ctx.restore();
}

function rule(ctx, b, y) {
  const half = Math.min(43, (b.w - 15) >> 1), x = Math.round(b.x + b.w / 2);
  ctx.fillStyle = P.brass[2];
  ctx.fillRect(x - half, y, half - 3, 1);
  ctx.fillRect(x + 4, y, half - 3, 1);
  ctx.fillStyle = P.gold[4];
  ctx.fillRect(x - 1, y, 3, 1); ctx.fillRect(x, y - 1, 1, 3);
}

function pausePanel(ctx, m, plan) {
  const b = plan.pause, l = plan.layout, mid = b.x + b.w / 2;
  ctx.fillStyle = 'rgba(12,16,30,.22)';
  ctx.fillRect(0, 0, plan.width, plan.height);
  cartouche(ctx, b, .96, true);
  const text = (t, x, y, options) => inscription(ctx, l, t, x, y,
    { maxWidth: b.w - 12, ...options });
  text('The Quiet Hour', mid, b.y + 7, { family: 'blackletter', align: 'center' });
  rule(ctx, b, b.y + 24);
  const left = b.x + 6, right = b.x + b.w - 6;
  entries.forEach((name, i) => {
    const y = b.y + 30 + i * 17, active = i === m.selected;
    if (active) {
      ctx.fillStyle = P.burgundy[1]; ctx.fillRect(left, y, b.w - 12, 13);
      ctx.fillStyle = P.brass[3]; ctx.fillRect(left, y + 1, 1, 11);
      ctx.fillStyle = P.gold[4];
      ctx.fillRect(left + 3, y + 5, 2, 3); ctx.fillRect(left + 5, y + 6, 1, 1);
    }
    const value = i === 2 ? `${Math.round(m.volume * 100)}%` :
      i === 3 ? m.gentle ? 'ON' : 'OFF' : '';
    const available = Math.max(1, b.w - 27 - (value ? l.measure(value).width + 4 : 0));
    text(name, left + 9, y + 4, {
      color: active ? P.ivory[5] : P.bone[4], maxWidth: available
    });
    if (value) text(value, right - 2, y + 4, { align: 'right', color: P.gold[4] });
  });
  rule(ctx, b, b.y + 101);
  text('Up / Down choose', mid, b.y + 107, { align: 'center', color: P.mist[4] });
  text('Z / A accept   Enter resume', mid, b.y + 117, { align: 'center', color: P.wax[4] });
}

export function drawMenus(ctx, menus, session, cue, plan) {
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    if (cue.title) {
      wordmark(ctx, menus, cue, plan);
      if (cue.controls) controls(ctx, cue, plan);
    }
    if (cue.paused) pausePanel(ctx, menus, plan);
  } finally { ctx.restore(); }
}