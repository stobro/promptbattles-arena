// HOME BY SIX — the HUD: a DOM overlay kept small and at the edges.
//
// Layout (class names; index.html styles them, and a base sheet injected here BEFORE every other
// stylesheet keeps the HUD working on its own, so any rule in index.html overrides it):
//   .hb-root (the #hud element)   state classes: hb-mode-director | hb-mode-play, hb-title-on,
//                                 hb-cine (a cutscene has the hero), hb-portrait, hb-hurt
//   .hb-vitals   top left: helmet, armour pips (.hb-pip.is-on), lumbar meter, power-up chips
//   .hb-pay      top right: score, pay tier and multiplier, combo timer bar
//   .hb-shift    top centre: the shift clock and the minutes to dinner
//   .hb-chip     director mode note under the clock
//   .hb-stage    stage card            .hb-toasts  pickup toasts under the vitals
//   .hb-caption  lower third (left)    .hb-call    helmet-phone card (lower right)
//   .hb-boss     boss bar along the bottom          .hb-pops   floating score pops
//   .hb-title    title block: on the RIGHT in landscape (Walt stands left, see camera 'title'),
//                on top in portrait. While it shows, captions appear inside it.
//   .hb-pause    pause overlay         .hb-payslip  the pay slip, a narrow card on the right
// Transient blocks are shown with the class is-on.
//
// The HUD only reads the game (player, shift, boss, cam, cutscenes) and listens on the bus:
// 'score' (pops), 'pickup' (toast), 'playerHurt', 'combo', 'callEnd' (errand toast), 'bossSpawn',
// and 'stageStart' {index | id} (stage card, in play mode). update(realDt) once per frame.

import { PICKUP_DEFS, BOSS_DEF } from '../data/config.js';
import { TITLE, HERO, STAGE_INFO, TOASTS, CONTROLS } from '../data/story.js';
import { STAGE_ORDER } from '../data/levels.js';
import { clamp01, hexToCss } from '../core/engine.js';

const CSS = `
.hb-root{position:fixed;inset:0;z-index:10;pointer-events:none;overflow:hidden;color:#fff;--u:clamp(9px,1.5vmin,17px);
 font:700 var(--u)/1.2 "Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;text-shadow:0 .08em .3em rgba(10,8,40,.75);
 -webkit-user-select:none;user-select:none}
.hb-root *{box-sizing:border-box}
.hb-root>*{position:absolute;transition:opacity .25s}
.hb-disp{font-family:"Arial Black","Helvetica Neue",Impact,system-ui,sans-serif;font-weight:900;font-style:italic}
.hb-label{font-size:.72em;letter-spacing:.14em;font-weight:800;opacity:.9}
.hb-vitals{left:1.2em;top:1.1em;display:flex;flex-direction:column;gap:.45em}
.hb-row{display:flex;align-items:center;gap:.5em}
.hb-helmet{width:2.3em;height:2.3em;flex:none}
.hb-helmet svg{width:100%;height:100%;display:block;filter:drop-shadow(0 .1em .2em rgba(10,8,40,.6))}
.hb-pips{display:flex;gap:.28em}
.hb-pip{width:.95em;height:1.45em;border-radius:.22em;transform:skewX(-12deg);background:rgba(20,26,70,.55);
 box-shadow:inset 0 0 0 .1em rgba(255,255,255,.35);transition:background .15s}
.hb-pip.is-on{background:linear-gradient(#ffd75a,#f2b21a);box-shadow:inset 0 0 0 .1em #fff3c4,0 0 .6em rgba(255,190,40,.6)}
.hb-pips.is-shield .hb-pip.is-on{box-shadow:inset 0 0 0 .1em #fff,0 0 .7em #ff7ab8}
.hb-lumbar{width:9.2em;height:.62em;border-radius:.4em;background:rgba(20,26,70,.55);overflow:hidden;box-shadow:inset 0 0 0 .08em rgba(255,255,255,.35)}
.hb-lumbar-fill{height:100%;transform-origin:left center;transform:scaleX(0);background:linear-gradient(90deg,#2a7bff,#6ff0ff)}
.hb-lumbar.is-on{box-shadow:inset 0 0 0 .08em #fff,0 0 .8em #6ff0ff;animation:hb-pulse .45s infinite alternate}
.hb-powers{display:flex;gap:.4em;flex-wrap:wrap;max-width:16em}
.hb-power{display:none;font-size:.68em;letter-spacing:.08em;font-weight:800;padding:.25em .55em .4em;border-radius:.3em;
 background:rgba(20,26,70,.72);position:relative;overflow:hidden;border-left:.3em solid var(--c,#ffd75a)}
.hb-power.is-on{display:block}
.hb-power i{position:absolute;left:0;bottom:0;height:.2em;width:100%;background:var(--c,#ffd75a);transform-origin:left center}
.hb-pay{right:1.2em;top:1.1em;text-align:right}
.hb-score{font-size:2.3em;line-height:1;font-variant-numeric:tabular-nums}
.hb-tier{font-size:1em;color:#ffd75a;margin-top:.15em}
.hb-tier.t0{color:#cfd6ff}.hb-tier.t2{color:#ff9a3a}.hb-tier.t3{color:#ff5a6a}
.hb-combo{width:9em;height:.4em;margin:.3em 0 0 auto;border-radius:.3em;background:rgba(20,26,70,.55);overflow:hidden}
.hb-combo i{display:block;height:100%;background:#ffd75a;transform-origin:right center;transform:scaleX(0)}
.hb-pay.is-bump .hb-tier{animation:hb-bump .35s}
.hb-shift{left:50%;top:1em;transform:translateX(-50%);text-align:center;white-space:nowrap}
.hb-clock{font-size:1.5em;font-weight:900;line-height:1;font-variant-numeric:tabular-nums}
.hb-chip{left:50%;top:4.3em;transform:translateX(-50%);font-size:.7em;letter-spacing:.16em;padding:.3em .8em;border-radius:1em;
 background:rgba(16,20,74,.6);white-space:nowrap;opacity:0}
.hb-mode-director .hb-chip{opacity:.9}
.hb-title-on .hb-chip{opacity:0}
.hb-stage,.hb-caption,.hb-call,.hb-boss,.hb-title,.hb-pause,.hb-payslip{opacity:0;visibility:hidden;transition:opacity .25s,visibility .25s}
.hb-stage.is-on,.hb-caption.is-on,.hb-call.is-on,.hb-boss.is-on,.hb-title.is-on,.hb-pause.is-on,.hb-payslip.is-on{opacity:1;visibility:visible}
.hb-stage{left:50%;top:20%;transform:translateX(-50%) skewX(-8deg);text-align:center;padding:.5em 1.4em .6em;
 background:linear-gradient(90deg,rgba(16,20,74,0),rgba(16,20,74,.82) 18%,rgba(16,20,74,.82) 82%,rgba(16,20,74,0));white-space:nowrap}
.hb-stage-name{font-size:2.1em;line-height:1.05;color:#ffc928}
.hb-toasts{left:1.2em;top:8.6em;display:flex;flex-direction:column;gap:.3em;align-items:flex-start}
.hb-toast{font-size:.9em;padding:.3em .7em;background:rgba(16,20,74,.8);border-left:.3em solid var(--c,#ffd75a);border-radius:.2em;
 animation:hb-in .25s both;max-width:22em}
.hb-caption{left:1.5em;bottom:4.6em;max-width:70vw;transform-origin:left bottom}
.hb-caption.is-new{animation:hb-in .22s both}
.hb-caption-main{display:inline-block;font-size:2em;line-height:1.02;text-transform:uppercase;padding:.12em .5em .14em .45em;
 background:rgba(242,178,26,.95);color:#14184a;transform:skewX(-8deg);text-shadow:none}
.hb-caption-sub{display:inline-block;font-size:.9em;letter-spacing:.12em;margin-top:.35em;background:rgba(16,20,74,.8);padding:.25em .6em}
.hb-caption-sub:empty{display:none}
.hb-call{right:1.2em;bottom:4.6em;width:19em;padding:.6em .8em .7em;background:rgba(14,18,66,.86);border-radius:.4em;
 border-top:.25em solid #6ff0ff;text-shadow:none}
.hb-call-from{color:#6ff0ff}
.hb-call.is-ring .hb-call-from{animation:hb-pulse .18s infinite alternate}
.hb-call-line{font-size:1.05em;margin:.3em 0 .5em;min-height:2.4em}
.hb-call.is-walt .hb-call-line{color:#ffd75a;font-style:italic}
.hb-call-bar{height:.22em;background:rgba(255,255,255,.2)}
.hb-call-bar i{display:block;height:100%;background:#6ff0ff;transform-origin:left center}
.hb-boss{left:50%;bottom:1.1em;width:min(64vw,46em);transform:translateX(-50%);text-align:center}
.hb-boss-head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.25em}
.hb-boss-name{font-size:1.15em;color:#ff5a6a}
.hb-boss-track{height:.7em;background:rgba(20,10,40,.7);box-shadow:inset 0 0 0 .1em rgba(255,255,255,.4);transform:skewX(-14deg);overflow:hidden}
.hb-boss-track i{display:block;height:100%;background:linear-gradient(90deg,#7a3df0,#ff2d55);transform-origin:left center}
.hb-pops{left:0;top:0;width:0;height:0}
.hb-pop{position:absolute;left:0;top:0;font-size:1.15em;white-space:nowrap;will-change:transform,opacity;opacity:0}
.hb-pop.t1{color:#ffd75a}.hb-pop.t2{color:#ff9a3a}.hb-pop.t3{color:#ff5a6a}
.hb-title{right:4vw;top:50%;width:47vw;transform:translateY(-50%)}
.hb-title-credit{font-size:.8em;letter-spacing:.18em;opacity:.9}
.hb-title-name{font-size:clamp(34px,9vw,150px);line-height:.86;color:#ffc928;letter-spacing:-.02em;margin:.12em 0 .1em;
 text-shadow:.045em .045em 0 #1d3b9a,.09em .09em 0 rgba(10,8,40,.55)}
.hb-title-sub{font-size:1.05em;letter-spacing:.2em}
.hb-title-tag{font-size:1.3em;font-style:italic;margin:.5em 0 .8em;color:#ffe9b0}
.hb-title-moment{display:inline-block;font-size:1.1em;padding:.15em .6em;background:rgba(242,178,26,.95);color:#14184a;text-shadow:none;transform:skewX(-8deg)}
.hb-title-moment:empty{display:none}
.hb-ctls{margin-top:.9em;display:grid;grid-template-columns:auto 1fr;gap:.25em .9em;font-size:.92em;width:max-content;max-width:100%;
 padding:.6em .9em;background:rgba(14,18,66,.6);border-radius:.4em}
.hb-ctls b{color:#ffd75a;letter-spacing:.04em}
.hb-title-prompt{margin-top:.9em;font-size:1em;letter-spacing:.16em;animation:hb-pulse .7s infinite alternate}
.hb-title-on .hb-vitals,.hb-title-on .hb-pay,.hb-title-on .hb-shift,.hb-title-on .hb-toasts,.hb-title-on .hb-pops,
.hb-title-on .hb-caption,.hb-cine .hb-vitals,.hb-cine .hb-pay,.hb-cine .hb-toasts{opacity:0}
.hb-pause{inset:0;background:rgba(10,8,40,.6);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.hb-pause-name{font-size:3em;color:#ffc928}
.hb-payslip{right:3vw;top:50%;transform:translateY(-50%) rotate(1.5deg);width:min(24em,42vw);padding:1em 1.2em 1.1em;background:#f7f1e3;color:#2a2630;
 text-shadow:none;font-family:"Courier New",Courier,monospace;box-shadow:0 .5em 1.6em rgba(10,8,40,.5)}
.hb-payslip h3{margin:0 0 .2em;font-size:1.05em;letter-spacing:.06em}
.hb-slip-rows{display:grid;grid-template-columns:1fr auto;gap:.15em .8em;margin:.6em 0;padding:.5em 0;border-top:1px dashed #8a8296;border-bottom:1px dashed #8a8296;font-size:.92em}
.hb-slip-net{display:flex;justify-content:space-between;font-size:1.3em;font-weight:900}
.hb-slip-rank{margin-top:.3em;color:#b3202a;font-weight:900;letter-spacing:.08em}
.hb-slip-errands{margin-top:.6em;font-size:.88em;white-space:pre-line}
.hb-hurt .hb-pips{animation:hb-shake .3s}
.hb-portrait .hb-title{left:6vw;right:6vw;top:5vh;width:auto;transform:none;text-align:center}
.hb-portrait .hb-title-name{font-size:clamp(30px,15vw,130px)}
.hb-portrait .hb-ctls{margin-left:auto;margin-right:auto;text-align:left}
.hb-portrait .hb-payslip{left:6vw;right:6vw;top:6vh;width:auto;transform:none}
.hb-portrait .hb-caption{max-width:92vw}
.hb-portrait .hb-call{bottom:9.5em}
@keyframes hb-in{from{opacity:0;transform:translateX(-1.2em)}to{opacity:1;transform:none}}
@keyframes hb-pulse{from{opacity:.55}to{opacity:1}}
@keyframes hb-bump{0%{transform:scale(1.5)}100%{transform:scale(1)}}
@keyframes hb-shake{0%,100%{transform:none}25%{transform:translateX(-.3em)}75%{transform:translateX(.3em)}}
`;

const HELMET_SVG = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="15" r="12" fill="#2a4fd0" stroke="#fff" stroke-width="1.5"/>' +
  '<path d="M9 17h14v5a7 7 0 0 1-14 0z" fill="#e8a880"/><rect x="6" y="12.5" width="20" height="4.5" rx="2" fill="#f2b21a"/>' +
  '<circle cx="4.8" cy="16.5" r="3" fill="#f2b21a"/><circle cx="27.2" cy="16.5" r="3" fill="#f2b21a"/></svg>';

const POWERS = [
  { key: 'rapid', pickup: 'coffee', label: 'SECOND WIND' },
  { key: 'spread', pickup: 'nozzle', label: 'WIDE PATTERN' },
  { key: 'overtime', pickup: 'overtime', label: 'OVERTIME ×1.5' },
  { key: 'shield', pickup: 'drawing', label: 'BEST DAD' }
];
const NOTICE = ['', 'FIRST NOTICE', 'SECOND NOTICE', 'FINAL NOTICE'];
const MAX_POPS = 16;
const MAX_TOASTS = 3;

function el(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

function setText(e, v) {
  v = v === undefined || v === null ? '' : String(v);
  if (e.__t !== v) {
    e.__t = v;
    e.textContent = v;
  }
}

function setOn(e, on, cls = 'is-on') {
  on = !!on;
  const k = '__' + cls;
  if (e[k] !== on) {
    e[k] = on;
    e.classList.toggle(cls, on);
  }
}

function setScaleX(e, v) {
  v = Math.round(clamp01(v) * 500) / 500;
  if (e.__s !== v) {
    e.__s = v;
    e.style.transform = 'scaleX(' + v + ')';
  }
}

function retrigger(e, cls) {
  e.classList.remove(cls);
  void e.offsetWidth;
  e.classList.add(cls);
}

function colorOf(type) {
  const d = PICKUP_DEFS && PICKUP_DEFS[type];
  if (!d) return '';
  return typeof d.color === 'number' ? hexToCss(d.color) : typeof d.color === 'string' ? d.color : '';
}

export class Hud {
  constructor(rootEl, game) {
    this.game = game;
    if (!document.getElementById('hb6-hud-css')) {
      const st = document.createElement('style');
      st.id = 'hb6-hud-css';
      st.textContent = CSS;
      document.head.insertBefore(st, document.head.firstChild);
    }
    let root = rootEl;
    if (!root) {
      root = document.createElement('div');
      root.id = 'hud';
      document.body.appendChild(root);
    }
    root.classList.add('hb-root');
    root.setAttribute('aria-hidden', 'true');
    this.root = root;
    this.mode = '';
    this.titleOn = false;
    this._w = 0;
    this._h = 0;
    this._score = 0;
    this._maxHp = -1;
    this._pips = [];
    this._powerMax = {};
    this._toasts = [];
    this._stageT = 0;
    this._hurtT = 0;
    this._bumpT = 0;
    this._caption = '';
    this._callManual = null;
    this._bossManual = null;
    this._bossName = (BOSS_DEF && BOSS_DEF.name) || 'THE CLOSER';
    this._v = { x: 0, y: 0, z: 0 };
    this._scr = { x: 0, y: 0, visible: false };
    this._build();
    this._listen();
    this.setMode('director');
    this.resize(window.innerWidth, window.innerHeight);
  }

  // ---------------------------------------------------------------- construction
  _build() {
    const r = this.root;
    // vitals
    const vit = el('div', 'hb-vitals', r);
    const row = el('div', 'hb-row', vit);
    el('div', 'hb-helmet', row).innerHTML = HELMET_SVG;
    this.pipsEl = el('div', 'hb-pips', row);
    const row2 = el('div', 'hb-row', vit);
    this.lumbarEl = el('div', 'hb-lumbar', row2);
    this.lumbarFill = el('div', 'hb-lumbar-fill', this.lumbarEl);
    this.lumbarLabel = el('div', 'hb-label', row2, 'LUMBAR');
    this.powersEl = el('div', 'hb-powers', vit);
    this.powerEls = POWERS.map((p) => {
      const e = el('div', 'hb-power', this.powersEl, p.label);
      const c = colorOf(p.pickup);
      if (c) e.style.setProperty('--c', c);
      return { el: e, bar: el('i', '', e) };
    });

    // pay
    this.payEl = el('div', 'hb-pay', r);
    this.scoreEl = el('div', 'hb-score hb-disp', this.payEl, '0');
    this.tierEl = el('div', 'hb-tier hb-disp t0', this.payEl, '');
    this.comboFill = el('i', '', el('div', 'hb-combo', this.payEl));

    // clock
    const sh = el('div', 'hb-shift', r);
    this.clockEl = el('div', 'hb-clock', sh, '');
    this.dinnerEl = el('div', 'hb-label', sh, '');
    this.chipEl = el('div', 'hb-chip', r, 'DIRECTOR MODE · PRESS ANY KEY TO PLAY');

    // stage card
    this.stageEl = el('div', 'hb-stage', r);
    this.stageClock = el('div', 'hb-label', this.stageEl, '');
    this.stageName = el('div', 'hb-stage-name hb-disp', this.stageEl, '');
    this.stageSub = el('div', 'hb-label', this.stageEl, '');

    this.toastsEl = el('div', 'hb-toasts', r);

    // caption
    this.captionEl = el('div', 'hb-caption', r);
    this.captionMain = el('div', 'hb-caption-main hb-disp', this.captionEl, '');
    el('br', '', this.captionEl);
    this.captionSub = el('div', 'hb-caption-sub', this.captionEl, '');

    // call card
    this.callEl = el('div', 'hb-call', r);
    this.callFrom = el('div', 'hb-label hb-call-from', this.callEl, '');
    this.callLine = el('div', 'hb-call-line', this.callEl, '');
    this.callFill = el('i', '', el('div', 'hb-call-bar', this.callEl));

    // boss bar
    this.bossEl = el('div', 'hb-boss', r);
    const bh = el('div', 'hb-boss-head', this.bossEl);
    this.bossName = el('div', 'hb-boss-name hb-disp', bh, this._bossName);
    this.bossNote = el('div', 'hb-label', bh, '');
    this.bossFill = el('i', '', el('div', 'hb-boss-track', this.bossEl));

    // pops
    this.popsEl = el('div', 'hb-pops', r);
    this._pops = [];
    for (let i = 0; i < MAX_POPS; i++) {
      this._pops.push({ el: el('div', 'hb-pop hb-disp', this.popsEl), on: false, x: 0, y: 0, age: 0, life: 1, tier: 0 });
    }
    this._popI = 0;

    // title
    const T = TITLE || {};
    this.titleEl = el('div', 'hb-title', r);
    el('div', 'hb-title-credit', this.titleEl, T.credit || '');
    const name = String(T.name || 'HOME BY SIX');
    const cut = name.indexOf(' ');
    const nameEl = el('div', 'hb-title-name hb-disp', this.titleEl);
    el('div', '', nameEl, cut > 0 ? name.slice(0, cut) : name);
    if (cut > 0) el('div', '', nameEl, name.slice(cut + 1));
    el('div', 'hb-title-sub', this.titleEl, T.sub || '');
    el('div', 'hb-title-tag', this.titleEl, T.tagline || '');
    this.titleMoment = el('div', 'hb-title-moment hb-disp', this.titleEl, '');
    this._controls(el('div', 'hb-ctls', this.titleEl));
    el('div', 'hb-title-prompt', this.titleEl, T.prompt || 'PRESS ANY KEY');

    // pause
    this.pauseEl = el('div', 'hb-pause', r);
    el('div', 'hb-pause-name hb-disp', this.pauseEl, 'BREAK ROOM');
    el('div', 'hb-label', this.pauseEl, 'PAUSED · ENTER TO GET BACK TO IT');
    this._controls(el('div', 'hb-ctls', this.pauseEl));

    // pay slip
    this.slipEl = el('div', 'hb-payslip', r);
    el('h3', '', this.slipEl, 'PAY SLIP');
    this.slipWho = el('div', '', this.slipEl, '');
    this.slipRows = el('div', 'hb-slip-rows', this.slipEl);
    const net = el('div', 'hb-slip-net', this.slipEl);
    el('span', '', net, 'NET PAY');
    this.slipNet = el('span', '', net, '0');
    this.slipRank = el('div', 'hb-slip-rank', this.slipEl, '');
    this.slipErrands = el('div', 'hb-slip-errands', this.slipEl, '');
  }

  _controls(parent) {
    const list = Array.isArray(CONTROLS) ? CONTROLS : [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c) continue;
      el('b', '', parent, Array.isArray(c) ? c[0] : c.keys);
      el('span', '', parent, Array.isArray(c) ? c[1] : c.action);
    }
  }

  _listen() {
    const bus = this.game && this.game.bus;
    if (!bus || typeof bus.on !== 'function') return;
    bus.on('score', (e) => {
      if (e) this.popScore(e.x, e.y, e.text || '+' + e.points, e.tier || 0);
    });
    bus.on('pickup', (e) => {
      if (!e) return;
      const text = e.toast || (TOASTS && TOASTS[e.type]) || e.label;
      if (text) this.toast(text, e.type);
    });
    bus.on('playerHurt', () => this.flashDamage());
    bus.on('combo', (e) => {
      if (e && e.up) this._bumpT = 0.4;
    });
    bus.on('callEnd', (e) => {
      if (e && e.success && e.errand) this.toast('ERRAND: ' + e.errand, 'phone');
    });
    bus.on('bossSpawn', (e) => {
      if (e && e.name) this._bossName = e.name;
      this._bossManual = null;
    });
    bus.on('stageStart', (e) => {
      if (this.mode !== 'play' || !e) return;
      let i = typeof e.index === 'number' ? e.index : typeof e.stage === 'number' ? e.stage : -1;
      if (i < 0) i = (STAGE_ORDER || []).indexOf(e.id || e.stage || e.level);
      const s = STAGE_INFO && STAGE_INFO[i];
      if (s) this.stageCard(s.name, s.clock, s.sub);
    });
  }

  // ---------------------------------------------------------------- public
  setMode(mode) {
    const m = mode === 'play' ? 'play' : 'director';
    if (m === this.mode) return;
    this.mode = m;
    this.root.classList.toggle('hb-mode-director', m === 'director');
    this.root.classList.toggle('hb-mode-play', m === 'play');
  }

  showTitle(on) {
    this.titleOn = !!on;
    this.root.classList.toggle('hb-title-on', this.titleOn);
    setOn(this.titleEl, this.titleOn);
    this._applyCaption();
  }

  setCaption(text, sub) {
    const t = text ? String(text) : '';
    const s = sub ? String(sub) : '';
    const changed = t !== this._caption;
    this._caption = t;
    setText(this.captionMain, t);
    setText(this.captionSub, s);
    setText(this.titleMoment, t);
    this._applyCaption();
    if (changed && t && !this.titleOn) retrigger(this.captionEl, 'is-new');
  }

  _applyCaption() {
    setOn(this.captionEl, !!this._caption && !this.titleOn);
  }

  stageCard(name, clock, sub) {
    if (!name) {
      this._stageT = 0;
      setOn(this.stageEl, false);
      return;
    }
    setText(this.stageName, name);
    setText(this.stageClock, clock || '');
    setText(this.stageSub, sub || '');
    this._stageT = 2.8;
    setOn(this.stageEl, true);
  }

  toast(text, icon) {
    if (!text) return;
    while (this._toasts.length >= MAX_TOASTS) this.toastsEl.removeChild(this._toasts.shift().el);
    const e = el('div', 'hb-toast', this.toastsEl, String(text));
    const c = colorOf(icon) || (icon === 'phone' ? '#6ff0ff' : '');
    if (c) e.style.setProperty('--c', c);
    this._toasts.push({ el: e, life: 2.4 });
  }

  // Shows a call ({from, line, progress, who, ringing}); null returns to shift.activeCall.
  callCard(callOrNull) {
    this._callManual = callOrNull || null;
  }

  popScore(worldX, worldY, text, tier = 0) {
    if (typeof worldX !== 'number' || typeof worldY !== 'number' || !text) return;
    const p = this._pops[this._popI++ % MAX_POPS];
    p.on = true;
    p.x = worldX;
    p.y = worldY;
    p.age = 0;
    p.life = 0.95;
    const t = tier | 0;
    if (p.tier !== t || !p.el.__cls) {
      p.tier = t;
      p.el.__cls = true;
      p.el.className = 'hb-pop hb-disp t' + Math.max(0, Math.min(3, t));
    }
    setText(p.el, text);
  }

  // on: true | false forces it; null (default after 'bossSpawn') follows game.boss.
  bossBar(on, name) {
    this._bossManual = on === null || on === undefined ? null : !!on;
    if (name) this._bossName = name;
  }

  showPause(on) {
    setOn(this.pauseEl, on);
  }

  showPayslip(summary) {
    if (!summary) {
      setOn(this.slipEl, false);
      return;
    }
    const H = HERO || {};
    setText(this.slipWho, (H.name || 'W. DOMBROWSKI') + ' · ' + (H.badge || '') + (summary.clock ? ' · OUT ' + summary.clock : ''));
    const rows = Array.isArray(summary.lines) ? summary.lines : [['LONGEST STREAK', String(summary.maxCombo || 0)]];
    this.slipRows.textContent = '';
    for (let i = 0; i < rows.length; i++) {
      el('span', '', this.slipRows, rows[i][0]);
      el('span', '', this.slipRows, rows[i][1]);
    }
    setText(this.slipNet, Math.round(summary.score || 0).toLocaleString('en-US'));
    setText(this.slipRank, summary.rank || '');
    const er = Array.isArray(summary.errands) ? summary.errands : [];
    setText(this.slipErrands, er.length ? 'ON THE WAY HOME:\n· ' + er.join('\n· ') : '');
    setOn(this.slipEl, true);
  }

  flashDamage() {
    this._hurtT = 0.35;
    retrigger(this.root, 'hb-hurt');
  }

  resize(w, h) {
    this._w = w > 0 ? w : window.innerWidth;
    this._h = h > 0 ? h : window.innerHeight;
    this.root.classList.toggle('hb-portrait', this._h > this._w * 1.05);
  }

  // ---------------------------------------------------------------- frame
  update(realDt) {
    let dt = realDt;
    if (!(dt >= 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    if (window.innerWidth !== this._w || window.innerHeight !== this._h) this.resize(window.innerWidth, window.innerHeight);
    const g = this.game || {};
    const p = g.player, s = g.shift, b = g.boss, cs = g.cutscenes;

    let cine = false;
    if (cs && typeof cs.isBlockingGameplay === 'function') {
      try {
        cine = !!cs.isBlockingGameplay();
      } catch (err) {
        cine = false;
      }
    }
    setOn(this.root, cine && !this.titleOn, 'hb-cine');

    // vitals
    if (p) {
      const maxHp = Math.max(1, Math.round(p.maxHp || 6));
      if (maxHp !== this._maxHp) {
        this._maxHp = maxHp;
        this.pipsEl.textContent = '';
        this._pips.length = 0;
        for (let i = 0; i < maxHp; i++) this._pips.push(el('div', 'hb-pip', this.pipsEl));
      }
      const hp = Math.round(p.hp || 0);
      for (let i = 0; i < this._pips.length; i++) setOn(this._pips[i], i < hp);
      const pw = p.power || {};
      setOn(this.pipsEl, pw.shield > 0, 'is-shield');
      const max = p.specialMax > 0 ? p.specialMax : 1;
      const sp = clamp01((p.special || 0) / max);
      setScaleX(this.lumbarFill, sp);
      setOn(this.lumbarEl, sp >= 0.999);
      setText(this.lumbarLabel, sp >= 0.999 ? 'LUMBAR · PRESS X' : 'LUMBAR');
      for (let i = 0; i < POWERS.length; i++) {
        const key = POWERS[i].key;
        const v = +pw[key] || 0;
        const pe = this.powerEls[i];
        setOn(pe.el, v > 0);
        if (v > 0) {
          if (!(this._powerMax[key] >= v)) this._powerMax[key] = v;
          setScaleX(pe.bar, key === 'shield' ? 1 : v / this._powerMax[key]);
        } else {
          this._powerMax[key] = 0;
        }
      }
    }

    // pay and clock
    if (s) {
      const target = s.score || 0;
      const d = target - this._score;
      this._score = Math.abs(d) < 1 ? target : this._score + d * Math.min(1, dt * 12);
      setText(this.scoreEl, Math.round(this._score).toLocaleString('en-US'));
      const mult = Math.round((s.multiplier || 1) * 100) / 100;
      setText(this.tierEl, (s.tierName || '') + ' ×' + mult);
      const tier = Math.max(0, Math.min(3, s.tier | 0));
      if (this.tierEl.__tier !== tier) {
        this.tierEl.__tier = tier;
        this.tierEl.className = 'hb-tier hb-disp t' + tier;
      }
      setScaleX(this.comboFill, s.comboTimer01 || 0);
      setText(this.clockEl, s.clockText || '');
      const m = s.minutesToDinner;
      setText(this.dinnerEl, m > 0 ? 'DINNER IN ' + m + ' MIN' : 'DINNER IS ON THE TABLE');
    }
    if (this._bumpT > 0) {
      if (!this.payEl['__is-bump']) retrigger(this.payEl, 'is-bump');
      this.payEl['__is-bump'] = true;
      this._bumpT -= dt;
    } else if (this.payEl['__is-bump']) {
      this.payEl['__is-bump'] = false;
      this.payEl.classList.remove('is-bump');
    }

    // boss
    const auto = !!(b && b.active && !b.dead && b.state !== 'wreck');
    const showBoss = this._bossManual === null ? auto : this._bossManual && !!b;
    setOn(this.bossEl, showBoss && !this.titleOn);
    if (showBoss && b) {
      setText(this.bossName, this._bossName);
      setText(this.bossNote, NOTICE[b.phase | 0] || '');
      setScaleX(this.bossFill, b.maxHp > 0 ? b.hp / b.maxHp : 0);
    }

    // helmet phone
    const call = this._callManual || (s && s.activeCall) || null;
    setOn(this.callEl, !!call && !this.titleOn);
    if (call) {
      setText(this.callFrom, (call.ringing ? 'INCOMING CALL · ' : 'HELMET PHONE · ') + (call.from || ''));
      setText(this.callLine, call.ringing ? '…' : call.who === 'walt' ? '“' + (call.line || '') + '”' : call.line || '');
      setOn(this.callEl, !!call.ringing, 'is-ring');
      setOn(this.callEl, call.who === 'walt', 'is-walt');
      setScaleX(this.callFill, call.progress || 0);
    }

    // stage card, toasts
    if (this._stageT > 0) {
      this._stageT -= dt;
      if (this._stageT <= 0) setOn(this.stageEl, false);
    }
    for (let i = this._toasts.length - 1; i >= 0; i--) {
      const t = this._toasts[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.toastsEl.removeChild(t.el);
        this._toasts.splice(i, 1);
      } else if (t.life < 0.4) {
        t.el.style.opacity = (t.life / 0.4).toFixed(2);
      }
    }
    if (this._hurtT > 0) {
      this._hurtT -= dt;
      if (this._hurtT <= 0) this.root.classList.remove('hb-hurt');
    }

    // score pops, projected from the world
    const cam = g.cam;
    const canProject = cam && typeof cam.worldToScreen === 'function';
    for (let i = 0; i < MAX_POPS; i++) {
      const pop = this._pops[i];
      if (!pop.on) continue;
      pop.age += dt;
      const k = pop.age / pop.life;
      if (k >= 1 || !canProject) {
        pop.on = false;
        pop.el.style.opacity = '0';
        continue;
      }
      this._v.x = pop.x;
      this._v.y = pop.y + k * 1.1;
      const sc = cam.worldToScreen(this._v, this._scr);
      const scale = k < 0.15 ? 0.6 + (k / 0.15) * 0.6 : 1.2 - Math.min(0.2, (k - 0.15) * 0.6);
      pop.el.style.transform = 'translate(' + sc.x.toFixed(1) + 'px,' + sc.y.toFixed(1) + 'px) translate(-50%,-50%) scale(' + scale.toFixed(2) + ')';
      pop.el.style.opacity = sc.visible ? (k > 0.65 ? (1 - k) / 0.35 : 1).toFixed(2) : '0';
    }
  }
}