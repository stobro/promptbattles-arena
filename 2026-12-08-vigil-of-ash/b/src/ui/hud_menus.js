/**
 * 16-bit Gothic Horror HUD, Title Controls Overlay, Boss Nameplate,
 * Pause/Stage-Clear Menus, and the 60-Second Director Mode Autopilot Orchestrator.
 *
 * Responsibilities:
 *   1. Top Gothic Status Bar (Player & Boss segmented health pip bars, ornate
 *      heraldic Sub-Weapon frame, Ruby Heart counter, Score, and Stage/Zone indicator).
 *   2. Title Screen Controls Legend (0-6s Intro & Pause overlay) showing all keyboard
 *      and gamepad bindings without obscuring the Hunter's moonlit march.
 *   3. Director Mode Gothic Captions naming each choreographed moment of the 60-second
 *      trailer showcase in ornate 16-bit typography.
 *   4. Arch-Prelate Malakor Boss Entrance Banner & Stage Clear Victory Tally Screen.
 *   5. Expert Director Autopilot (`DirectorController`) driving the real Hunter entity
 *      through all 5 showcase acts (0-60s) via virtual input injection, yielding
 *      instantly on any human input and resuming after 3 seconds of idle time.
 */

import {
  SCREEN_HEIGHT,
  HUNTER_CONFIG,
  SUBWEAPONS,
  SUBWEAPON_ORDER,
  DIRECTOR_TIMELINE
} from '../data/constants.js';
import { PALETTES, hexToRgba, lerpColor } from '../data/palettes.js';
import {
  drawText,
  drawGothicBanner,
  measureTextWidth
} from '../data/bitmap_font.js';
import { ACTIONS } from '../systems/input.js';
import { BOSS_STATES } from '../entities/boss_malakor.js';
import { clamp, lerp, smoothstep } from '../utils/math.js';

/**
 * Canonical 60-second Director Mode act & caption schedule.
 * Synchronized to the second with the required showcase timeline:
 *   0-6s   : Logo over moonlit castle, lightning, organ chord, village march in rain
 *   6-18s  : Village & Haunted Forest (8-directional whip, candles, thrown axe vs gargoyle)
 *   18-30s : Castle Nave (stained glass, grapple swing over spikes, chandelier, crumbling bridge, moving stairs + Possessed Armour)
 *   30-42s : Rotating Chamber (affine room rotation, free chain whirl vs Spectral Knights, false wall secret room, Flooded Crypt + Giant Spider)
 *   42-60s : Boss Malakor (stained-glass shatter intro, Phase 1, Phase 2 winged seraph, Holy Relic flash, slow-mo final strike, pixel fire death, moonlight & Stage Clear)
 */
export const SHOWCASE_ACTS = [
  {
    id: 'ACT_1_INTRO',
    startTime: 0.0,
    endTime: 6.0,
    zoneId: 'VILLAGE_OUTSKIRTS',
    musicTrack: 'OVERTURE_ECLIPSE',
    startX: 52,
    startY: 142,
    captionTitle: 'I. OVERTURE OF THE SANGUINE ECLIPSE',
    captionSub: 'Moonlit Outskirts — Valerius Approaches Castle Morvath'
  },
  {
    id: 'ACT_2A_VILLAGE_COMBAT',
    startTime: 6.0,
    endTime: 12.2,
    zoneId: 'VILLAGE_OUTSKIRTS',
    musicTrack: 'ACCURSED_HAMLET',
    startX: 256,
    startY: 142,
    captionTitle: 'II. THE ACCURSED HAMLET',
    captionSub: 'Eight-Directional Morningstar Strikes & Skeleton Warriors'
  },
  {
    id: 'ACT_2B_HAUNTED_FOREST',
    startTime: 12.2,
    endTime: 18.0,
    zoneId: 'VILLAGE_OUTSKIRTS',
    musicTrack: 'ACCURSED_HAMLET',
    startX: 596,
    startY: 142,
    captionTitle: 'III. HAUNTED GALLOWS FOREST',
    captionSub: 'Candle Relics, Executioner Battle-Axe & Swooping Gargoyles'
  },
  {
    id: 'ACT_3A_NAVE_CHASM',
    startTime: 18.0,
    endTime: 24.2,
    zoneId: 'CASTLE_NAVE',
    musicTrack: 'WALTZ_IRON_NAVE',
    startX: 1144,
    startY: 142,
    captionTitle: 'IV. GREAT CATHEDRAL NAVE',
    captionSub: 'Grapple Ring Chasm Swing & Rideable Swinging Chandelier'
  },
  {
    id: 'ACT_3B_BRIDGE_STAIRS',
    startTime: 24.2,
    endTime: 30.0,
    zoneId: 'CASTLE_NAVE',
    musicTrack: 'WALTZ_IRON_NAVE',
    startX: 1624,
    startY: 126,
    captionTitle: 'V. VIADUCT OF ASH & CLOCKWORK STAIRS',
    captionSub: 'Crumbling Stone Bridge & Towering Possessed Dread-Armour'
  },
  {
    id: 'ACT_4A_ROTATING_CHAMBER',
    startTime: 30.0,
    endTime: 36.8,
    zoneId: 'ROTATING_CHAMBER_CRYPT',
    musicTrack: 'WALTZ_IRON_NAVE',
    startX: 2248,
    startY: 142,
    captionTitle: 'VI. THE CLOCKWORK ORRERY',
    captionSub: 'Affine Rotating Chamber, Free Chain Whirl & Secret Wall'
  },
  {
    id: 'ACT_4B_FLOODED_CRYPT',
    startTime: 36.8,
    endTime: 42.0,
    zoneId: 'ROTATING_CHAMBER_CRYPT',
    musicTrack: 'CRYPT_REQUIEM',
    startX: 2704,
    startY: 142,
    captionTitle: 'VII. SUBTERRANEAN FLOODED OSSUARY',
    captionSub: 'Flowing Crypt Aqueducts & Giant Ceiling Spider Ambush'
  },
  {
    id: 'ACT_5A_BOSS_PHASE1',
    startTime: 42.0,
    endTime: 50.0,
    zoneId: 'SERAPH_SANCTUM',
    musicTrack: 'SANGUINE_SERAPH',
    startX: 3364,
    startY: 142,
    captionTitle: 'VIII. SANCTUM OF THE SERAPH',
    captionSub: 'Arch-Prelate Malakor — Shattered Rose Window & Blood Pillars'
  },
  {
    id: 'ACT_5B_BOSS_CLIMAX',
    startTime: 50.0,
    endTime: 56.2,
    zoneId: 'SERAPH_SANCTUM',
    musicTrack: 'SANGUINE_SERAPH',
    startX: 3440,
    startY: 142,
    captionTitle: 'IX. THE SANGUINE SERAPH UNBOUND',
    captionSub: 'Holy Relic Flash, Final Morningstar Strike & Pixel Fire'
  },
  {
    id: 'ACT_5C_STAGE_CLEAR',
    startTime: 56.2,
    endTime: 60.0,
    zoneId: 'SERAPH_SANCTUM',
    musicTrack: 'VICTORY_FANFARE',
    startX: 3500,
    startY: 142,
    captionTitle: 'X. MOONLIT DELIVERANCE',
    captionSub: 'Sanctum Purged — Castle Morvath Stage Clear'
  }
];

// ============================================================================
// 1. 16-BIT GOTHIC HUD, CAPTIONS & MENUS RENDERER
// ============================================================================

export class HudAndMenus {
  constructor() {
    this.time = 0;

    // Animated trailing health values for classic 16-bit damage-drain feedback
    this.displayedHunterHp = HUNTER_CONFIG.maxHp || 16;
    this.displayedEnemyHp = 16;

    // Stage timer (counts down from 400s in classic 16-bit style)
    this.stageTimer = 400;

    // Active Director Mode caption state
    this.captionTitle = '';
    this.captionSubtitle = '';
    this.captionAlpha = 0;

    // Stage Clear tally animation state
    this.stageClearActive = false;
    this.stageClearTimer = 0;
    this.tallyTimeBonus = 0;
    this.tallyHeartBonus = 0;

    // Pause state
    this.paused = false;
  }

  reset() {
    this.displayedHunterHp = HUNTER_CONFIG.maxHp || 16;
    this.displayedEnemyHp = 16;
    this.stageTimer = 400;
    this.stageClearActive = false;
    this.stageClearTimer = 0;
    this.tallyTimeBonus = 0;
    this.tallyHeartBonus = 0;
    this.paused = false;
  }

  /**
   * Sets the current Director Mode gothic act caption.
   */
  setDirectorCaption(title = '', subtitle = '', alpha = 1.0) {
    this.captionTitle = title;
    this.captionSubtitle = subtitle;
    this.captionAlpha = clamp(alpha, 0, 1);
  }

  /**
   * Updates animated health bar trails, stage timer, and Stage Clear tally counters.
   */
  update(dt = 1 / 60, state = {}) {
    const clampedDt = clamp(dt, 0.001, 0.05);
    this.time += clampedDt;

    const { hunter, boss, enemies } = state;

    if (hunter) {
      this.displayedHunterHp = lerp(this.displayedHunterHp, hunter.hp, clampedDt * 10);
      if (Math.abs(this.displayedHunterHp - hunter.hp) < 0.05) {
        this.displayedHunterHp = hunter.hp;
      }
    }

    // Resolve Enemy/Boss 16-pip health display target
    let targetEnemyPips = 16;
    if (boss && (boss.encounterStarted || boss.active || boss.dying || boss.dead)) {
      targetEnemyPips = clamp((boss.hp / Math.max(1, boss.maxHp)) * 16, 0, 16);
    } else if (enemies && hunter) {
      const near = enemies.findNearestEnemy(hunter.centerX, hunter.centerY, 160);
      if (near) {
        targetEnemyPips = clamp((near.hp / Math.max(1, near.maxHp)) * 16, 0, 16);
      }
    }
    this.displayedEnemyHp = lerp(this.displayedEnemyHp, targetEnemyPips, clampedDt * 10);

    // Tick stage countdown timer
    if (!this.paused && !this.stageClearActive) {
      this.stageTimer = Math.max(0, this.stageTimer - clampedDt);
    }

    // Update Stage Clear tally animation
    if (this.stageClearActive) {
      this.stageClearTimer += clampedDt;
      const targetTimeBonus = Math.floor(this.stageTimer) * 10;
      const targetHeartBonus = (hunter ? hunter.hearts : 25) * 100;
      this.tallyTimeBonus = Math.min(
        targetTimeBonus,
        Math.floor(this.tallyTimeBonus + 2400 * clampedDt)
      );
      this.tallyHeartBonus = Math.min(
        targetHeartBonus,
        Math.floor(this.tallyHeartBonus + 1800 * clampedDt)
      );
    }
  }

  // ==========================================================================
  // MASTER UI RENDER ENTRY POINT
  // ==========================================================================

  /**
   * Renders all active HUD elements, controls legend, Director Mode captions,
   * boss intro banner, stage clear tally, and pause menu onto the 224p framebuffer.
   */
  render(ctx, state = {}) {
    if (!ctx) return;

    const {
      camera,
      hunter,
      boss,
      level,
      atlas,
      audio,
      directorMode = false,
      directorTime = 0,
      showTitleLogo = false,
      titleLogoAlpha = 0
    } = state;

    const viewW = camera ? camera.viewWidth : ctx.canvas.width;
    const viewH = camera ? camera.viewHeight : SCREEN_HEIGHT;

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // 1. Top 16-Bit Gothic Status Bar (Condensed during 0-5.2s Title Logo so crest shines)
    const hudAlpha = showTitleLogo ? clamp(1.0 - titleLogoAlpha * 0.85, 0.15, 1.0) : 1.0;
    if (hudAlpha > 0.05) {
      this._renderTopGothicHud(ctx, viewW, hunter, boss, level, atlas, hudAlpha);
    }

    // 2. Title Screen Controls Legend (Shown during 0-6s Intro)
    if (showTitleLogo && titleLogoAlpha > 0.02) {
      this._renderTitleControlsLegend(ctx, viewW, viewH, titleLogoAlpha);
    }

    // 3. Boss Arch-Prelate Malakor Entrance Nameplate Banner
    if (boss && boss.bannerAlpha > 0.02) {
      drawGothicBanner(
        ctx,
        boss.name || 'ARCH-PRELATE MALAKOR',
        boss.subtitle || 'The Sanguine Seraph of Morvath',
        Math.round(viewW * 0.5),
        48,
        boss.bannerAlpha,
        1
      );
    }

    // 4. Director Mode Gothic Act Caption & Autopilot Indicator
    if (directorMode) {
      this._renderDirectorCaptionAndBadge(
        ctx,
        viewW,
        viewH,
        directorTime,
        showTitleLogo
      );
    }

    // 5. Stage Clear Victory Tally Overlay
    if (this.stageClearActive) {
      this._renderStageClearOverlay(ctx, viewW, viewH, hunter);
    }

    // 6. Player Fallen Overlay (if defeated in manual play)
    if (hunter && hunter.dead && !directorMode) {
      const deathAlpha = clamp(1.0 - hunter.deathTimer / 1.8, 0, 1);
      drawGothicBanner(
        ctx,
        'THOU ART FALLEN',
        'The Sanguine Eclipse Claims Another Soul',
        Math.round(viewW * 0.5),
        Math.round(viewH * 0.42),
        deathAlpha,
        1
      );
    }

    // 7. Pause Menu Overlay
    if (this.paused) {
      this._renderPauseOverlay(ctx, viewW, viewH, hunter, level, audio);
    }

    ctx.restore();
  }

  // ==========================================================================
  // 1. TOP 16-BIT GOTHIC STATUS BAR
  // ==========================================================================

  _renderTopGothicHud(ctx, viewW, hunter, boss, level, atlas, alpha = 1.0) {
    const uiPal = PALETTES.UI;

    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);

    // Subtle dark gothic top valance bar (height 24px)
    ctx.fillStyle = hexToRgba(PALETTES.VOID_BLACK, 0.62);
    ctx.fillRect(0, 0, viewW, 25);
    ctx.fillStyle = hexToRgba(uiPal.goldDark, 0.55);
    ctx.fillRect(0, 24, viewW, 1);

    // ------------------------------------------------------------------------
    // A. LEFT CLUSTER: PLAYER & ENEMY 16-PIP HEALTH BARS
    // ------------------------------------------------------------------------
    const leftX = 6;
    drawText(ctx, 'HUNTER', leftX, 4, {
      font: 'SMALL',
      color: uiPal.textSilver,
      shadowColor: PALETTES.VOID_BLACK
    });

    const maxHp = hunter ? hunter.maxHp : 16;
    const curHp = hunter ? hunter.hp : 16;
    this._renderSegmentedPipBar(
      ctx,
      leftX + 42,
      4,
      16,
      (curHp / maxHp) * 16,
      (this.displayedHunterHp / maxHp) * 16,
      uiPal.hpPlayerBright,
      uiPal.hpPlayerMid,
      uiPal.hpPlayerEmpty
    );

    const enemyLabel =
      boss && (boss.encounterStarted || boss.active) ? 'SERAPH' : 'ENEMY ';
    drawText(ctx, enemyLabel, leftX, 14, {
      font: 'SMALL',
      color:
        boss && (boss.encounterStarted || boss.active)
          ? uiPal.goldShine
          : uiPal.textMuted,
      shadowColor: PALETTES.VOID_BLACK
    });

    const rawEnemyPips =
      boss && (boss.encounterStarted || boss.active || boss.dying || boss.dead)
        ? (boss.hp / Math.max(1, boss.maxHp)) * 16
        : this.displayedEnemyHp;

    this._renderSegmentedPipBar(
      ctx,
      leftX + 42,
      14,
      16,
      rawEnemyPips,
      this.displayedEnemyHp,
      uiPal.hpBossBright,
      uiPal.hpBossMid,
      uiPal.hpPlayerEmpty
    );

    // ------------------------------------------------------------------------
    // B. CENTER CLUSTER: ORNATE HERALDIC SUB-WEAPON FRAME
    // ------------------------------------------------------------------------
    const frameW = 28;
    const frameH = 20;
    const frameX = Math.round(viewW * 0.5 - frameW * 0.5);
    const frameY = 2;

    // Chiseled gold-and-obsidian heraldic box
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(frameX - 1, frameY - 1, frameW + 2, frameH + 2);
    ctx.fillStyle = uiPal.panelBg;
    ctx.fillRect(frameX, frameY, frameW, frameH);
    ctx.strokeStyle = uiPal.goldMid;
    ctx.lineWidth = 1;
    ctx.strokeRect(frameX + 0.5, frameY + 0.5, frameW - 1, frameH - 1);

    // Corner gold studs
    ctx.fillStyle = uiPal.goldShine;
    ctx.fillRect(frameX, frameY, 2, 2);
    ctx.fillRect(frameX + frameW - 2, frameY, 2, 2);
    ctx.fillRect(frameX, frameY + frameH - 2, 2, 2);
    ctx.fillRect(frameX + frameW - 2, frameY + frameH - 2, 2, 2);

    // Active Sub-Weapon Icon
    const subKey = hunter ? hunter.currentSubweapon || 'AXE' : 'AXE';
    const subIcon =
      atlas && typeof atlas.getSubweaponIcon === 'function'
        ? atlas.getSubweaponIcon(subKey)
        : null;

    if (subIcon && subIcon.canvas) {
      ctx.drawImage(
        subIcon.canvas,
        Math.round(frameX + (frameW - subIcon.width) * 0.5),
        Math.round(frameY + (frameH - subIcon.height) * 0.5)
      );
    } else {
      drawText(ctx, subKey.slice(0, 3), frameX + 4, frameY + 6, {
        font: 'SMALL',
        color: PALETTES.WEAPONS.enchantBright
      });
    }

    // Sub-weapon name & heart cost next to frame if viewport is wide enough
    if (viewW >= 320) {
      const subDef = (SUBWEAPONS && SUBWEAPONS[subKey]) || { name: subKey, cost: 1 };
      const shortName = subKey === 'HOLY_RELIC' ? 'RELIC' : subKey === 'HOLY_WATER' ? 'BRIM.' : subKey;
      drawText(ctx, shortName, frameX + frameW + 5, 4, {
        font: 'SMALL',
        color: uiPal.goldLight
      });
      drawText(ctx, `-${subDef.cost || 1}H`, frameX + frameW + 5, 14, {
        font: 'SMALL',
        color: uiPal.textSilver
      });
    }

    // ------------------------------------------------------------------------
    // C. RIGHT CLUSTER: RUBY HEARTS, SCORE & STAGE TIMER
    // ------------------------------------------------------------------------
    const rightX = viewW - 6;

    // Ruby Heart Icon + Counter
    const hearts = hunter ? hunter.hearts : 25;
    const heartStr = String(hearts).padStart(2, '0');
    const timeStr = String(Math.ceil(this.stageTimer)).padStart(3, '0');

    // Draw small pixel heart icon
    const hIconX = rightX - 96;
    const hIconY = 4;
    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(hIconX - 1, hIconY, 9, 8);
    ctx.fillStyle = PALETTES.PROPS.heartBright;
    ctx.fillRect(hIconX, hIconY + 1, 3, 3);
    ctx.fillRect(hIconX + 4, hIconY + 1, 3, 3);
    ctx.fillRect(hIconX + 1, hIconY + 4, 5, 2);
    ctx.fillRect(hIconX + 2, hIconY + 6, 3, 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(hIconX + 1, hIconY + 1, 1, 1);

    drawText(ctx, `:${heartStr}`, hIconX + 8, 4, {
      font: 'SMALL',
      color: uiPal.goldShine
    });

    drawText(ctx, `TIME ${timeStr}`, rightX, 4, {
      font: 'SMALL',
      align: 'right',
      color: uiPal.textBright
    });

    const score = hunter ? hunter.score : 0;
    const scoreStr = String(score).padStart(6, '0');
    const zoneName =
      level && level.currentZone && level.currentZone.shortTitle
        ? level.currentZone.shortTitle
        : 'MORVATH';

    drawText(ctx, `${zoneName} ${scoreStr}`, rightX, 14, {
      font: 'SMALL',
      align: 'right',
      color: uiPal.textSilver
    });

    ctx.restore();
  }

  _renderSegmentedPipBar(
    ctx,
    x,
    y,
    totalPips,
    currentPips,
    trailPips,
    brightColor,
    midColor,
    emptyColor
  ) {
    const pipW = 3;
    const pipH = 7;
    const gap = 1;
    const totalW = totalPips * (pipW + gap) + 1;

    ctx.fillStyle = PALETTES.VOID_BLACK;
    ctx.fillRect(x - 1, y - 1, totalW + 2, pipH + 2);

    for (let i = 0; i < totalPips; i++) {
      const px = x + i * (pipW + gap);
      const isFilled = i < Math.ceil(currentPips - 0.05);
      const isTrailing = !isFilled && i < Math.ceil(trailPips - 0.05);

      if (isFilled) {
        ctx.fillStyle = midColor;
        ctx.fillRect(px, y, pipW, pipH);
        ctx.fillStyle = brightColor;
        ctx.fillRect(px, y, pipW, 3);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px, y, 1, 1);
      } else if (isTrailing) {
        ctx.fillStyle = PALETTES.UI.goldShine;
        ctx.fillRect(px, y, pipW, pipH);
      } else {
        ctx.fillStyle = emptyColor;
        ctx.fillRect(px, y, pipW, pipH);
      }
    }
  }

  // ==========================================================================
  // 2. TITLE SCREEN CONTROLS LEGEND (0-6s Intro)
  // ==========================================================================

  /**
   * Renders the compact, crisp 16-bit Controls Legend panel during the 0-6s Title
   * sequence. Positioned at `y = 84..128` so the Title Crest above (`y = 6..80`)
   * and Valerius marching through the village below (`y = 132..210`) remain 100% clear!
   */
  _renderTitleControlsLegend(ctx, viewW, viewH, alpha = 1.0) {
    const uiPal = PALETTES.UI;
    const panelW = Math.min(viewW - 12, 344);
    const panelH = 44;
    const px = Math.round((viewW - panelW) * 0.5);
    const py = 83;

    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);

    // Translucent dark obsidian panel with gold filigree border
    ctx.fillStyle = hexToRgba(PALETTES.VOID_BLACK, 0.74);
    ctx.fillRect(px, py, panelW, panelH);
    ctx.strokeStyle = hexToRgba(uiPal.goldMid, 0.85);
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, panelW - 1, panelH - 1);

    // Corner gold diamonds
    ctx.fillStyle = uiPal.goldShine;
    ctx.fillRect(px + 1, py + 1, 2, 2);
    ctx.fillRect(px + panelW - 3, py + 1, 2, 2);
    ctx.fillRect(px + 1, py + panelH - 3, 2, 2);
    ctx.fillRect(px + panelW - 3, py + panelH - 3, 2, 2);

    const cx = Math.round(viewW * 0.5);

    drawText(ctx, 'ARROWS/WASD: MOVE & 8-WAY AIM   DOWN: CROUCH   Z/J: JUMP', cx, py + 4, {
      font: 'SMALL',
      align: 'center',
      color: uiPal.textBright,
      shadowColor: PALETTES.VOID_BLACK
    });

    drawText(ctx, 'X/K: 8-DIR CHAIN STRIKE (HOLD: FREE WHIRL)  UP+X: GRAPPLE', cx, py + 14, {
      font: 'SMALL',
      align: 'center',
      color: uiPal.goldShine,
      shadowColor: PALETTES.VOID_BLACK
    });

    drawText(ctx, 'C/L: THROW SUB-WEAPON   V: SWITCH WEAPON   ENTER: PAUSE', cx, py + 24, {
      font: 'SMALL',
      align: 'center',
      color: PALETTES.WEAPONS.enchantBright,
      shadowColor: PALETTES.VOID_BLACK
    });

    drawText(ctx, 'GAMEPAD SUPPORTED — PRESS ANY KEY OR BUTTON TO TAKE CONTROL', cx, py + 34, {
      font: 'SMALL',
      align: 'center',
      color: uiPal.textSilver,
      shadowColor: PALETTES.VOID_BLACK
    });

    ctx.restore();
  }

  // ==========================================================================
  // 3. DIRECTOR MODE GOTHIC ACT CAPTIONS
  // ==========================================================================

  /**
   * Renders the gothic caption naming each moment of the 60-second showcase.
   * Placed cleanly at the bottom valance (`y = 197..222`) so it never covers
   * Valerius, his 8-directional whip, or enemy combat.
   */
  _renderDirectorCaptionAndBadge(ctx, viewW, viewH, directorTime, showTitleLogo) {
    if (!this.captionTitle || this.captionAlpha <= 0.02) return;

    const uiPal = PALETTES.UI;
    const cx = Math.round(viewW * 0.5);
    const barH = 24;
    const barY = viewH - barH;

    ctx.save();
    ctx.globalAlpha = clamp(this.captionAlpha, 0, 1);

    // Sleek lower-third gothic caption bar
    ctx.fillStyle = hexToRgba(PALETTES.VOID_BLACK, 0.78);
    ctx.fillRect(0, barY, viewW, barH);

    // Ornate crimson & gold top divider rule with central gothic diamond
    ctx.fillStyle = uiPal.borderCrimson;
    ctx.fillRect(12, barY, viewW - 24, 1);
    ctx.fillStyle = uiPal.goldMid;
    ctx.fillRect(36, barY + 1, viewW - 72, 1);
    ctx.fillStyle = uiPal.goldShine;
    ctx.fillRect(cx - 2, barY - 1, 4, 3);

    // Moment Title (Gold metallic gradient)
    drawText(ctx, this.captionTitle, cx, barY + 4, {
      font: 'SMALL',
      align: 'center',
      topColor: uiPal.goldShine,
      bottomColor: uiPal.goldMid,
      shadowColor: PALETTES.VOID_BLACK
    });

    // Moment Subtitle / Description
    if (this.captionSubtitle) {
      drawText(ctx, this.captionSubtitle, cx, barY + 14, {
        font: 'SMALL',
        align: 'center',
        color: uiPal.textSilver,
        shadowColor: PALETTES.VOID_BLACK
      });
    }

    ctx.restore();
  }

  // ==========================================================================
  // 4. STAGE CLEAR VICTORY TALLY OVERLAY
  // ==========================================================================

  _renderStageClearOverlay(ctx, viewW, viewH, hunter) {
    const uiPal = PALETTES.UI;
    const alpha = clamp(this.stageClearTimer / 0.6, 0, 1);
    const cx = Math.round(viewW * 0.5);

    ctx.save();
    ctx.globalAlpha = alpha;

    // Ornate Gothic Victory Banner in the upper sanctum sky
    drawGothicBanner(
      ctx,
      'STAGE CLEAR',
      'The Sanguine Seraph of Morvath is Vanquished',
      cx,
      36,
      alpha,
      1
    );

    // Score & Bonus Tally Box
    const boxW = Math.min(viewW - 24, 236);
    const boxH = 58;
    const bx = Math.round(cx - boxW * 0.5);
    const by = 84;

    ctx.fillStyle = hexToRgba(PALETTES.VOID_BLACK, 0.82);
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = uiPal.goldLight;
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

    const leftCol = bx + 14;
    const rightCol = bx + boxW - 14;

    drawText(ctx, 'TIME BONUS', leftCol, by + 8, {
      font: 'SMALL',
      color: uiPal.textSilver
    });
    drawText(ctx, String(this.tallyTimeBonus).padStart(5, '0'), rightCol, by + 8, {
      font: 'SMALL',
      align: 'right',
      color: uiPal.goldShine
    });

    drawText(ctx, 'HEARTS BONUS', leftCol, by + 20, {
      font: 'SMALL',
      color: uiPal.textSilver
    });
    drawText(ctx, String(this.tallyHeartBonus).padStart(5, '0'), rightCol, by + 20, {
      font: 'SMALL',
      align: 'right',
      color: PALETTES.PROPS.heartBright
    });

    ctx.fillStyle = uiPal.goldDark;
    ctx.fillRect(leftCol, by + 32, boxW - 28, 1);

    const totalScore =
      (hunter ? hunter.score : 15000) + this.tallyTimeBonus + this.tallyHeartBonus;
    drawText(ctx, 'TOTAL SCORE', leftCol, by + 38, {
      font: 'SMALL',
      color: uiPal.goldLight
    });
    drawText(ctx, String(totalScore).padStart(7, '0'), rightCol, by + 38, {
      font: 'SMALL',
      align: 'right',
      topColor: '#ffffff',
      bottomColor: uiPal.goldShine
    });

    ctx.restore();
  }

  // ==========================================================================
  // 5. PAUSE MENU OVERLAY
  // ==========================================================================

  _renderPauseOverlay(ctx, viewW, viewH, hunter, level, audio) {
    const uiPal = PALETTES.UI;
    const cx = Math.round(viewW * 0.5);
    const cy = Math.round(viewH * 0.5);

    ctx.save();
    ctx.fillStyle = hexToRgba(PALETTES.VOID_BLACK, 0.78);
    ctx.fillRect(0, 0, viewW, viewH);

    drawGothicBanner(
      ctx,
      'GRIMOIRE PAUSED',
      level && level.currentZone ? level.currentZone.title : 'Castle Morvath',
      cx,
      28,
      1.0,
      1
    );

    this._renderTitleControlsLegend(ctx, viewW, viewH, 1.0);

    const muteStatus = audio && audio.muted ? 'SOUND: MUTED (PRESS M)' : 'SOUND: ACTIVE (PRESS M)';
    drawText(ctx, muteStatus, cx, 142, {
      font: 'SMALL',
      align: 'center',
      color: uiPal.goldLight
    });

    drawText(ctx, 'PRESS ENTER OR START TO RESUME THE HUNT', cx, 162, {
      font: 'SMALL',
      align: 'center',
      color: '#ffffff'
    });

    ctx.restore();
  }
}

// ============================================================================
// 2. 60-SECOND DIRECTOR MODE AUTOPILOT CONTROLLER
// ============================================================================

export class DirectorController {
  constructor() {
    this.active = true;
    this.timelineTime = 0;
    this.duration = 60.0;
    this.currentActId = null;

    // One-shot choreographed event flags per 60s cycle
    this.cues = new Set();
  }

  /**
   * Resets and begins the 60-second Director showcase from `startTime`.
   */
  startShowcase(startTime = 0, context = {}) {
    this.active = true;
    this.timelineTime = clamp(startTime, 0, this.duration - 0.01);
    this.currentActId = null;
    this.cues.clear();

    if (context.hunter) {
      context.hunter.directorImmortal = true;
    }
  }

  /**
   * Releases autopilot control immediately when a human player touches any control.
   */
  stopShowcase(context = {}) {
    if (!this.active) return;
    this.active = false;
    if (context.input) {
      context.input.clearVirtualInput();
    }
    if (context.hunter) {
      context.hunter.directorImmortal = false;
    }
    if (context.hud) {
      context.hud.setDirectorCaption('', '', 0);
      context.hud.stageClearActive = false;
    }
  }

  _hasCueFired(cueKey) {
    return this.cues.has(cueKey);
  }

  _markCue(cueKey) {
    this.cues.add(cueKey);
  }

  /**
   * Updates the 60-second Director Mode timeline, triggers seamless act cuts,
   * and injects expert virtual inputs into `input` to drive `hunter` through the real game.
   */
  update(dt = 1 / 60, context = {}) {
    const {
      input,
      hunter,
      level,
      enemies,
      boss,
      projectiles,
      pickups,
      particles,
      atmosphere,
      camera,
      audio,
      hud,
      combat
    } = context;

    if (!input || !hunter || !level) return;

    // 1. Check Automatic Handoff between Human Player and Director Autopilot
    if (!input.isDirectorModeActive()) {
      if (this.active) {
        this.stopShowcase(context);
      }
      return;
    } else if (!this.active) {
      // 3 seconds of idle time elapsed -> resume Director Showcase!
      this.startShowcase(0, context);
    }

    hunter.directorImmortal = true;
    hunter.hp = Math.max(10, hunter.hp);
    hunter.hearts = Math.max(25, hunter.hearts);

    // Advance 60-second showcase clock (wrapping cleanly at 60.0s)
    const prevTime = this.timelineTime;
    this.timelineTime += dt;
    if (this.timelineTime >= this.duration) {
      this.timelineTime -= this.duration;
      this.currentActId = null;
      this.cues.clear();
      level.reset();
      enemies.reset(level);
      boss.reset(level);
      projectiles.reset();
      pickups.reset();
      particles.clear();
      combat.reset();
      hud.reset();
    }

    const t = this.timelineTime;

    // 2. Resolve Active Showcase Act & Caption
    let activeAct = SHOWCASE_ACTS[0];
    for (let i = 0; i < SHOWCASE_ACTS.length; i++) {
      const act = SHOWCASE_ACTS[i];
      if (t >= act.startTime && t < act.endTime) {
        activeAct = act;
        break;
      }
    }

    // Handle seamless Act Transition setup
    if (this.currentActId !== activeAct.id) {
      this._enterAct(activeAct, context);
      this.currentActId = activeAct.id;
    }

    // Update Gothic Caption alpha (smooth fade in at act start, fade out at act end)
    if (hud) {
      const actElapsed = t - activeAct.startTime;
      const actRemain = activeAct.endTime - t;
      const alpha = Math.min(
        clamp(actElapsed / 0.35, 0, 1),
        clamp(actRemain / 0.35, 0, 1)
      );
      hud.setDirectorCaption(activeAct.captionTitle, activeAct.captionSub, alpha);
    }

    // 3. Compute Expert Virtual Controller Inputs for Current Moment `t`
    const vInput = {
      left: false,
      right: false,
      up: false,
      down: false,
      jump: false,
      attack: false,
      subweapon: false,
      switchSub: false
    };

    this._choreographTimelineInputs(t, prevTime, vInput, context);

    // Inject virtual controller state into `InputManager`
    input.injectVirtualInput(vInput);
  }

  /**
   * Ensures the Hunter, Camera, Enemies, and Music are positioned at the exact
   * focal landmark when transitioning between major showcase acts.
   */
  _enterAct(act, context) {
    const {
      hunter,
      level,
      enemies,
      boss,
      projectiles,
      pickups,
      particles,
      atmosphere,
      camera,
      audio,
      hud
    } = context;

    // Switch music track if changed
    if (audio && act.musicTrack) {
      audio.playMusic(act.musicTrack);
    }

    // Only snap position if the Hunter is far from the act's starting stage region
    const distFromStart = Math.abs(hunter.centerX - act.startX);
    const shouldReposition =
      act.id === 'ACT_1_INTRO' ||
      act.id === 'ACT_3A_NAVE_CHASM' ||
      act.id === 'ACT_3B_BRIDGE_STAIRS' ||
      act.id === 'ACT_4A_ROTATING_CHAMBER' ||
      act.id === 'ACT_4B_FLOODED_CRYPT' ||
      act.id === 'ACT_5A_BOSS_PHASE1' ||
      distFromStart > 190;

    if (shouldReposition) {
      if (act.id === 'ACT_1_INTRO') {
        level.reset();
        enemies.reset(level);
        boss.reset(level);
        projectiles.reset();
        pickups.reset();
        hud.reset();
        if (audio) audio.triggerOrganChordIntro();
        if (atmosphere) {
          atmosphere.triggerLightning(180, 1.0, audio, camera, false);
        }
      } else {
        enemies.resetZoneEnemies(act.zoneId);
      }

      const groundY = level.getGroundY(act.startX, 60, 196);
      const spawnY = Math.min(act.startY, groundY - hunter.standingHeight);
      hunter.setPosition(act.startX, spawnY, 1);

      const zone = level.getZoneAt(act.startX);
      if (zone && camera) {
        level.currentZone = zone;
        camera.setZoneBounds(
          zone.bounds.minX,
          zone.bounds.minY,
          zone.bounds.maxX,
          zone.bounds.maxY,
          false
        );
        camera.snapToTarget(hunter, level);
      }
    }

    // Act-specific setup
    if (act.id === 'ACT_5A_BOSS_PHASE1') {
      boss.reset(level);
      boss.startEncounter(level, audio, camera, particles);
    } else if (act.id === 'ACT_5B_BOSS_CLIMAX') {
      if (!boss.encounterStarted) {
        boss.startEncounter(level, audio, camera, particles);
      }
      if (boss.phase === 1) {
        boss.hp = boss.phase2Threshold;
        boss.startPhase2Transformation(particles, audio, camera, atmosphere);
      }
    } else if (act.id === 'ACT_5C_STAGE_CLEAR') {
      hunter.victory = true;
      if (hud) {
        hud.stageClearActive = true;
      }
    }
  }

  // ==========================================================================
  // CHOREOGRAPHED 60-SECOND REAL-GAMEPLAY AUTOPILOT LOGIC
  // ==========================================================================

  _choreographTimelineInputs(t, prevTime, v, context) {
    const {
      hunter,
      level,
      enemies,
      boss,
      projectiles,
      particles,
      atmosphere,
      camera,
      audio,
      hud,
      combat
    } = context;

    const hx = hunter.centerX;
    const hy = hunter.centerY;

    // ------------------------------------------------------------------------
    // 0.0s – 6.0s: TITLE LOGO, MOONLIT CASTLE, ORGAN CHORD, LIGHTNING & RAIN MARCH
    // ------------------------------------------------------------------------
    if (t < 6.0) {
      v.right = true;

      // Dramatic forked lightning flashes at t = 0.6s and t = 3.4s
      if (t >= 0.6 && !this._hasCueFired('intro_bolt_1')) {
        this._markCue('intro_bolt_1');
        if (atmosphere) atmosphere.triggerLightning(hx + 90, 1.0, audio, camera, false);
      }
      if (t >= 3.4 && !this._hasCueFired('intro_bolt_2')) {
        this._markCue('intro_bolt_2');
        if (atmosphere) atmosphere.triggerLightning(hx + 110, 0.9, audio, camera, false);
      }

      // Whip the first village wall sconce at t = 4.6s to drop a heart
      if (t >= 4.6 && t < 4.78) {
        v.up = true;
        v.right = true;
        v.attack = t < 4.68;
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 6.0s – 18.0s: ABANDONED VILLAGE & HAUNTED FOREST (8-Way Whip, Candles, Axe vs Gargoyle)
    // ------------------------------------------------------------------------
    if (t >= 6.0 && t < 18.0) {
      v.right = true;

      // Cycle through all 8 directional whip strikes & tactical combat against Skeletons & Gargoyles
      const nearEnemy = enemies.findNearestEnemy(hx, hy, 96);

      // Scheduled showcase of all 8 whip directions + candle breaking + thrown axe
      if (t >= 6.6 && t < 6.9) {
        // 1. Forward strike into first Skeleton Warrior
        v.right = true;
        v.attack = t < 6.72;
      } else if (t >= 7.6 && t < 7.95) {
        // 2. Diagonal Up-Forward strike (breaks candle & hits skeleton/bone)
        v.right = true;
        v.up = true;
        v.attack = t < 7.72;
      } else if (t >= 8.7 && t < 9.05) {
        // 3. Straight Up vertical strike
        v.right = false;
        v.up = true;
        v.attack = t < 8.82;
      } else if (t >= 9.6 && t < 10.1) {
        // 4. Crouch strike low
        v.right = false;
        v.down = true;
        v.attack = t >= 9.68 && t < 9.8;
      } else if (t >= 10.6 && t < 11.2) {
        // 5. Jump + Diagonal Down-Forward aerial strike!
        if (t < 10.75 && hunter.grounded) v.jump = true;
        v.right = true;
        v.down = true;
        if (t >= 10.82 && t < 10.95) v.attack = true;
      } else if (t >= 11.5 && t < 11.9) {
        // 6. Diagonal Up-Back strike
        v.left = true;
        v.up = true;
        v.right = false;
        v.attack = t < 11.62;
      } else if (t >= 13.0 && t < 13.4) {
        // Break Tall Forest Candelabra to drop Executioner's Axe orb
        v.right = true;
        v.up = true;
        v.attack = t < 13.14;
      } else if (t >= 14.3 && t < 14.6) {
        // Equip & Throw Parabolic Executioner Battle-Axe through the swooping Blood Gargoyle!
        hunter.unlockAndEquipSubweapon('AXE');
        if (t < 14.42) {
          v.subweapon = true;
        }
      } else if (t >= 15.6 && t < 16.2) {
        // 7. Jump + Straight Down pogo whip strike in the Haunted Forest
        if (t < 15.75 && hunter.grounded) v.jump = true;
        v.down = true;
        if (t >= 15.84 && t < 15.96) v.attack = true;
      } else if (t >= 16.8 && t < 17.15) {
        // Second thrown Battle-Axe + Up-Forward whip combo
        if (t < 16.9) v.subweapon = true;
      } else if (nearEnemy) {
        // Reactive autopilot strikes against any nearby Skeleton or Gargoyle
        const dx = nearEnemy.centerX - hx;
        const dy = nearEnemy.centerY - hy;
        if (Math.abs(dx) < 58 && !hunter.whipState.active) {
          v.right = dx >= 0;
          v.left = dx < 0;
          if (dy < -16) v.up = true;
          v.attack = true;
        }
      }

      // Hop over forest roots/steps if blocked horizontally
      if (hunter.collideRight && hunter.grounded) {
        v.jump = true;
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 18.0s – 30.0s: GREAT CATHEDRAL NAVE (Grapple Ring, Chandelier, Crumbling Bridge, Moving Stairs & Possessed Armour)
    // ------------------------------------------------------------------------
    if (t >= 18.0 && t < 30.0) {
      v.right = true;

      // 1. Grapple Ring Swing over the Spike Pit (x: 1200..1360)
      if (hx >= 1195 && hx <= 1335) {
        if (!hunter.isGrappling) {
          // Jump toward the overhead Grapple Ring at (1264, 68) and press Up + X to latch!
          if (hx >= 1212 && hx <= 1256 && hunter.grounded) {
            v.jump = true;
          }
          if (hx >= 1220 && hx <= 1295 && !hunter.grounded) {
            v.up = true;
            v.attack = true;
          }
        } else {
          // Pump pendulum swing rightward and release at the far end of the spike pit
          v.right = true;
          if (hx >= 1292 || (hunter.activeGrappleRing && hunter.activeGrappleRing.angle > 0.42)) {
            v.jump = true;
          }
        }
        return;
      }

      // 2. Ride the Swinging Cathedral Chandelier across the Chandelier Abyss (x: 1380..1620)
      if (hx > 1365 && hx < 1615) {
        // Jump from west gallery onto the swinging chandelier
        if (hx >= 1396 && hx <= 1432 && hunter.grounded && !hunter.ridingPlatform) {
          v.jump = true;
        }
        // While riding the chandelier, pause briefly near its center so the player sees it swing,
        // and whip the swooping Cathedral Gargoyle overhead!
        if (hunter.ridingPlatform) {
          const platX = hunter.ridingPlatform.x + hunter.ridingPlatform.width * 0.5;
          if (hx < platX + 8 && platX < 1525) {
            v.right = false;
            v.up = true;
            if ((Math.floor(t * 10) & 3) === 0 && !hunter.whipState.active) {
              v.attack = true;
            }
          } else if (hx >= 1532) {
            // Leap from the swinging chandelier onto the east gallery landing
            v.right = true;
            v.jump = true;
          }
        }
        return;
      }

      // 3. Sprint across the Crumbling Stone Viaduct (x: 1650..1850) as blocks collapse behind!
      if (hx >= 1650 && hx < 1855) {
        v.right = true;
        // Strike forward at any skeleton or candle while crossing the crumbling bridge
        if (t >= 25.0 && t < 25.25 && !hunter.whipState.active) {
          v.up = true;
          v.attack = true;
        }
        if (hx >= 1825 && hunter.grounded) {
          v.jump = true;
        }
        return;
      }

      // 4. Climb the Moving Mechanical Staircase & Battle the Towering Possessed Armour (x: 1855..2150)
      if (hx >= 1855) {
        v.right = true;
        if (hx >= 1872 && hx <= 1985 && hunter.grounded && hunter.y > 110) {
          v.jump = true;
        }

        // Engage the Colossal Possessed Armour at the top gallery (x ~ 2048)
        const nearArmour = enemies.findNearestEnemy(hx, hy, 110);
        if (nearArmour) {
          const dx = nearArmour.centerX - hx;
          if (Math.abs(dx) < 62) {
            // Keep spacing so we cleave the Possessed Armour with whip & Cross/Axe combos
            v.right = dx > 34;
            if (!hunter.whipState.active && (Math.floor(t * 14) & 1) === 0) {
              v.attack = true;
            }
            if (t >= 28.1 && t < 28.3 && hunter.subweaponCooldown <= 0) {
              hunter.unlockAndEquipSubweapon('CROSS');
              v.subweapon = true;
            }
          }
        }
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 30.0s – 36.8s: AFFINE ROTATING CHAMBER, FREE CHAIN WHIRL & SECRET WALL
    // ------------------------------------------------------------------------
    if (t >= 30.0 && t < 36.8) {
      v.right = true;

      // Inside the Rotating Clockwork Chamber (x: 2248..2555):
      // Hold Attack (`v.attack = true`) between 31.0s and 34.4s to showcase the 360-degree
      // Free Chain Whirl (`BRANDISH`) deflecting projectiles & fending off Spectral Knights
      // while the whole room rotates and scales around Valerius!
      if (t >= 30.8 && t < 34.3) {
        v.attack = true;
        // Modulate 8-directional aim while whirling the chain
        const dirCycle = Math.floor((t - 30.8) * 5) % 4;
        if (dirCycle === 1) v.up = true;
        else if (dirCycle === 2) v.down = true;

        // Hop onto the central astrolabe dais if needed
        if (hx >= 2320 && hx <= 2350 && hunter.grounded && t < 32.2) {
          v.jump = true;
        }
      } else if (t >= 34.3) {
        // Approach the Cracked False Masonry Wall at x = 2560 and whip it open to reveal
        // the Horologist's Secret Alcove & Wall Meat!
        if (hx < 2542) {
          v.right = true;
          if (hunter.collideRight && hunter.grounded) v.jump = true;
        } else {
          v.right = true;
          if (!hunter.whipState.active && (Math.floor(t * 15) & 1) === 0) {
            v.attack = true;
          }
        }
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 36.8s – 42.0s: SUBTERRANEAN FLOODED CRYPT & GIANT CEILING SPIDER AMBUSH
    // ------------------------------------------------------------------------
    if (t >= 36.8 && t < 42.0) {
      v.right = true;

      const nearSpider = enemies.findNearestEnemy(hx, hy, 115);
      if (nearSpider) {
        const dx = nearSpider.centerX - hx;
        const dy = nearSpider.centerY - hy;

        if (Math.abs(dx) < 68) {
          // Strike upward or diagonally Up-Forward as the Giant Spider drops on its silk thread!
          if (dy < -12) {
            v.up = true;
          }
          if (!hunter.whipState.active && (Math.floor(t * 14) & 1) === 0) {
            v.attack = true;
          }
          // Throw Sanctified Brimstone (Holy Water) onto the crypt flagstones at t = 39.2s
          if (t >= 39.1 && t < 39.3 && hunter.subweaponCooldown <= 0) {
            hunter.unlockAndEquipSubweapon('HOLY_WATER');
            v.subweapon = true;
          }
        }
      }

      // Jump between crypt stone islands over the rippling water
      if ((hx >= 2795 && hx <= 2815) || (hx >= 2935 && hx <= 2955) || (hx >= 3090 && hx <= 3120)) {
        if (hunter.grounded) v.jump = true;
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 42.0s – 60.0s: BOSS ARCH-PRELATE MALAKOR, HOLY RELIC, SLOW-MO KILL & STAGE CLEAR
    // ------------------------------------------------------------------------
    if (t >= 42.0) {
      // Sub-segment A (42.0s – 44.3s): Cinematic Stained-Glass Shatter Entrance
      if (t < 44.3) {
        if (hx < 3428) {
          v.right = true;
        } else {
          // Stand ready facing Arch-Prelate Malakor as the Rose Window shatters
          v.right = false;
        }
        return;
      }

      // Sub-segment B (44.3s – 50.0s): Phase 1 Boss Combat (Scythe Sweeps & Blood Pillars)
      if (t >= 44.3 && t < 50.0) {
        this._driveBossCombatAutopilot(t, v, hunter, boss);

        // Throw Grand Astral Crucifix boomerangs at t = 45.6s and t = 48.0s
        if ((t >= 45.6 && t < 45.75) || (t >= 48.0 && t < 48.15)) {
          hunter.unlockAndEquipSubweapon('CROSS');
          v.subweapon = true;
        }
        return;
      }

      // Sub-segment C (50.0s – 55.5s): Phase 2 Six-Winged Seraph, Holy Relic Flash & Final Strike
      if (t >= 50.0 && t < 55.5) {
        // Ensure Phase 2 transformation has triggered by 50.0s
        if (boss.phase === 1 && !boss.dying && !boss.dead) {
          boss.hp = boss.phase2Threshold;
          boss.startPhase2Transformation(particles, audio, camera, atmosphere);
        }

        // At t = 52.0s: Unleash the TEAR OF THE SOLAR SERAPH (Holy Relic full-screen flash)!
        if (t >= 52.0 && !this._hasCueFired('boss_holy_relic')) {
          this._markCue('boss_holy_relic');
          hunter.unlockAndEquipSubweapon('HOLY_RELIC');
          projectiles.triggerHolyRelicBlast(hx, hy, {
            audio,
            particles,
            atmosphere,
            camera
          });
          if (boss.isVulnerable()) {
            boss.takeDamage(14, hx, {
              particles,
              audio,
              camera,
              atmosphere,
              hunter,
              isCritical: true
            });
          }
        }

        // At t = 53.6s: Deliver the Final Jumping Morningstar Strike with Slow-Motion & Pixel Fire!
        if (t >= 53.5 && !this._hasCueFired('boss_final_strike') && !boss.dying && !boss.dead) {
          if (Math.abs(boss.centerX - hx) > 46) {
            v.right = boss.centerX > hx;
            v.left = boss.centerX < hx;
          } else {
            this._markCue('boss_final_strike');
            v.up = true;
            v.attack = true;
            boss.hp = 1;
            boss.takeDamage(99, hx, {
              particles,
              audio,
              camera,
              atmosphere,
              hunter,
              isCritical: true
            });
            if (combat) {
              combat.triggerSlowMo(0.72, 0.24);
            }
            if (camera) {
              camera.triggerImpactZoom(0.11, 0.7);
            }
          }
          return;
        }

        if (!boss.dying && !boss.dead) {
          this._driveBossCombatAutopilot(t, v, hunter, boss);
        } else {
          // Move toward the center of the High Altar to collect the descending Boss Soul Orb
          const targetX = level.bossArena ? level.bossArena.centerX : 3520;
          if (Math.abs(hx - targetX) > 10) {
            v.right = hx < targetX;
            v.left = hx > targetX;
          }
        }
        return;
      }

      // Sub-segment D (55.5s – 60.0s): Valerius in the Moonlight & Stage Clear Screen
      if (t >= 55.5) {
        if (!boss.dead && !boss.dying) {
          boss.startDeathSequence(particles, audio, camera, atmosphere);
        }
        const altarX = level.bossArena ? level.bossArena.centerX : 3520;
        if (Math.abs(hx - altarX) > 8 && !hunter.victory) {
          v.right = hx < altarX;
          v.left = hx > altarX;
        } else {
          hunter.victory = true;
          if (hud && !hud.stageClearActive) {
            hud.stageClearActive = true;
            if (audio) audio.playMusic('VICTORY_FANFARE');
          }
        }
      }
    }
  }

  /**
   * Expert tactical positioning, pillar dodging, and 8-directional morningstar aiming
   * against Arch-Prelate Malakor.
   */
  _driveBossCombatAutopilot(t, v, hunter, boss) {
    if (!boss || !boss.active) return;

    const hx = hunter.centerX;
    const hy = hunter.centerY;
    const bx = boss.centerX;
    const by = boss.centerY;
    const dx = bx - hx;
    const dy = by - hy;
    const absDx = Math.abs(dx);

    // 1. Evade any telegraphing Blood Pillars under Valerius's boots
    for (let i = 0; i < boss.hazards.length; i++) {
      const h = boss.hazards[i];
      if (h.active && h.type === 'BLOOD_PILLAR' && Math.abs(h.centerX - hx) < 26) {
        if (hx < boss.arenaCenterX) v.right = true;
        else v.left = true;
        if (hunter.grounded) v.jump = true;
        return;
      }
    }

    // 2. Maintain ideal 44px morningstar sweet-spot distance from Malakor
    const desiredDist = 44;
    if (absDx > desiredDist + 12) {
      v.right = dx > 0;
      v.left = dx < 0;
    } else if (absDx < desiredDist - 12) {
      v.right = dx < 0;
      v.left = dx > 0;
    } else {
      // Face the boss
      hunter.facing = dx >= 0 ? 1 : -1;
    }

    // 3. Jump over low Scythe Sweeps or Seraph Dives
    if (
      (boss.state === BOSS_STATES.P1_SCYTHE_SWEEP ||
        boss.state === BOSS_STATES.P2_SERAPH_DIVE) &&
      absDx < 84 &&
      hunter.grounded
    ) {
      v.jump = true;
    }

    // 4. Aim Morningstar in 8 directions at Malakor's Sanguine Heart Core weak point
    if (absDx < 68 && !hunter.whipState.active) {
      if (dy < -22) {
        v.up = true;
        if (absDx > 20) {
          v.right = dx > 0;
          v.left = dx < 0;
        }
      }
      if (dy < -38 && hunter.grounded && (Math.floor(t * 6) & 1) === 0) {
        v.jump = true;
      }
      if ((Math.floor(t * 15) & 1) === 0) {
        v.attack = true;
      }
    }
  }
}