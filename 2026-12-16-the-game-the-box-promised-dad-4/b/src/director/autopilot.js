// An expert at the controls. It knows the rules of the game and has no other privileges: all
// it produces is an Intent, exactly like the keyboard.
//
// setGoal(goal)   replaces the last one. Everything is optional:
//   x             where to go; Infinity = on and on to the right
//   pace          0..1, share of full speed
//   within        seconds in which x should be reached; overrides pace
//   style         'run'    keeps moving, shoots what is ahead
//                 'fight'  takes its time, turns round for machines behind him
//                 'stand'  holds the place and shoots
//                 'watch'  does nothing at all, facing the boss if there is one
//   climb         true: takes ladders on the way even if he could walk
//   holdSpecial   true: never uses the Back Crack
//   useSpecialAt  number of machines near him that justify it; 0 = now
// think(dt)       once per frame, returns the Intent (always the same object)
// status          'off' 'run' 'fight' 'climb' 'wait' 'boss' 'evade' 'clamped' 'special' 'watch'
//
// While the boss is awake it fights him, whatever the style, unless the style is 'watch'.

import { clamp } from '../core/math.js';
import { HERO } from '../data/tuning.js';
import { makeIntent } from '../systems/input.js';

const DEG = Math.PI / 180;
const LOOK = 6.2;                 // metres of road he reads ahead
const STRIDE = 0.3;
const TAKE_OFF = 0.75;            // distance to an edge at which he jumps
const JUMP_HEIGHT = 2.4;
const SIGHT = 11;
const JUMP_LATE = 0.21;           // seconds before something arrives
const SLIDE_LATE = 0.2;
const SLIDE_REST = HERO.slideTime + HERO.slideCooldown + 0.06;

const DEFAULT_GOAL = {
  x: Infinity, pace: 1, within: 0, style: 'run', climb: false, holdSpecial: false, useSpecialAt: 7,
};
const NONE = [];

export class Autopilot {
  constructor(ctx) {
    this.ctx = ctx;
    this.intent = makeIntent();
    this._probe = { x: 0, y: 0, w: 2.2, h: 1.6 };
    this._used = new Set();
    this.reset();
  }

  reset() {
    this.goal = { ...DEFAULT_GOAL };
    this.status = 'off';
    this._left = 0;
    this._jump = 0;
    this._hold = 0;
    this._slide = 0;
    this._slideRest = 0;
    this._turn = 0;
    this._turnRest = 0;
    this._turnSide = 1;
    this._wait = 0;
    this._ladder = null;
    this._ladderTime = 0;
    this._needLadder = false;
    this._markX = 0;
    this._stuck = 0;
    this._back = 0;
    this._shakeTime = 0;
    this._danceSide = -1;
    this._danceTime = 0;
    this._threats = NONE;
    this._used.clear();
  }

  setGoal(goal = {}) {
    this.goal = { ...DEFAULT_GOAL, ...goal };
    this._left = this.goal.within || 0;
    this._wait = 0;
    this._stuck = 0;
  }

  // ---------------------------------------------------------------- one thought
  think(dt) {
    const i = this.intent;
    i.x = 0;
    i.y = 0;
    i.jump = false;
    i.jumpHeld = false;
    i.fire = false;
    i.special = false;
    i.slide = false;
    i.aimY = 0;

    const { hero, physics, boss, enemies } = this.ctx;
    if (!hero || !physics || !hero.alive || hero.scripted) {
      this.status = 'off';
      return i;
    }
    this._hold = Math.max(0, this._hold - dt);
    this._slide = Math.max(0, this._slide - dt);
    this._slideRest = Math.max(0, this._slideRest - dt);
    this._turn = Math.max(0, this._turn - dt);
    this._turnRest = Math.max(0, this._turnRest - dt);
    this._back = Math.max(0, this._back - dt);
    this._threats = enemies ? enemies.threats(hero.x, hero.y + 0.8, SIGHT) : NONE;

    const { style } = this.goal;
    if (style === 'watch') {
      this.status = 'watch';
      if (boss && (boss.active || boss.isDefeated())) {
        const side = Math.sign(boss.x - hero.x) || 1;
        if (hero.facing !== side) i.x = side * 0.3;
      }
      return i;
    }
    if (hero.isSpecial) {
      this.status = 'special';
      return i;
    }
    if (hero.isClamped) {
      this._shakeOff(i, dt);
      return this._finish(i, hero, dt);
    }

    const fighting = !!boss && boss.active && !boss.isDefeated() && boss.state !== 'rise';
    this.status = style === 'run' ? 'run' : 'fight';
    let dir = this._heading(i, hero, dt);

    if (fighting) {
      this._fightBoss(i, hero, boss, dt);
      dir = Math.sign(i.x);
    } else {
      if (this._climb(i, hero, dir, dt)) {
        this._aim(i, hero, 0);
        return this._finish(i, hero, dt);
      }
      dir = Math.sign(i.x);
      this._readRoad(i, hero, dir, dt);
      this._aim(i, hero, dir);
      this._reachFor(hero, dir);
    }
    this._dodge(i, hero, dir);
    this._considerSpecial(i, hero);
    this._freeYourself(i, hero, dt);
    return this._finish(i, hero, dt);
  }

  // ---------------------------------------------------------------- muscles
  _askJump(hero, seconds = 0.34) {
    if (!hero.body.onGround || hero.isSliding || this._jump > 0) return false;
    this._jump = 0.16;
    this._hold = seconds;
    return true;
  }

  _askSlide(hero) {
    if (!hero.body.onGround || this._slideRest > 0 || hero.isSliding) return false;
    this._slide = 0.07;
    this._slideRest = SLIDE_REST;
    return true;
  }

  _finish(i, hero, dt) {
    if (this._jump > 0) {
      this._jump -= dt;
      if (hero.body.onGround) i.jump = true;
      else this._jump = 0;
    }
    i.jumpHeld = this._hold > 0;
    if (this._slide > 0) {
      i.slide = true;
      i.jump = false;
      if (i.x === 0) i.x = hero.facing;
    }
    i.x = clamp(i.x, -1, 1);
    return i;
  }

  // ---------------------------------------------------------------- where to
  _heading(i, hero, dt) {
    const { goal } = this;
    const { arsenal, boss } = this.ctx;
    let x = goal.x;
    let pace = goal.pace;

    // The milk comes before everything
    let milk = null;
    if (arsenal) {
      for (const item of arsenal.pickups) {
        if (item.type === 'milk' && Math.abs(item.x - hero.x) < 9) milk = item;
      }
    }
    if (milk && (!boss || !boss.active || !hero.hasMilk)) {
      x = milk.x;
      pace = 1;
    } else if (goal.style === 'stand') {
      return 0;
    }

    const gap = x - hero.x;
    const dir = Math.abs(gap) < 0.4 ? 0 : Math.sign(gap);
    if (this._left > 0 && !milk) {
      this._left = Math.max(0, this._left - dt);
      pace = clamp((Math.abs(gap) / Math.max(0.2, this._left) / HERO.runSpeed) * 1.18, 0.55, 1);
    }
    i.x = dir * pace;
    return dir;
  }

  // ---------------------------------------------------------------- the road ahead
  _isPit(ground, y) {
    const { physics } = this.ctx;
    return ground === null || ground === undefined || ground < y - 7 || ground <= physics.killY;
  }

  _readRoad(i, hero, dir, dt) {
    if (dir === 0) return;
    const { physics } = this.ctx;
    const { x, y } = hero;
    if (!hero.body.onGround) {
      // In the air there is no such thing as pacing oneself
      if (this._isPit(physics.groundAt(x + dir * 0.8, y + 0.2), y)) i.x = dir;
      return;
    }

    const wall = physics.raycast(x, y + 0.5, x + dir * LOOK, y + 0.5);
    const wallAt = wall && wall.nx ? Math.abs(wall.x - x) : Infinity;

    let edge = -1;
    let far = -1;
    for (let d = 0.2; d <= LOOK && d < wallAt - 0.05; d += STRIDE) {
      const sx = x + dir * d;
      let pit = this._isPit(physics.groundAt(sx, y + 0.45), y);
      if (edge < 0) {
        if (pit) edge = d;
      } else {
        // The other side may be higher
        if (pit) pit = this._isPit(physics.groundAt(sx, y + 2.15), y);
        if (!pit) {
          far = d;
          break;
        }
      }
    }

    if (edge >= 0) {
      const reachable = far > 0 || wallAt < edge + 4;
      if (edge < 2.2) i.x = dir;
      if (reachable && (far < 0 || far - edge < 3.9)) {
        this._wait = 0;
        if (edge < TAKE_OFF) this._askJump(hero, 0.5);
      } else if (edge < 1.1) {
        // Something is supposed to come and fetch him here
        this._wait += dt;
        this.status = 'wait';
        i.x = 0;
        if (this._wait > 2.2) {
          i.x = dir;
          if (edge < TAKE_OFF) {
            this._askJump(hero, 0.5);
            this._wait = 0;
          }
        }
        return;
      }
    }

    if (wallAt < 1.25) {
      const before = physics.groundAt(wall.x - dir * 0.1, y + 1.2);
      const top = physics.groundAt(wall.x + dir * 0.15, y + JUMP_HEIGHT);
      const solidTop = top === null || top === undefined ? Infinity : top;
      const stairs = before !== null && before !== undefined && solidTop - before <= HERO.stepUp + 0.02;
      if (!stairs) {
        if (solidTop - y <= JUMP_HEIGHT && solidTop > y + HERO.stepUp) {
          i.x = dir;
          if (wallAt < 1.1) this._askJump(hero, 0.5);
        } else {
          this._needLadder = true;
        }
      }
    }
    this._mindHazards(i, hero, dir, dt);
  }

  _mindHazards(i, hero, dir, dt) {
    const { physics } = this.ctx;
    const probe = this._probe;
    probe.x = hero.x + dir * 1.35;
    probe.y = hero.y + 0.02;
    const found = physics.hazardsAt(probe);
    if (!found || !found.length) {
      if (this.status !== 'wait') this._wait = 0;
      return;
    }
    const hazard = found[0].hazard || found[0];
    if (!Number.isFinite(hazard.x) || !Number.isFinite(hazard.y)) return;
    const near = dir > 0 ? hazard.x - hero.x : hero.x - (hazard.x + (hazard.w || 0));
    if (near < 0.1) {
      i.x = dir;                  // already in it: the way out is forwards
      return;
    }
    const bottom = hazard.y - hero.y;
    const top = bottom + (hazard.h || 1);
    if (top < 1.5 && (hazard.w || 0) < 3) {
      if (near < 0.9) this._askJump(hero, 0.45);
    } else if (bottom > HERO.slideHeight) {
      if (near < 1.2) this._askSlide(hero);
    } else if (near < 1.5) {
      this._wait += dt;
      if (this._wait < 1.7) {
        this.status = 'wait';
        i.x = 0;
      }
    }
  }

  // ---------------------------------------------------------------- ladders
  _climb(i, hero, dir, dt) {
    const { physics } = this.ctx;
    const { x, y } = hero;
    if (!this._ladder) {
      if (!this.goal.climb && !this._needLadder) return false;
      if (!hero.body.onGround) return false;
      const way = dir || 1;
      let nearest = this._needLadder ? 12 : 7;
      for (const ladder of physics.ladders) {
        if (this._used.has(ladder) || Math.abs(ladder.y0 - y) > 1.1 || ladder.y1 - y < 1.6) continue;
        const ahead = (ladder.x - x) * way;
        if (ahead < (this._needLadder ? -9 : -0.4)) continue;
        if (Math.abs(ahead) < nearest) {
          nearest = Math.abs(ahead);
          this._ladder = ladder;
        }
      }
      if (!this._ladder) return false;
      this._ladderTime = 0;
      this._needLadder = false;
    }

    const ladder = this._ladder;
    this._ladderTime += dt;
    const top = y >= ladder.y1 - 0.06;
    if (top || this._ladderTime > 9) {
      this._used.add(ladder);
      this._ladder = null;
      i.x = (dir || 1) * 0.9;
      if (!hero.body.onGround) i.y = 1;
      return false;
    }
    const dx = ladder.x - x;
    const onIt = y > ladder.y0 + 0.35 && Math.abs(dx) < HERO.ladderReach;
    if (!onIt && Math.abs(dx) > 1.5) {
      i.x = Math.sign(dx);
      return false;
    }
    if (!onIt && Math.abs(dx) > 0.2) {
      i.x = Math.sign(dx) * clamp(Math.abs(dx) * 1.2, 0.3, 0.9);
      return true;
    }
    i.x = 0;
    i.y = 1;
    this.status = 'climb';
    return true;
  }

  // ---------------------------------------------------------------- shooting
  _muzzleY(hero) {
    return hero.y + (hero.isSliding ? HERO.slideMuzzleHeight : HERO.muzzleHeight);
  }

  _aim(i, hero, dir) {
    const face = hero.facing || 1;
    const muzzle = this._muzzleY(hero);
    let best = null;
    let bestScore = Infinity;
    for (const t of this._threats) {
      const dx = t.x - hero.x;
      const ahead = Math.sign(dx) === face;
      const centre = t.y + t.h * 0.55;
      const angle = Math.atan2(centre - muzzle, Math.max(0.3, Math.abs(dx) - HERO.muzzleForward)) / DEG;
      if (angle > 62 || angle < -50) continue;
      const low = t.y + t.h + 0.1 < muzzle;
      let score = t.distance + (ahead ? 0 : 4.5) + (low ? 2.5 : 0);
      if (t.guarded && ahead) score += 4;
      if (t.eta < 1) score -= 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = { t, dx, ahead, angle, low };
      }
    }

    if (!best) {
      this._shootProps(i, hero, face, muzzle);
      return;
    }
    const { t, dx, ahead, angle, low } = best;
    i.aimY = clamp(angle / HERO.aimUpAngle, 0, 1);

    if (ahead) {
      i.fire = true;
      if (dir === 0 || this.status === 'climb') return;
      // Small machines are below the barrel. So he goes down to their level.
      if (low && t.distance > 2 && t.distance < 5.6 && Math.sign(dx) === dir && this._roadClear(hero, dir, 5)) this._askSlide(hero);
      if (this.goal.style === 'fight' && !low && !t.slideUnder) {
        if (t.distance < 1.9) i.x = 0;
        else if (t.distance < 3.4) i.x *= 0.45;
      }
      return;
    }

    const worthIt = this.goal.style !== 'run' || t.type === 'bailiff';
    if (worthIt && this._turn <= 0 && this._turnRest <= 0 && hero.body.onGround && t.distance < 7.5) {
      this._turn = this.goal.style === 'run' ? 0.42 : 0.7;
      this._turnRest = this.goal.style === 'run' ? 2.2 : 1.3;
      this._turnSide = Math.sign(dx) || 1;
    }
    if (this._turn > 0 && this.status !== 'climb') {
      i.x = this._turnSide * 0.25;
      i.fire = face === this._turnSide;
    }
  }

  _shootProps(i, hero, face, muzzle) {
    const { stages } = this.ctx;
    if (!stages || !stages.destructibles) return;
    for (const d of stages.destructibles) {
      if (!d.alive) continue;
      const ahead = (d.x - hero.x) * face;
      if (ahead < 0.8 || ahead > 8) continue;
      const angle = Math.atan2(d.y + d.h * 0.5 - muzzle, ahead) / DEG;
      if (angle > 50 || d.y + d.h + 0.1 < muzzle) continue;
      i.fire = true;
      i.aimY = clamp(angle / HERO.aimUpAngle, 0, 1);
      return;
    }
  }

  _roadClear(hero, dir, metres) {
    const { physics } = this.ctx;
    for (let d = 0.6; d <= metres; d += 0.6) {
      if (this._isPit(physics.groundAt(hero.x + dir * d, hero.y + 0.45), hero.y)) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- staying alive
  _dodge(i, hero, dir) {
    const { arsenal } = this.ctx;
    const b = hero.body;
    if (!b.onGround) return;

    if (arsenal) {
      for (const shot of arsenal.enemyShots) {
        if (shot.spent || shot.kind === 'beam') continue;
        const dx = hero.x - shot.x;
        const closing = shot.vx - b.vx;
        if (Math.abs(closing) < 1.2) {
          // From straight above: be somewhere else
          const fall = shot.vy < -2 ? (shot.y - hero.y - 1) / -shot.vy : Infinity;
          if (Math.abs(dx) < 0.8 && fall > 0 && fall < 0.5) i.x = dir || Math.sign(dx) || hero.facing;
          continue;
        }
        const t = (dx - Math.sign(dx) * 0.42) / closing;
        if (t < 0 || t > 0.3) continue;
        const y = shot.kind === 'wave' ? shot.y + 0.2 : shot.y + shot.vy * t - 0.5 * (shot.gravity || 0) * t * t;
        const height = y - hero.y;
        if (height > 1.85 || height < -0.4) continue;
        this._evade(hero, height, t);
      }
    }

    for (const threat of this._threats) {
      const { beam } = threat;
      if (beam) {
        if (threat.eta > 0.2 || Math.abs(beam.dx) < 0.05 || (hero.x - beam.x) * beam.dx < 0) continue;
        const height = beam.y + (beam.dy / beam.dx) * (hero.x - beam.x) - hero.y;
        if (height > -0.2 && height < 1.8) this._evade(hero, height, threat.eta);
        continue;
      }
      if (!threat.contact) continue;
      const dx = threat.x - hero.x;
      const side = Math.sign(dx) || 1;
      if (threat.slideUnder) {
        // The gentleman with the door: between his legs
        if (dir === side && Math.abs(dx) > 1 && Math.abs(dx) < 2.8 && Math.abs(threat.y - hero.y) < 0.6) {
          if (this._askSlide(hero)) this.status = 'evade';
          else if (this._slideRest > 0 && !hero.isSliding) i.x = 0;
        }
        continue;
      }
      const closing = (b.vx - threat.vx) * side;
      const gap = Math.abs(dx) - (threat.w + b.w) / 2;
      if (closing < 0.3 || gap < -0.25) continue;
      const t = gap / closing;
      if (t > 0.27) continue;
      const low = threat.y - hero.y;
      if (low > 1.75 || low + threat.h < -0.1) continue;
      this._evade(hero, low > 0.85 ? 1.2 : 0.4, t);
    }
  }

  _evade(hero, height, t) {
    if (height > HERO.slideHeight + 0.06) {
      if (t < SLIDE_LATE && this._askSlide(hero)) this.status = 'evade';
    } else if (t < JUMP_LATE && this._askJump(hero, 0.34)) {
      this.status = 'evade';
    }
  }

  _shakeOff(i, dt) {
    this.status = 'clamped';
    this._shakeTime += dt;
    const beat = Math.floor(this._shakeTime / 0.11);
    i.x = beat % 2 ? 1 : -1;
    if (beat % 4 === 3) {
      this._jump = 0.05;
      this._hold = 0.1;
    }
  }

  // ---------------------------------------------------------------- what he can use
  _reachFor(hero, dir) {
    const { arsenal } = this.ctx;
    if (!arsenal || !hero.body.onGround || dir === 0) return;
    for (const item of arsenal.pickups) {
      const ahead = (item.x - hero.x) * dir;
      const up = item.y - hero.y;
      if (ahead > 0.5 && ahead < 2.1 && up > 1.4 && up < 3.2) {
        this._askJump(hero, 0.45);
        return;
      }
    }
  }

  _considerSpecial(i, hero) {
    const { goal } = this;
    if (goal.holdSpecial || !hero.specialReady) return;
    if (goal.useSpecialAt > 0) {
      let near = 0;
      for (const t of this._threats) if (t.distance < 8.5) near++;
      if (near < goal.useSpecialAt) return;
    }
    i.x = 0;
    this._jump = 0;
    this._slide = 0;
    if (!hero.body.onGround || hero.isSliding) return;
    i.special = true;
    this.status = 'special';
  }

  // ---------------------------------------------------------------- the final instalment
  _fightBoss(i, hero, boss, dt) {
    const { physics } = this.ctx;
    this.status = 'boss';
    const muzzle = this._muzzleY(hero);
    const { minX, maxX } = physics.bounds;
    const low = Number.isFinite(minX) ? minX + 1 : boss.x - 9;
    const high = Number.isFinite(maxX) ? maxX - 1 : boss.x + 9;

    // The softest part that can be hit
    let box = null;
    let score = -Infinity;
    for (const b of boss.hitBoxes) {
      if (!b.active || b.part === 'face') continue;
      const value = (b.part === 'core' ? 10 : 0) + (b.weak ? 5 : 0) + (b.part === 'dome' ? 1 : 0) - Math.abs(b.x - hero.x) * 0.1;
      if (value > score) {
        score = value;
        box = b;
      }
    }
    const aimX = box ? box.x : boss.x;
    const aimY = box ? box.y + box.h * 0.5 : hero.y + 4;

    // From one side to the other, as the fight allows
    this._danceTime += dt;
    if (this._danceTime > 2.3 && hero.body.onGround && !(box && box.part === 'core')) {
      this._danceTime = 0;
      this._danceSide = -this._danceSide;
    }
    const away = clamp((aimY - muzzle) / Math.tan(48 * DEG), 2.2, 5.5);
    let place = aimX + this._danceSide * away;
    if (place < low || place > high) {
      this._danceSide = -this._danceSide;
      place = clamp(aimX + this._danceSide * away, low, high);
    }
    const gap = place - hero.x;
    const towards = Math.sign(aimX - hero.x) || 1;
    if (this.goal.style !== 'stand' && Math.abs(gap) > 0.55) i.x = Math.sign(gap);
    else if (hero.facing !== towards) i.x = towards * 0.28;

    for (const zone of boss.dangerZones()) {
      if (zone.advice === 'leave') {
        const reach = zone.w / 2 + 0.75;
        if (Math.abs(hero.x - zone.x) >= reach) {
          if (Math.sign(zone.x - hero.x) === Math.sign(i.x) && Math.abs(hero.x - zone.x) < reach + 1.6) {
            i.x = hero.facing !== towards ? towards * 0.15 : 0;
          }
          continue;
        }
        let side = Math.sign(hero.x - zone.x) || -this._danceSide;
        if (hero.x + side * 2.6 < low || hero.x + side * 2.6 > high) side = -side;
        i.x = side;
        this.status = 'evade';
        if (zone.eta < 0.32 && hero.facing === side) this._askSlide(hero);
      } else if (zone.advice === 'jump') {
        if (zone.eta < 0.2) this._askJump(hero, 0.4);
      } else if (zone.advice === 'slide') {
        if (zone.eta < 0.17) this._askSlide(hero);
        else if (zone.eta < 0.6) this._slideRest = Math.min(this._slideRest, 0.1);
      } else if (zone.advice === 'away' && Math.abs(hero.x - zone.x) < 3.4) {
        const side = Math.sign(hero.x - zone.x) || 1;
        // Two steps away, one look back
        const beat = this._danceTime % 0.62;
        i.x = beat < 0.42 ? side : towards * 0.25;
      }
    }

    if (box) {
      const angle = Math.atan2(aimY - muzzle, Math.max(0.2, Math.abs(aimX - hero.x) - HERO.muzzleForward)) / DEG;
      i.aimY = clamp(angle / HERO.aimUpAngle, 0, 1);
    }
    i.fire = hero.facing === towards || Math.abs(aimX - hero.x) < 1.5;

    // Rockets in front of him first
    const { arsenal } = this.ctx;
    if (!arsenal) return;
    for (const shot of arsenal.enemyShots) {
      if (shot.kind !== 'rocket' || shot.spent) continue;
      const dx = (shot.x - hero.x) * hero.facing;
      if (dx < 0.8 || dx > 5) continue;
      const angle = Math.atan2(shot.y - muzzle, dx - HERO.muzzleForward) / DEG;
      if (angle < -8 || angle > 56) continue;
      i.aimY = clamp(angle / HERO.aimUpAngle, 0, 1);
      i.fire = true;
      break;
    }
  }

  // ---------------------------------------------------------------- when nothing helps
  _freeYourself(i, hero, dt) {
    if (this._back > 0) {
      i.x = -(Math.sign(this.goal.x - hero.x) || 1);
      return;
    }
    const wants = Math.abs(i.x) > 0.35 && this.status !== 'wait' && this._turn <= 0;
    if (!wants || Math.abs(hero.x - this._markX) > 0.6) {
      this._markX = hero.x;
      this._stuck = 0;
      return;
    }
    const before = this._stuck;
    this._stuck += dt;
    const passed = (at) => before < at && this._stuck >= at;
    if (passed(0.5) || passed(1.2)) this._askJump(hero, 0.5);
    if (passed(1.8)) this._needLadder = true;
    if (passed(2.4)) {
      this._back = 0.5;
      this._used.clear();
    }
    if (this._stuck > 3) this._stuck = 0;
  }
}