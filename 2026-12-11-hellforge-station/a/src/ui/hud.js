import { EVENTS } from '../core/events.js';
import { PLAYER_TUNING, WEAPON_TUNING } from '../data/tuning.js';
import { clamp } from '../core/math.js';

const WEAPON_SHORT_NAMES = Object.freeze({
  shotgun: 'SG',
  plasma: 'PR',
  rocket: 'RL',
  chainsaw: 'CS'
});

function number(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * DOM presentation only. The canvas remains unobstructed; every interactive
 * overlay element uses pointer-events:none and gameplay stays in WebGL.
 */
export class HUD {
  constructor(root) {
    this.root = typeof root === 'string' ? document.querySelector(root) : root;
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.id = 'hud';
      document.body.appendChild(this.root);
    }
    this.root.classList.add('hellforge-hud');
    this.root.innerHTML = `
      <div class="hud-noise" aria-hidden="true"></div>
      <div class="hud-damage-vignette" aria-hidden="true"></div>
      <div class="hud-top-left hud-panel-cut">
        <div class="hud-eyebrow">HELLFORGE STATION // UAC-09</div>
        <div class="hud-location" data-hud="location">INTRO CORRIDOR</div>
        <div class="hud-status-line"><span class="status-dot"></span><span data-hud="status">DIRECTOR TOUR ACTIVE</span></div>
      </div>
      <div class="hud-top-right hud-panel-cut">
        <div class="hud-eyebrow">CONFIRMED KILLS</div>
        <div class="hud-kills"><span data-hud="kills">000</span><span class="hud-skull">✦</span></div>
        <div class="hud-wave" data-hud="wave">THREAT SCAN IN PROGRESS</div>
      </div>
      <div class="hud-boss" data-hud="boss" hidden>
        <div class="hud-boss-heading">
          <span data-hud="boss-name">THE HELLFORGE WARDEN</span>
          <span data-hud="boss-phase">PHASE I</span>
        </div>
        <div class="hud-boss-track"><div class="hud-boss-fill" data-hud="boss-fill"></div><div class="hud-boss-ghost" data-hud="boss-ghost"></div></div>
        <div class="hud-boss-ticks"><i></i><i></i><i></i></div>
      </div>
      <div class="hud-crosshair" data-hud="crosshair" aria-hidden="true">
        <i class="crosshair-line crosshair-top"></i>
        <i class="crosshair-line crosshair-right"></i>
        <i class="crosshair-line crosshair-bottom"></i>
        <i class="crosshair-line crosshair-left"></i>
        <i class="crosshair-dot"></i>
        <div class="hud-hitmarker"><i></i><i></i><i></i><i></i></div>
      </div>
      <div class="hud-damage-direction" data-hud="damage-direction" aria-hidden="true">⌃</div>
      <div class="hud-caption" data-hud="caption" hidden>
        <div class="caption-rule"></div>
        <div class="hud-caption-text" data-hud="caption-text"></div>
        <div class="hud-caption-subtext" data-hud="caption-subtext"></div>
        <div class="caption-rule"></div>
      </div>
      <div class="hud-prompt" data-hud="prompt" hidden></div>
      <div class="hud-pickup-feed" data-hud="feed"></div>
      <div class="hud-bottom">
        <section class="hud-vitals hud-panel-cut">
          <div class="vital-block health-block" data-hud="health-block">
            <div class="vital-label"><span class="vital-icon">+</span> HEALTH</div>
            <div class="vital-value" data-hud="health">100</div>
            <div class="vital-track"><div data-hud="health-fill"></div></div>
          </div>
          <div class="vital-block armour-block" data-hud="armour-block">
            <div class="vital-label"><span class="vital-icon">◆</span> ARMOUR</div>
            <div class="vital-value" data-hud="armour">025</div>
            <div class="vital-track"><div data-hud="armour-fill"></div></div>
          </div>
        </section>
        <section class="hud-weapons" data-hud="weapons" aria-label="Weapon inventory"></section>
        <section class="hud-ammo hud-panel-cut">
          <div class="ammo-weapon" data-hud="weapon-name">COMBAT SHOTGUN</div>
          <div class="ammo-main"><span data-hud="magazine">8</span><span class="ammo-divider">/</span><span data-hud="reserve">32</span></div>
          <div class="ammo-label" data-hud="ammo-label">SHELLS</div>
          <div class="ammo-heat" data-hud="heat-track" hidden><div data-hud="heat-fill"></div></div>
          <div class="ammo-reload" data-hud="reload"></div>
        </section>
      </div>
      <div class="hud-mobility">
        <span data-hud="dash">DASH READY</span><i></i><span data-hud="jump">DOUBLE JUMP</span>
      </div>
      <div class="hud-controls hud-panel-cut" data-hud="controls">
        <span><b>F1 / P</b> TAKE CONTROL</span>
        <span><b>WASD</b> MOVE</span><span><b>SHIFT</b> SPRINT</span>
        <span><b>SPACE ×2</b> JUMP</span><span><b>Q</b> DASH</span>
        <span><b>1–4</b> WEAPONS</span><span><b>R</b> RELOAD</span>
      </div>
      <div class="hud-mode-badge" data-hud="mode">DIRECTOR</div>
    `;

    this.elements = {};
    this.root.querySelectorAll('[data-hud]').forEach(element => {
      this.elements[element.dataset.hud] = element;
    });
    this.player = null;
    this.weapons = null;
    this.encounters = null;
    this.warden = null;
    this.mode = 'director';
    this.time = 0;
    this.hitRemaining = 0;
    this.damageRemaining = 0;
    this.captionRemaining = 0;
    this.captionDuration = 0;
    this.displayedHealth = 100;
    this.displayedArmour = 25;
    this.bossGhost = 1;
    this.feedItems = [];
    this.subscriptions = [];
    this.lastWeaponSignature = '';
    this.lastCaption = '';
    this.buildWeaponSlots(['shotgun', 'plasma', 'rocket', 'chainsaw']);
  }

  buildWeaponSlots(weaponState) {
    const container = this.elements.weapons;
    container.innerHTML = '';
    const list = Array.isArray(weaponState)
      ? weaponState.map(item => typeof item === 'string' ? { name: item } : item)
      : WEAPON_TUNING.order.map(name => ({ name }));
    for (const weapon of list) {
      const name = weapon.name;
      const tuning = WEAPON_TUNING[name] || {};
      const slot = document.createElement('div');
      slot.className = 'weapon-slot';
      slot.dataset.weapon = name;
      slot.innerHTML = `
        <span class="weapon-number">${weapon.slot ?? tuning.slot ?? list.indexOf(weapon) + 1}</span>
        <span class="weapon-glyph">${WEAPON_SHORT_NAMES[name] || '??'}</span>
        <span class="weapon-slot-ammo">${weapon.reserve ?? '∞'}</span>
      `;
      container.appendChild(slot);
    }
  }

  bind(player, weapons, encounters) {
    for (const unsubscribe of this.subscriptions) unsubscribe?.();
    this.subscriptions.length = 0;
    this.player = player;
    this.weapons = weapons;
    this.encounters = encounters;
    const events = weapons?.events || encounters?.events || player?.events;
    if (events?.on) {
      this.subscriptions.push(events.on(EVENTS.HIT_MARKER, payload => this.showHit(payload.kind)));
      this.subscriptions.push(events.on(EVENTS.PLAYER_DAMAGE, payload => {
        this.showDamage(payload.sourcePosition || payload.direction, payload.amount);
      }));
      this.subscriptions.push(events.on(EVENTS.CAPTION, payload => {
        this.setCaption(payload.text || payload.caption, payload.subtext, payload.duration);
      }));
      this.subscriptions.push(events.on(EVENTS.ARENA_START, payload => {
        if (payload.name) this.elements.location.textContent = payload.name;
      }));
      this.subscriptions.push(events.on(EVENTS.BOSS_SPAWN, payload => this.setBoss(payload.warden || payload.boss)));
      this.subscriptions.push(events.on(EVENTS.BOSS_DEATH, () => {
        this.elements.boss?.classList.add('boss-defeated');
      }));
      this.subscriptions.push(events.on(EVENTS.PICKUP_COLLECT, payload => {
        if (payload.accepted > 0 || payload.glory) this.addFeed(payload);
      }));
      this.subscriptions.push(events.on(EVENTS.GLORY_KILL, () => {
        this.showHit('glory');
        this.addFeed({ category: 'health', amount: 0, glory: true });
      }));
    }
    return this;
  }

  addFeed(payload) {
    const item = document.createElement('div');
    item.className = `feed-item feed-${payload.category || 'health'}`;
    if (payload.glory && !payload.accepted) item.textContent = 'GLORY KILL // HEALTH RELEASED';
    else {
      const labels = { health: 'HEALTH', armour: 'ARMOUR', ammo: 'AMMUNITION' };
      item.textContent = `${labels[payload.category] || 'SUPPLY'}  +${Math.round(payload.accepted || payload.amount || 0)}`;
    }
    this.elements.feed.prepend(item);
    this.feedItems.push({ element: item, remaining: 2.1 });
    while (this.feedItems.length > 4) {
      const oldest = this.feedItems.shift();
      oldest.element.remove();
    }
  }

  setCaption(text, subtext = '', duration = 4.8) {
    if (!text) {
      this.elements.caption.hidden = true;
      this.captionRemaining = 0;
      this.lastCaption = '';
      return;
    }
    const changed = this.lastCaption !== `${text}|${subtext}`;
    this.lastCaption = `${text}|${subtext}`;
    this.elements['caption-text'].textContent = text;
    this.elements['caption-subtext'].textContent = subtext || '';
    this.elements['caption-subtext'].hidden = !subtext;
    this.elements.caption.hidden = false;
    this.elements.caption.classList.toggle('caption-minor', duration <= 2.5);
    this.captionDuration = duration || 4.8;
    this.captionRemaining = this.captionDuration;
    if (changed) {
      this.elements.caption.classList.remove('caption-enter');
      void this.elements.caption.offsetWidth;
      this.elements.caption.classList.add('caption-enter');
    }
  }

  showHit(kind = 'hit') {
    this.hitRemaining = kind === 'kill' || kind === 'glory' ? 0.28 : 0.16;
    const crosshair = this.elements.crosshair;
    crosshair.classList.remove('hit-normal', 'hit-critical', 'hit-kill', 'hit-glory');
    const className = kind === 'kill' ? 'hit-kill' : kind === 'critical' ? 'hit-critical' : kind === 'glory' ? 'hit-glory' : 'hit-normal';
    crosshair.classList.add(className, 'hit-active');
    crosshair.classList.remove('crosshair-pulse');
    void crosshair.offsetWidth;
    crosshair.classList.add('crosshair-pulse');
  }

  showDamage(direction, amount = 10) {
    this.damageRemaining = Math.max(this.damageRemaining, clamp(0.25 + amount / 80, 0.3, 0.85));
    let angle = 0;
    if (direction && this.player) {
      const source = direction.isVector3 ? direction : Array.isArray(direction)
        ? { x: direction[0], y: direction[1], z: direction[2] }
        : direction;
      if (Number.isFinite(source.x) && Number.isFinite(source.z)) {
        const position = this.player.body?.position || this.player.position;
        const dx = source.x - position.x;
        const dz = source.z - position.z;
        const sourceYaw = Math.atan2(dx, dz);
        angle = (sourceYaw - this.player.yaw) * 180 / Math.PI;
      }
    }
    this.elements['damage-direction'].style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
    this.root.style.setProperty('--damage-strength', String(clamp(amount / 50, 0.25, 1)));
  }

  setBoss(warden) {
    this.warden = warden || null;
    this.bossGhost = warden ? warden.health / Math.max(1, warden.maxHealth) : 1;
    this.elements.boss.hidden = !warden;
    this.elements.boss.classList.remove('boss-defeated');
    if (warden) this.elements['boss-name'].textContent = warden.name || 'THE HELLFORGE WARDEN';
  }

  setMode(mode) {
    this.mode = mode || 'director';
    const director = this.mode === 'director' || this.mode === 'tour';
    this.root.classList.toggle('hud-player-mode', !director);
    this.root.classList.toggle('hud-director-mode', director);
    this.elements.mode.textContent = director ? 'DIRECTOR' : 'SLAYER';
    this.elements.status.textContent = director ? 'DIRECTOR TOUR ACTIVE' : 'MANUAL COMBAT CONTROL';
    this.elements.controls.querySelector('b').textContent = director ? 'F1 / P' : 'F1 / P';
    this.elements.controls.querySelector('span').lastChild.textContent = director ? ' TAKE CONTROL' : ' RESUME TOUR';
  }

  updateWeapons(state) {
    // Game.update supplies the WeaponSystem itself. Convert it to its HUD
    // view-model instead of reading nonexistent name/ammo fields from it.
    const weaponState = state.weapons?.getHudState
      ? state.weapons.getHudState()
      : state.weapons || this.weapons?.getHudState?.();
    if (!weaponState) return;

    const signature = weaponState.weapons?.map(weapon => weapon.name).join('|') || '';
    if (signature !== this.lastWeaponSignature) {
      this.lastWeaponSignature = signature;
      this.buildWeaponSlots(weaponState.weapons || WEAPON_TUNING.order);
    }
    this.elements['weapon-name'].textContent = weaponState.name || '';
    this.elements.magazine.textContent = weaponState.magazine === null ? '∞' : String(weaponState.magazine ?? 0).padStart(2, '0');
    this.elements.reserve.textContent = weaponState.reserve === null ? '' : String(weaponState.reserve ?? 0).padStart(3, '0');
    this.elements['ammo-label'].textContent = weaponState.ammoType
      ? `${weaponState.ammoType.toUpperCase()} // RESERVE`
      : 'DEMONIC RIPSAW';
    this.elements.reload.textContent = weaponState.overheated
      ? 'VENTING CORE'
      : weaponState.reloading
        ? `RELOADING ${Math.round((weaponState.reloadProgress || 0) * 100)}%`
        : weaponState.glory
          ? 'GLORY KILL'
          : '';
    this.elements.reload.classList.toggle('active', Boolean(weaponState.reloading || weaponState.overheated || weaponState.glory));
    this.elements['heat-track'].hidden = weaponState.weapon !== 'plasma';
    this.elements['heat-fill'].style.width = `${clamp(weaponState.heat || 0, 0, 1) * 100}%`;
    this.elements['heat-fill'].classList.toggle('overheated', Boolean(weaponState.overheated));

    this.root.querySelectorAll('.weapon-slot').forEach(slot => {
      const data = weaponState.weapons?.find(weapon => weapon.name === slot.dataset.weapon);
      slot.classList.toggle('selected', slot.dataset.weapon === weaponState.weapon);
      const ammo = slot.querySelector('.weapon-slot-ammo');
      if (ammo && data) ammo.textContent = data.reserve === null ? '∞' : data.reserve;
    });
  }

  update(dt, state = {}) {
    this.time += dt;
    const player = state.player || this.player;
    const encounters = state.encounters?.getState ? state.encounters.getState() : state.encounters || this.encounters?.getState?.() || {};
    const health = number(player?.health, 100);
    const armour = number(player?.armour, 0);
    const smoothing = 1 - Math.exp(-14 * dt);
    this.displayedHealth += (health - this.displayedHealth) * smoothing;
    this.displayedArmour += (armour - this.displayedArmour) * smoothing;

    this.elements.health.textContent = String(Math.max(0, Math.ceil(this.displayedHealth))).padStart(3, '0');
    this.elements.armour.textContent = String(Math.max(0, Math.ceil(this.displayedArmour))).padStart(3, '0');
    this.elements['health-fill'].style.width = `${clamp(health / (player?.maxHealth || PLAYER_TUNING.maxHealth), 0, 1) * 100}%`;
    this.elements['armour-fill'].style.width = `${clamp(armour / (player?.maxArmour || PLAYER_TUNING.maxArmour), 0, 1) * 100}%`;
    this.elements['health-block'].classList.toggle('critical', health <= 30);
    this.elements['health-block'].classList.toggle('boosted', health > 100);
    this.elements['armour-block'].classList.toggle('empty', armour <= 0);
    this.root.classList.toggle('player-critical', health > 0 && health <= 30);
    this.root.classList.toggle('player-dead', health <= 0);

    this.elements.kills.textContent = String(encounters.killCount ?? state.killCount ?? 0).padStart(3, '0');
    if (encounters.name) this.elements.location.textContent = encounters.name;
    this.elements.wave.textContent = encounters.active
      ? `WAVE ${Math.max(1, encounters.wave)} / ${Math.max(1, encounters.totalWaves)}  //  ${encounters.enemiesAlive || 0} HOSTILES`
      : encounters.cleared
        ? 'SECTOR SECURE'
        : 'THREAT SCAN IN PROGRESS';

    this.updateWeapons(state);
    if (state.mode) this.setMode(state.mode);
    if (state.caption !== undefined) {
      const caption = typeof state.caption === 'string' ? { text: state.caption } : state.caption;
      if (caption?.text && caption.text !== this.lastCaption.split('|')[0]) {
        this.setCaption(caption.text, caption.subtext, caption.duration);
      }
    }
    if (state.director?.caption) {
      const caption = state.director.caption;
      const text = typeof caption === 'string' ? caption : caption.text;
      const subtext = typeof caption === 'string' ? state.director.subtext : caption.subtext;
      if (text && `${text}|${subtext || ''}` !== this.lastCaption) {
        this.setCaption(text, subtext, caption.duration);
      }
    }
    if (state.warden !== undefined) this.setBoss(state.warden);

    const warden = this.warden;
    if (warden && (warden.rig || warden.alive || warden.state === 'dying' || warden.state === 'dead')) {
      const ratio = clamp(warden.health / Math.max(1, warden.maxHealth), 0, 1);
      this.bossGhost += (ratio - this.bossGhost) * (1 - Math.exp(-2.2 * dt));
      this.elements.boss.hidden = false;
      this.elements['boss-fill'].style.width = `${ratio * 100}%`;
      this.elements['boss-ghost'].style.width = `${this.bossGhost * 100}%`;
      this.elements['boss-phase'].textContent = warden.state === 'dying' || warden.state === 'dead'
        ? 'TERMINATED'
        : warden.state === 'rising'
          ? 'MANIFESTING'
          : `PHASE ${['I', 'I', 'II', 'III'][clamp(warden.phase, 0, 3)]}`;
    } else if (!warden) {
      this.elements.boss.hidden = true;
    }

    this.hitRemaining = Math.max(0, this.hitRemaining - dt);
    if (this.hitRemaining <= 0) {
      this.elements.crosshair.classList.remove('hit-active', 'hit-normal', 'hit-critical', 'hit-kill', 'hit-glory');
    }
    this.damageRemaining = Math.max(0, this.damageRemaining - dt);
    this.elements['damage-direction'].classList.toggle('visible', this.damageRemaining > 0);
    this.root.style.setProperty('--damage-opacity', String(clamp(this.damageRemaining * 1.4, 0, 0.8)));

    if (this.captionRemaining > 0) {
      this.captionRemaining -= dt;
      this.elements.caption.classList.toggle('caption-leaving', this.captionRemaining < 0.45);
      if (this.captionRemaining <= 0) this.elements.caption.hidden = true;
    }

    for (let i = this.feedItems.length - 1; i >= 0; i--) {
      const item = this.feedItems[i];
      item.remaining -= dt;
      item.element.classList.toggle('feed-leaving', item.remaining < 0.4);
      if (item.remaining <= 0) {
        item.element.remove();
        this.feedItems.splice(i, 1);
      }
    }

    const dashCooldown = player?.dashCooldownRemaining || 0;
    this.elements.dash.textContent = dashCooldown > 0 ? `DASH ${dashCooldown.toFixed(1)}s` : 'DASH READY';
    this.elements.dash.classList.toggle('unavailable', dashCooldown > 0);
    this.elements.jump.textContent = player?.grounded || !(player?.airJumpsUsed > 0) ? 'DOUBLE JUMP' : 'JUMP SPENT';
    this.elements.jump.classList.toggle('unavailable', !player?.grounded && player?.airJumpsUsed > 0);

    const prompt = state.prompt || state.interactionPrompt;
    this.elements.prompt.hidden = !prompt;
    if (prompt) this.elements.prompt.textContent = prompt;
  }

  reset() {
    this.displayedHealth = PLAYER_TUNING.startingHealth;
    this.displayedArmour = PLAYER_TUNING.startingArmour;
    this.hitRemaining = 0;
    this.damageRemaining = 0;
    this.captionRemaining = 0;
    this.lastCaption = '';
    this.lastWeaponSignature = '';
    this.warden = null;
    this.elements.boss.hidden = true;
    this.elements.caption.hidden = true;
    this.elements.prompt.hidden = true;
    this.elements.feed.innerHTML = '';
    this.feedItems.length = 0;
    this.elements.kills.textContent = '000';
    this.elements.location.textContent = 'INTRO CORRIDOR';
    this.elements.crosshair.className = 'hud-crosshair';
    this.root.classList.remove('player-critical', 'player-dead');
    this.root.style.setProperty('--damage-opacity', '0');
    this.setMode('director');
  }

  dispose() {
    for (const unsubscribe of this.subscriptions) unsubscribe?.();
    this.subscriptions.length = 0;
    this.root.innerHTML = '';
  }
}