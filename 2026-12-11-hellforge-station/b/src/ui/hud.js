// ============================================================================
// src/ui/hud.js
// HUD and menus, all DOM over the full-bleed canvas.
//  - health and armour bars with numeric readouts and low-health pulse
//  - ammo block: big magazine count, reserve, and a small canvas-drawn
//    weapon glyph per weapon family
//  - crosshair: four ticks + dot; hitMarker() flashes the diagonal确认 ticks,
//    and with a direction argument swings the damage-direction arc
//  - kill counter top-right
//  - tour captions: centre-lower band with per-letter rise-in animation
//  - boss bar with the warden's name
//  - start / pause overlay panels (pure DOM, no images)
// Everything is created once in the constructor and only mutated afterwards,
// so the per-frame cost is a handful of style writes.
// ============================================================================

const FONT_STACK =
  '"Rajdhani","Bahnschrift","DIN Alternate","Arial Narrow",' +
  '"Segoe UI",sans-serif';

function el(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

/** Simple line-art weapon glyphs drawn into small canvases. */
function drawWeaponIcon(canvas, id) {
  const c = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  c.strokeStyle = '#cfe6ee';
  c.lineWidth = 3;
  c.lineCap = 'round';
  const mid = h / 2;
  if (id === 'shotgun') {
    // Twin barrels + pump + stock.
    c.beginPath();
    c.moveTo(6, mid - 5); c.lineTo(52, mid - 5);
    c.moveTo(6, mid + 1); c.lineTo(52, mid + 1);
    c.moveTo(6, mid + 7); c.lineTo(46, mid + 7);
    c.stroke();
    c.fillStyle = '#cfe6ee';
    c.fillRect(20, mid + 8, 16, 6);          // pump
    c.beginPath();
    c.moveTo(52, mid - 6); c.lineTo(62, mid - 9); c.lineTo(62, mid + 8);
    c.lineTo(52, mid + 9); c.closePath(); c.fill();   // stock
  } else if (id === 'plasma') {
    // Rounded body + coil rings + emitter prongs.
    c.strokeStyle = '#8affc9';
    c.beginPath();
    c.ellipse(30, mid, 22, 8, 0, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.moveTo(16, mid - 8); c.lineTo(16, mid + 8);
    c.moveTo(26, mid - 9); c.lineTo(26, mid + 9);
    c.moveTo(36, mid - 9); c.lineTo(36, mid + 9);
    c.stroke();
    c.beginPath();
    c.moveTo(52, mid - 6); c.lineTo(62, mid - 10);
    c.moveTo(52, mid + 6); c.lineTo(62, mid + 10);
    c.stroke();
  } else if (id === 'rocket') {
    // Fat tube + muzzle bell + rocket silhouette.
    c.strokeStyle = '#ffcf9e';
    c.beginPath();
    c.moveTo(8, mid - 8); c.lineTo(48, mid - 8);
    c.moveTo(8, mid + 8); c.lineTo(48, mid + 8);
    c.moveTo(8, mid - 8); c.lineTo(8, mid + 8);
    c.stroke();
    c.beginPath();
    c.moveTo(48, mid - 8); c.lineTo(58, mid - 12);
    c.moveTo(48, mid + 8); c.lineTo(58, mid + 12);
    c.moveTo(58, mid - 12); c.lineTo(58, mid + 12);
    c.stroke();
    c.fillStyle = '#ffcf9e';
    c.beginPath();
    c.moveTo(26, mid); c.lineTo(40, mid - 3); c.lineTo(44, mid);
    c.lineTo(40, mid + 3); c.closePath(); c.fill();
  } else {
    // Chainsaw: bar + tooth notches + motor block.
    c.strokeStyle = '#ffb0a0';
    c.beginPath();
    c.moveTo(18, mid); c.lineTo(62, mid);
    c.stroke();
    for (let x = 22; x < 60; x += 7) {
      c.beginPath();
      c.moveTo(x, mid); c.lineTo(x + 3, mid - 5);
      c.stroke();
    }
    c.fillStyle = '#ffb0a0';
    c.fillRect(6, mid - 7, 14, 14);
  }
}

export class HUD {
  constructor() {
    const root = el('div', 'hud', document.body);
    this.root = root;

    // ---------------------------------------------------------- vitals --
    const vitals = el('div', 'hud-vitals', root);
    this.healthFill = el('div', 'bar-fill health', null);
    this.healthBar = el('div', 'bar', vitals, null);
    this.healthBar.appendChild(this.healthFill);
    this.healthNum = el('div', 'bar-num', this.healthBar, '100');
    this.armorFill = el('div', 'bar-fill armor', null);
    this.armorBar = el('div', 'bar armor-bar', vitals, null);
    this.armorBar.appendChild(this.armorFill);
    this.armorNum = el('div', 'bar-num', this.armorBar, '25');
    this.healthLabel = el('div', 'vitals-label', vitals, 'VITALS');

    // ------------------------------------------------------------- ammo --
    const ammo = el('div', 'hud-ammo', root);
    this.weaponIcon = el('canvas', 'weapon-icon', ammo);
    this.weaponIcon.width = 68;
    this.weaponIcon.height = 28;
    drawWeaponIcon(this.weaponIcon, 'shotgun');
    this.ammoMag = el('div', 'ammo-mag', ammo, '8');
    this.ammoRow = el('div', 'ammo-row', ammo, null);
    this.ammoReserve = el('span', 'ammo-reserve', this.ammoRow, '24');
    this.ammoType = el('span', 'ammo-type', this.ammoRow, 'SHELLS');

    // ------------------------------------------------------------- kills --
    const kills = el('div', 'hud-kills', root);
    el('div', 'kills-label', kills, 'SLAIN');
    this.killNum = el('div', 'kills-num', kills, '0');
    this.kills = 0;

    // --------------------------------------------------------- crosshair --
    const ch = el('div', 'crosshair', root);
    el('div', 'ch-tick ch-up', ch);
    el('div', 'ch-tick ch-down', ch);
    el('div', 'ch-tick ch-left', ch);
    el('div', 'ch-tick ch-right', ch);
    el('div', 'ch-dot', ch);
    this.hitTicks = el('div', 'ch-hit', ch);
    for (let i = 0; i < 4; i++) el('div', 'ch-hit-tick', this.hitTicks);

    // --------------------------------------------------- damage indicator --
    this.dmgArc = el('div', 'dmg-arc', root);

    // ----------------------------------------------------------- caption --
    this.captionEl = el('div', 'caption', root);
    this.captionInner = el('div', 'caption-inner', this.captionEl, null);
    this._captionTimer = null;

    // ----------------------------------------------------------- boss bar --
    this.bossWrap = el('div', 'boss-wrap', root);
    el('div', 'boss-label', this.bossWrap, 'WARDEN OF THE FORGE');
    this.bossFill = el('div', 'bar-fill boss', null);
    const bossBar = el('div', 'bar boss-bar', this.bossWrap, null);
    bossBar.appendChild(this.bossFill);
    this.bossWrap.style.display = 'none';

    // ----------------------------------------------------------- screens --
    this.startScreen = el('div', 'screen start-screen', document.body);
    el('div', 'screen-title', this.startScreen, 'HELLFORGE STATION');
    el('div', 'screen-sub', this.startScreen,
      'A BREACH BURNS BENEATH SUBLEVEL 4');
    const help = el('div', 'screen-help', this.startScreen, null);
    el('div', 'help-line', help, 'WASD MOVE   ·   SHIFT SPRINT   ·   SPACE DOUBLE JUMP   ·   Q DASH');
    el('div', 'help-line', help, 'MOUSE FIRE   ·   R RELOAD   ·   1-4 / WHEEL WEAPONS   ·   E ENTER');
    el('div', 'help-line', help, 'STAGGER A DEMON, THEN CHAINSAW IT FOR HEALTH');
    this.startScreen.style.display = 'none';

    this.pauseScreen = el('div', 'screen pause-screen', document.body);
    el('div', 'screen-title small', this.pauseScreen, 'PAUSED');
    this.pauseScreen.style.display = 'none';

    // Track last caption text so re-shows restart the letter animation.
    this._lastCaption = '';
    this._weaponId = 'shotgun';
  }

  // ------------------------------------------------------------- vitals --
  setHealth(v) {
    const f = clamp01(v / 100);
    this.healthFill.style.width = (f * 100).toFixed(1) + '%';
    this.healthNum.textContent = Math.round(v);
    this.healthBar.classList.toggle('critical', f < 0.3);
  }

  setArmor(v) {
    const f = clamp01(v / 100);
    this.armorFill.style.width = (f * 100).toFixed(1) + '%';
    this.armorNum.textContent = Math.round(v);
  }

  setAmmo(mag, reserve) {
    if (mag < 0) {
      // Melee weapon: no rounds, show the saw glyph.
      this.ammoMag.textContent = '—';
      this.ammoReserve.textContent = '';
      this.ammoType.textContent = 'CHAINBLADE';
      if (this._weaponId !== 'chainsaw') {
        this._weaponId = 'chainsaw';
        drawWeaponIcon(this.weaponIcon, 'chainsaw');
      }
      return;
    }
    this.ammoMag.textContent = Math.floor(mag);
    this.ammoReserve.textContent = Math.floor(reserve);
    // Guess the family from the reserve label the weapon system reports via
    // magnitude; icons track the three ranged weapons in slot order.
    this.ammoType.textContent = 'RESERVE';
  }

  /** Optional: called by whoever knows the active weapon to sync the glyph. */
  setWeapon(id, ammoLabel) {
    if (!id) return;
    if (this._weaponId !== id || ammoLabel) {
      this._weaponId = id;
      drawWeaponIcon(this.weaponIcon, id);
    }
    if (ammoLabel) this.ammoType.textContent = ammoLabel;
  }

  // -------------------------------------------------------------- kills --
  addKill() {
    this.kills++;
    this.killNum.textContent = this.kills;
    // Number pop.
    restartAnim(this.killNum, 'pop');
  }

  // ---------------------------------------------------------- crosshair --
  /**
   * dir === 0 (or omitted): clean hit — the diagonal ticks flash.
   * dir !== 0: damage came from that bearing (radians relative to facing);
   * the damage arc swings to that side of the screen.
   */
  hitMarker(dir) {
    if (!dir || dir === 0) {
      restartAnim(this.hitTicks, 'flash');
      return;
    }
    // CSS rotation: 0 rad points up; the bearing runs clockwise.
    this.dmgArc.style.transform =
      `translate(-50%, -50%) rotate(${dir}rad)`;
    restartAnim(this.dmgArc, 'flash');
  }

  // ----------------------------------------------------------- captions --
  caption(text, dur = 2.4) {
    this.captionInner.innerHTML = '';
    const letters = document.createDocumentFragment();
    for (const ch of text) {
      const s = document.createElement('span');
      s.textContent = ch === ' ' ? '\u00a0' : ch;
      letters.appendChild(s);
    }
    this.captionInner.appendChild(letters);
    // Stagger the per-letter rise.
    const spans = this.captionInner.children;
    for (let i = 0; i < spans.length; i++) {
      spans[i].style.animationDelay = (i * 0.028) + 's';
    }
    this.captionEl.classList.remove('show');
    void this.captionEl.offsetWidth;   // restart the CSS animation
    this.captionEl.classList.add('show');
    if (this._captionTimer) clearTimeout(this._captionTimer);
    this._captionTimer = setTimeout(() => {
      this.captionEl.classList.remove('show');
    }, dur * 1000);
    this._lastCaption = text;
  }

  // ----------------------------------------------------------- boss bar --
  bossBar(show, frac) {
    this.bossWrap.style.display = show ? 'block' : 'none';
    if (show) {
      this.bossFill.style.width = (clamp01(frac) * 100).toFixed(1) + '%';
      this.bossFill.classList.toggle('critical', frac < 0.25);
    }
  }

  // ------------------------------------------------------------ screens --
  showStart(on) { this.startScreen.style.display = on ? 'flex' : 'none'; }
  showPause(on) { this.pauseScreen.style.display = on ? 'flex' : 'none'; }
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Re-trigger a CSS animation class (reflow resets it). */
function restartAnim(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}