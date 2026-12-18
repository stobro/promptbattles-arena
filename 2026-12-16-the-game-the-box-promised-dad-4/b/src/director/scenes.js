// The three sets where nobody shoots: the painting, the tailgate at six, the front step.
//
// buildTitle()          at once, so that there is a picture in the first frame
// buildAsync(name)      'title' | 'morning' | 'home', in slices between frames; repeatable
// isReady(name)
// enter(name)           clears the field, puts up the set, takes over Len. False if not built.
// leave()               takes the set down and gives Len back in working order
// update(dt, realDt, sceneTime)   sceneTime = real seconds since the set went up
// heroAnchor            where Len is, at floor level
// current               name of the set, or null
//
// The acting runs on sceneTime; MORNING tells the director when to cut.
// Event: 'sceneEnter' { name }

import * as THREE from 'three';
import { Rng, TAU, clamp, lerp, ease } from '../core/math.js';
import { PARTICLE_TYPES } from '../effects/particles.js';
import {
  bevelBox, lathe, superEllipsoid, place, projectUV, mesh,
} from '../render/geometry.js';
import { createEnemyModel } from '../entities/enemy-models.js';
import { ArchitectureKit } from '../world/architecture.js';
import { PropKit, updateProps } from '../world/props.js';

export const MORNING = Object.freeze({ face: 1.5, getUp: 3, clock: 3.95, helmet: 4.65, go: 5.3 });

const CLOCK_X = 7.4;              // where the time clock stands, seen from the van
const GO_X = 9.2;
const GO_SPEED = 6.6;
const HALF_PI = Math.PI / 2;

const hasParticle = (name) => (Array.isArray(PARTICLE_TYPES) ? PARTICLE_TYPES.includes(name) : !!PARTICLE_TYPES && name in PARTICLE_TYPES);

// A point may be a Vector3, a plain object or a list.
function point(value, x, y, z) {
  if (Array.isArray(value)) return new THREE.Vector3(value[0] ?? x, value[1] ?? y, value[2] ?? z);
  if (value && Number.isFinite(value.x)) return new THREE.Vector3(value.x, value.y ?? y, value.z ?? z);
  if (Number.isFinite(value)) return new THREE.Vector3(x, value, z);
  return new THREE.Vector3(x, y, z);
}

export class Scenes {
  constructor(ctx) {
    this.ctx = ctx;
    this.current = null;
    this.heroAnchor = new THREE.Vector3();
    this._sets = new Map();
    this._building = new Map();
    this._done = new Set();
    this._streams = [];
    this._rng = new Rng(600);
    this._box = new THREE.Box3();
    this._v = new THREE.Vector3();
    this._helmetRest = null;
    this._blastIn = 0;
    this._blast = 0;
  }

  isReady(name) {
    return this._sets.has(name);
  }

  // ---------------------------------------------------------------- building tools
  _kits() {
    const { ctx } = this;
    const textures = ctx.textures || ctx.mats.textures;
    if (!ctx.arch) ctx.arch = new ArchitectureKit(ctx.mats, new Rng(1987));
    if (!ctx.props) ctx.props = new PropKit(ctx.mats, textures, new Rng(1986));
    return { arch: ctx.arch, props: ctx.props, mats: ctx.mats, textures };
  }

  _put(parent, object, x, y, z, { ry = 0, s = 1, shadow = z > -9 } = {}) {
    object.position.set(x, y, z);
    object.rotation.y = ry;
    object.scale.multiplyScalar(s);
    if (!shadow) {
      object.traverse((item) => {
        if (item.isMesh) item.castShadow = false;
      });
    }
    parent.add(object);
    return object;
  }

  // Brings a building to a wanted height, whatever the kit thinks is large.
  _fit(object, height) {
    const bounds = object.userData.bounds || this._box.setFromObject(object);
    const size = bounds.max.y - bounds.min.y;
    if (size > 0.01) object.scale.multiplyScalar(height / size);
    return object;
  }

  // Puts something down so that its lowest point touches y.
  _rest(parent, object, x, y, z, ry = 0) {
    object.position.set(0, 0, 0);
    object.rotation.set(0, ry, 0);
    object.updateMatrixWorld(true);
    this._box.setFromObject(object);
    const low = this._box.isEmpty() ? 0 : this._box.min.y;
    object.position.set(x, y - low, z);
    parent.add(object);
    return object;
  }

  // Wraps an object so that a fist closes round its middle.
  _handle(object, share = 0.5) {
    const bounds = object.userData.bounds;
    const holder = new THREE.Group();
    if (bounds) object.position.y = -lerp(bounds.min.y, bounds.max.y, share);
    holder.add(object);
    return holder;
  }

  _slab(parent, material, w, d, x, z, tile, y = 0) {
    const geometry = projectUV(bevelBox(w, 0.5, d, 0.04, 2), tile);
    const floor = mesh(geometry, this.ctx.mats.get(material), { cast: false, receive: true });
    floor.position.set(x, y - 0.25, z);
    parent.add(floor);
    return floor;
  }

  _block(parent, material, w, h, d, x, y, z, { r = 0.04, tile = 3, cast = true } = {}) {
    const part = mesh(projectUV(bevelBox(w, h, d, r, 2), tile), this.ctx.mats.get(material), { cast, receive: true });
    part.position.set(x, y, z);
    parent.add(part);
    return part;
  }

  _helmetCopy() {
    const { helmet } = this.ctx.hero.model.face;
    if (!this._helmetRest) this._helmetRest = helmet.position.clone();
    const copy = helmet.clone(true);
    copy.visible = true;
    return copy;
  }

  _newSet(name) {
    const group = new THREE.Group();
    group.name = `set.${name}`;
    group.visible = false;
    return { name, group };
  }

  _keep(set) {
    this.ctx.scene.add(set.group);
    this._sets.set(set.name, set);
    return set;
  }

  // ---------------------------------------------------------------- the painting
  buildTitle() {
    if (this._sets.has('title')) return;
    const { arch, props, mats, textures } = this._kits();
    const set = this._newSet('title');
    const g = set.group;

    // He stands on a round violet terrace; the neon grid begins where it ends
    const terrace = projectUV(lathe([[2.75, -0.34], [2.86, -0.2], [2.86, -0.06], [2.78, 0], [0, 0]], 72), 5);
    const floor = mesh(terrace, mats.get('citadelFloor'), { cast: false, receive: true });
    floor.position.z = -0.35;
    g.add(floor);
    const rim = mesh(new THREE.TorusGeometry(2.87, 0.028, 8, 96).rotateX(HALF_PI), mats.get('neonBlue'), { cast: false, receive: false });
    rim.position.set(0, -0.09, -0.35);
    g.add(rim);

    // Mustard domes on the ground, as close as in the picture
    for (const [x, z, r] of [[2.35, -2.5, 1.25], [-2.5, -3.5, 1], [-4.9, -6.2, 1.5], [0.6, -8.5, 1.1], [-2.9, 0.5, 0.85], [5.6, -7.2, 1.5], [-9, -13, 2.2], [8.5, -15, 2.2]]) {
      this._put(g, arch.domePad(r), x, -0.06, z, { shadow: z > -7 });
    }

    // Palms to the left, one on the right to close the frame
    for (const [x, z, h, ry] of [[-4.7, -8.5, 4.1, 0.4], [-3.5, -10.5, 4.7, 2], [-6.3, -11.5, 5, 3.4], [4.9, -10.5, 4.2, 1.1], [-12, -24, 6.4, 0.7], [-9.4, -26, 7, 2.6], [12.5, -25, 6.2, 4]]) {
      this._put(g, props.palm(h), x, -0.06, z, { ry, shadow: z > -9 });
    }

    // The citadel, over his shoulder
    this._put(g, this._fit(arch.citadel(1), 16.5), 8, -0.1, -66, { ry: -0.25 });

    // Town
    this._put(g, arch.steppedTower(5, 9, 4), -15, -0.06, -42, { ry: 0.4 });
    this._put(g, arch.steppedTower(4, 6.5, 3), -8.5, -0.06, -38, { ry: -0.3 });
    this._put(g, arch.steppedTower(5, 10, 4), 25, -0.06, -58, { ry: 0.2 });
    this._put(g, arch.steppedTower(6, 11, 5), -27, -0.06, -60, { ry: 0.1 });
    this._put(g, arch.dome(3), -4.5, -0.06, -45);
    this._put(g, arch.dome(2.2), 13.5, -0.06, -38);
    this._put(g, arch.dome(4), 19.5, -0.06, -50);
    this._put(g, arch.greenhouse(1.7), -0.6, -0.06, -33);
    this._put(g, arch.arcade(11, 3.4), 16.5, -0.06, -33, { ry: -0.3 });
    this._put(g, arch.turret(1.4), 6.6, -0.06, -27, { ry: -0.5 });
    this._put(g, arch.turret(1.4), -6.2, -0.06, -28, { ry: 0.5 });
    this._put(g, arch.tank(1.4, 2.4), -11.4, -0.06, -33);
    this._put(g, arch.antenna(6), -18.5, -0.06, -44);
    this._put(g, arch.antenna(5), 21.5, -0.06, -44);

    // The golden top from the middle distance. It has come about an invoice.
    set.reminders = [[-1.75, 0.35, -6.6, 1, 0.3], [4.2, 1.5, -13, 1.1, 5], [-6.4, 2.6, -19, 1.2, 9]].map(([x, y, z, s, seed]) => {
      const model = createEnemyModel('reminder', mats, textures);
      model.reset(x > 0 ? -1 : 1, seed);
      model.root.scale.setScalar(s);
      model.root.position.set(x, y, z);
      g.add(model.root);
      return { model, x, y, seed, facing: x > 0 ? -1 : 1 };
    });
    this._keep(set);
  }

  // ---------------------------------------------------------------- 06:00
  * _buildMorning(set) {
    const { arch, props } = this._kits();
    const g = set.group;
    this._slab(g, 'pavement', 92, 46, 4, -14, 3.2);
    yield;

    // Van and tailgate, turned a little towards us
    const van = props.van();
    const seat = point(van.userData.seat, 2.2, 0.62, 0);
    const pivot = new THREE.Group();
    pivot.rotation.y = -0.4;
    van.position.set(-seat.x, 0, -seat.z);
    pivot.add(van);
    g.add(pivot);
    set.seat = seat.y;
    set.tailgateHelmet = this._rest(pivot, this._helmetCopy(), -0.12, seat.y, 0.5, -0.5);
    yield;

    // The time clock. It has never been wrong in his favour.
    const turn = -0.15;
    const clock = props.timeClock();
    const fx = Math.cos(turn);
    const fz = -Math.sin(turn);
    this._put(g, clock, CLOCK_X + fx * 0.62, 0, fz * 0.62, { ry: Math.atan2(-fx, -fz) });
    set.clockTurn = turn;
    const top = clock.userData.bounds ? clock.userData.bounds.max.y : 1.5;
    set.clockHelmet = this._rest(g, this._helmetCopy(), CLOCK_X + fx * 0.66, top, fz * 0.66, -0.7);
    yield;

    // Depot 3
    this._put(g, arch.arcade(17, 4.3), 3.5, 0, -8.5);
    yield;
    this._put(g, arch.dome(4.2), -8, 0, -15);
    this._put(g, arch.dome(5.4), 10, 0, -19);
    yield;
    this._put(g, arch.steppedTower(6, 12, 4), 0.5, 0, -25, { ry: 0.3 });
    this._put(g, arch.steppedTower(6, 15, 5), 21, 0, -31, { ry: -0.2 });
    this._put(g, arch.steppedTower(7, 13, 5), -19, 0, -32, { ry: 0.15 });
    yield;
    this._put(g, arch.coolingTower(3.4, 10), -28, 0, -27);
    this._put(g, arch.tank(1.7, 3), 14.5, 0, -8);
    yield;
    for (const [x, z, h, ry] of [[-6.5, -5.5, 5.2, 0.4], [5.1, -5.6, 5.8, 2.2], [12.4, -4.6, 5, 1], [18, -9, 6.4, 3], [-13, -9, 6, 5]]) {
      this._put(g, props.palm(h), x, 0, z, { ry });
    }
    yield;
    this._put(g, props.lamp(4), 3.2, 0, -3.4);
    this._put(g, props.lamp(4), 11, 0, -3.4);
    this._put(g, props.sign('DEPOT 3'), 5.7, 0, -4.2, { ry: -0.1 });
    this._put(g, props.railing(6), 15, 0, -2.6);
    this._put(g, props.bicycle(), 2.4, 0, -4.6, { ry: 0.3 });
    set.coffee = this._handle(props.thermos(), 0.45);
  }

  // ---------------------------------------------------------------- 17:58
  * _buildHome(set) {
    const { arch, props, mats } = this._kits();
    const g = set.group;
    this._slab(g, 'pavement', 80, 44, 4, -12, 3.2);
    yield;

    const house = new THREE.Group();
    const step = props.frontStep();
    const seat = point(step.userData.seat, 0, 0.42, 0.5);
    const door = point(step.userData.door, 0, 0.42, -0.4);
    const bounds = step.userData.bounds || new THREE.Box3().setFromObject(step);
    house.position.set(-seat.x, 0, -seat.z);
    house.add(step);
    g.add(house);
    set.seat = seat.y;
    yield;

    // The house round the door: 14 Alder Row, 23 years to go
    const front = bounds.min.z + 0.04;
    const left = bounds.min.x - 6.5;
    const windowX = bounds.max.x + 0.95;
    const right = windowX + 1.15;
    const middle = (left + right) / 2;
    const width = right - left;
    const height = Math.max(3.5, bounds.max.y + 0.35);
    this._block(house, 'plaster', width, height, 3.2, middle, height / 2, front - 1.6, { r: 0.1, tile: 4 });
    this._block(house, 'plasterViolet', width + 0.12, 0.32, 3.3, middle, 0.16, front - 1.6, { r: 0.05, tile: 3 });
    this._block(house, 'plasterGold', width + 0.5, 0.24, 3.7, middle, height + 0.1, front - 1.55, { r: 0.09, tile: 3 });
    const roof = arch.dome(1.7);
    this._put(house, roof, middle + 0.8, height + 0.2, front - 1.9);
    yield;

    // Two windows with the light on, and somebody at one of them
    const glow = mats.neon('#ffc474', 1.15);
    for (const [x, w] of [[windowX, 1.15], [bounds.min.x - 1.5, 1.4]]) {
      const pane = mesh(bevelBox(w, 1.05, 0.03, 0.01, 1), glow, { cast: false, receive: false });
      pane.position.set(x, 1.72, front + 0.012);
      house.add(pane);
      this._block(house, 'wood', w + 0.2, 0.09, 0.16, x, 2.29, front + 0.05, { r: 0.02, tile: 0.8 });
      this._block(house, 'wood', w + 0.3, 0.09, 0.26, x, 1.15, front + 0.09, { r: 0.02, tile: 0.8 });
      for (const side of [-1, 0, 1]) {
        this._block(house, 'wood', side ? 0.09 : 0.045, 1.1, 0.1, x + (side * (w + 0.08)) / 2, 1.72, front + 0.045, { r: 0.015, tile: 0.8 });
      }
      this._block(house, 'wood', w, 0.04, 0.07, x, 1.86, front + 0.04, { r: 0.01, tile: 0.8 });
    }
    set.children = [[-0.3, 1.36, 1], [0.27, 1.27, 0.88]].map(([x, y, s], i) => {
      const child = new THREE.Group();
      const dark = mats.get('rubber');
      child.add(mesh(place(superEllipsoid(0.115, 0.135, 0.03, 1, 1, 20), { p: [0, 0.14, 0] }), dark, { cast: false, receive: false }));
      child.add(mesh(place(superEllipsoid(0.19, 0.13, 0.03, 0.8, 1, 20), { p: [0, -0.06, 0] }), dark, { cast: false, receive: false }));
      if (i === 0) {
        // Pia has tied her own hair today
        for (const side of [-1, 1]) {
          child.add(mesh(place(superEllipsoid(0.045, 0.07, 0.025, 1, 1, 12), { p: [side * 0.14, 0.19, 0], r: [0, 0, -side * 0.6] }), dark, { cast: false, receive: false }));
        }
      }
      child.scale.setScalar(s);
      child.position.set(windowX + x, y, front + 0.05);
      house.add(child);
      return { child, y };
    });
    yield;

    // What lies about in front of a family
    this._put(house, props.kidsBoots(), door.x + 0.66, door.y, door.z + 0.3, { ry: 0.35 });
    this._put(house, props.bicycle(), windowX + 0.35, 0, front + 0.5, { ry: 0.12 });
    set.stepHelmet = this._rest(g, this._helmetCopy(), -0.56, seat.y, -0.02, -1.9);
    set.milk = this._handle(props.milkCarton(), 0.4);
    yield;

    // The street, and behind it a city that is still there
    this._put(g, props.lamp(3.8), right - seat.x + 1.3, 0, 0.6);
    this._put(g, props.palm(5), right - seat.x + 2.6, 0, -2.8, { ry: 0.8 });
    this._put(g, props.palm(6), right - seat.x + 5.4, 0, -7, { ry: 2.4 });
    this._put(g, props.palm(5.5), -10.5, 0, -3, { ry: 4 });
    yield;
    this._put(g, arch.dome(3.2), 11, 0, -14);
    this._put(g, arch.dome(2.6), 18, 0, -17);
    this._put(g, arch.arcade(9, 3), 24, 0, -24, { ry: -0.3 });
    yield;
    this._put(g, arch.steppedTower(5, 10, 4), 20, 0, -38, { ry: 0.3 });
    this._put(g, arch.steppedTower(5, 12, 4), 34, 0, -46, { ry: -0.2 });
    this._put(g, arch.steppedTower(5, 9, 4), -20, 0, -36, { ry: 0.2 });
    yield;
    this._put(g, this._fit(arch.citadel(1, { detail: 'far' }), 17), 33, 0, -84, { ry: 0.2 });
  }

  buildAsync(name) {
    if (this._sets.has(name)) return Promise.resolve();
    if (name === 'title') {
      this.buildTitle();
      return Promise.resolve();
    }
    let work = this._building.get(name);
    if (!work) {
      work = this._construct(name);
      this._building.set(name, work);
    }
    return work;
  }

  async _construct(name) {
    const builders = { morning: '_buildMorning', home: '_buildHome' };
    if (!builders[name]) throw new Error(`Scenes: no set called "${name}"`);
    const set = this._newSet(name);
    const steps = this[builders[name]](set);
    while (!steps.next().done) await new Promise((resolve) => setTimeout(resolve, 0));
    this.ctx.scene.add(set.group);
    const { pipeline } = this.ctx;
    if (pipeline) {
      set.group.visible = true;
      const compiled = pipeline.precompile(set.group);
      set.group.visible = false;
      try {
        await compiled;
      } catch (error) {
        console.warn(`Scenes: "${name}" will compile when it is shown.`, error);
      }
    }
    this._sets.set(name, set);
  }

  // ---------------------------------------------------------------- putting up, taking down
  enter(name) {
    if (name === 'title') this.buildTitle();
    const set = this._sets.get(name);
    if (!set) return false;
    this._takeDown();

    const { stages, enemies, arsenal, boss, particles, fx, pipeline, sky, hero, bus } = this.ctx;
    if (boss) boss.reset();
    if (enemies) enemies.clear();
    if (arsenal) arsenal.clear();
    if (stages && stages.current) stages.leave();
    if (fx) fx.clear();
    if (particles) particles.clear();
    const theme = name === 'morning' ? 'promenade' : name;
    if (pipeline) pipeline.setTheme(theme, { instant: true });
    if (sky) sky.setTheme(theme);

    this.current = name;
    this._done.clear();
    this._blastIn = 0.25;
    this._blast = 0;
    set.group.visible = true;

    hero.setScripted(true);
    hero.animator.autoTurn = false;
    hero.animator.setState({ mode: 'scripted', vx: 0, vy: 0, onGround: true, facing: 1, firing: false, phone: false });
    const { model } = hero;
    model.root.visible = true;
    model.setFlash(0);
    model.face.lookAt(null);
    if (name === 'title') this._openTitle(hero);
    else if (name === 'morning') this._openMorning(hero, set);
    else this._openHome(hero, set);
    model.root.updateMatrixWorld(true);
    if (bus) bus.emit('sceneEnter', { name });
    return true;
  }

  _takeDown() {
    for (const stream of this._streams) stream.stop();
    this._streams.length = 0;
    for (const set of this._sets.values()) set.group.visible = false;
    const { hero } = this.ctx;
    if (!this.current || !hero) return;
    const { model } = hero;
    model.setHeld(null, 'R');
    model.setPistolVisible(true);
    model.face.setHelmet(true);
    if (this._helmetRest) model.face.helmet.position.copy(this._helmetRest);
    model.face.lookAt(null);
    hero.animator.autoTurn = true;
  }

  leave() {
    if (!this.current) return;
    this._takeDown();
    this.current = null;
    this.ctx.hero.setScripted(false);
  }

  _stand(hero, x, z, turn) {
    const { root } = hero.model;
    root.position.set(x, 0, z);
    root.rotation.set(0, turn, 0);
    this.heroAnchor.set(x, 0, z);
  }

  _stream(type, options) {
    const { particles } = this.ctx;
    if (!particles || !hasParticle(type)) return;
    const stream = particles.stream(type, options);
    if (stream) this._streams.push(stream);
  }

  _sound(name, options) {
    if (this.ctx.audio) this.ctx.audio.sfx(name, options);
  }

  // True once, as soon as the moment has come.
  _cue(key, t, at) {
    if (t < at || this._done.has(key)) return false;
    this._done.add(key);
    return true;
  }

  // ---------------------------------------------------------------- acting: title
  _openTitle(hero) {
    const { model } = hero;
    this._stand(hero, 0, 0, -HALF_PI + 0.3);
    model.setPistolVisible(true);
    model.face.setHelmet(true);
    model.face.setExpression('worried', 0);
    hero.playClip('posterPose', { fade: 0 });
    this._stream('ember', { x: 0, y: 0.3, z: -6, vy: 1.4, vx: 0.5, spread: 1, area: 7, rate: 12, floor: 0 });
    this._stream('notice', { x: -1, y: 5, z: -5, vy: -0.4, vx: 0.4, spread: 0.8, area: 5, rate: 1.6, floor: -0.06 });
  }

  _actTitle(t, dt, real, now) {
    const set = this._sets.get('title');
    for (const r of set.reminders) {
      const x = r.x + 0.35 * Math.sin(now * 0.8 + r.seed);
      r.model.root.position.x = x;
      r.model.root.position.y = r.y + 0.12 * Math.sin(now * 1.6 + r.seed);
      r.model.pose({ mode: 'hover', vx: 0.28 * Math.cos(now * 0.8 + r.seed), facing: r.facing, aim: 0 }, dt, now);
    }
    const { face } = this.ctx.hero.model;
    if (this._cue('sideways', t, 2.1)) face.setExpression('tired', 0.5);
    if (this._cue('blink', t, 2.9)) face.blink();
    if (this._cue('again', t, 4.1)) face.setExpression('worried', 0.4);

    // The orange domes over the town, one after the other
    this._blastIn -= real;
    if (this._blastIn > 0) return;
    const rng = this._rng;
    const spots = [[21, 4, -54, 7.5], [-10.5, 3, -44, 6], [13, 8, -70, 7], [-21, 4, -52, 7], [1.5, 3, -50, 4.5], [27, 7, -64, 8]];
    const [x, y, z, size] = spots[this._blast % spots.length];
    this._blast++;
    this._blastIn = rng.range(0.5, 0.95);
    const { fx, sky } = this.ctx;
    if (fx) fx.explode(x + rng.range(-1.5, 1.5), y + rng.range(-1, 1), z, size * rng.range(0.85, 1.1), { debris: false, silent: true });
    this._sound('distant', { gain: 0.5 });
    if (sky && sky.pulse && this._blast % 3 === 0) sky.pulse(0.6);
  }

  // ---------------------------------------------------------------- acting: morning
  _openMorning(hero, set) {
    const { model } = hero;
    this._stand(hero, 0, 0, -0.58);
    model.setPistolVisible(false);
    model.face.setHelmet(false);
    model.face.setExpression('tired', 0);
    model.setHeld(set.coffee, 'R');
    set.tailgateHelmet.visible = true;
    set.clockHelmet.visible = true;
    hero.playClip('sitTailgate', { fade: 0, seat: set.seat });
    this._stream('steam', { x: 0.45, y: set.seat + 0.75, z: 0.25, vy: 0.35, spread: 0.06, size: 0.12, rate: 5 });
    this._stream('notice', { x: 4, y: 6, z: -6, vy: -0.4, vx: 0.5, spread: 0.6, area: 7, rate: 0.8, floor: 0 });
  }

  _actMorning(t) {
    const { hero, fx } = this.ctx;
    const set = this._sets.get('morning');
    const { model } = hero;
    const { face } = model;
    if (this._cue('sip', t, 0.35)) this._sound('sip', { gain: 0.9 });
    // Far away, the first of the day. He has heard it.
    if (this._cue('distant', t, 0.9)) {
      if (fx) fx.explode(15, 9, -62, 7, { debris: false, silent: true });
      this._sound('distant', { gain: 0.9 });
    }
    if (this._cue('look', t, 1.25)) face.lookAt(this._v.set(9, 2.2, 5));
    if (this._cue('sigh', t, MORNING.face + 0.35)) {
      this._sound('sigh', { gain: 1 });
      face.setExpression('tired', 0.3);
    }
    if (this._cue('blink', t, MORNING.face + 0.75)) face.blink();
    if (this._cue('squint', t, MORNING.face + 1.05)) face.setExpression('squint', 0.3);

    if (this._cue('up', t, MORNING.getUp)) {
      face.lookAt(null);
      face.setExpression('effort', 0.12);
      model.setHeld(null, 'R');
      hero.playClip('getUp', { fade: 0.08, seat: set.seat });
    }

    if (this._cue('clock', t, MORNING.clock)) {
      this._stand(hero, CLOCK_X, 0, set.clockTurn);
      set.tailgateHelmet.visible = false;
      face.setExpression('tired', 0.1);
      hero.playClip('punchClock', { fade: 0 });
    }
    if (this._cue('punch', t, MORNING.clock + 0.34)) this._sound('timeClock', { gain: 1 });

    if (this._cue('helmetUp', t, MORNING.helmet)) hero.playClip('helmetOn', { fade: 0.1 });
    const held = t - MORNING.helmet;
    if (held >= 0.22 && held < 0.75) {
      if (this._cue('helmetShown', t, 0)) {
        set.clockHelmet.visible = false;
        face.setHelmet(true);
      }
      const k = clamp((held - 0.22) / 0.28, 0, 1);
      face.helmet.position.copy(this._helmetRest);
      face.helmet.position.y += 0.24 * (1 - ease.inQuad(k));
      if (k >= 1 && this._cue('helmetDown', t, 0)) {
        this._sound('helmet', { gain: 1 });
        face.setExpression('squint', 0.12);
      }
    }

    if (this._cue('go', t, MORNING.go)) {
      set.clockHelmet.visible = false;
      face.setHelmet(true);
      face.helmet.position.copy(this._helmetRest);
      model.setPistolVisible(true);
      hero.animator.setState({ mode: 'scripted', vx: GO_SPEED, onGround: true, facing: 1 });
      hero.playClip('run', { fade: 0 });
    }
    if (t >= MORNING.go) this._stand(hero, GO_X + (t - MORNING.go) * GO_SPEED, 0.5, -0.5);
  }

  // ---------------------------------------------------------------- acting: home
  _openHome(hero, set) {
    const { model } = hero;
    this._stand(hero, 0, 0, -HALF_PI - 0.2);
    model.setPistolVisible(false);
    model.face.setHelmet(false);
    model.face.setExpression('relief', 0);
    model.setHeld(set.milk, 'R');
    hero.playClip('sitStep', { fade: 0, seat: set.seat });
    this._stream('ember', { x: 4, y: 0.6, z: -3, vy: 0.25, spread: 0.4, area: 4, rate: 2, size: 0.04, gravity: 0 });
  }

  _actHome(t, now) {
    const { hero } = this.ctx;
    const set = this._sets.get('home');
    const { face } = hero.model;
    if (this._cue('sigh', t, 0.25)) this._sound('sigh', { gain: 0.8 });
    if (this._cue('milk', t, 0.45)) {
      set.milk.getWorldPosition(this._v);
      face.lookAt(this._v);
    }
    if (this._cue('intact', t, 0.8)) this._sound('milk', { gain: 0.6 });
    if (this._cue('smile', t, 1.15)) face.setExpression('softSmile', 0.6);
    if (this._cue('blink', t, 1.6)) face.blink();
    if (this._cue('up', t, 1.8)) face.lookAt(null);
    if (this._cue('crickets', t, 0.9)) this._sound('crickets', { gain: 0.7 });
    // They have seen him
    set.children.forEach(({ child, y }, i) => {
      const hop = Math.max(0, t - 0.7 - i * 0.2);
      child.position.y = y + (hop > 0 ? 0.07 * Math.abs(Math.sin(hop * 7 + i)) : -0.16 + 0.16 * clamp(t * 2, 0, 1));
      child.rotation.z = 0.08 * Math.sin(now * 5 + i * 2);
    });
  }

  // ---------------------------------------------------------------- frame
  update(dt, realDt, sceneTime) {
    if (!this.current) return;
    const set = this._sets.get(this.current);
    const { time } = this.ctx;
    const now = (time ? time.now : sceneTime) % (TAU * 1000);
    updateProps(set.group, dt, time || now);
    if (this.current === 'title') this._actTitle(sceneTime, dt, realDt, now);
    else if (this.current === 'morning') this._actMorning(sceneTime);
    else this._actHome(sceneTime, now);
  }
}