import * as THREE from 'three';

const _start = new THREE.Vector3();
const _end = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _probe = new THREE.Vector3();
const _side = new THREE.Vector3();
const _separation = new THREE.Vector3();
const _target = new THREE.Vector3();

function vector(value, target = new THREE.Vector3()) {
  if (value?.isVector3) return target.copy(value);
  if (value?.vector?.isVector3) return target.copy(value.vector);
  if (value?.body?.position) return vector(value.body.position, target);
  if (value?.position) return vector(value.position, target);
  if (value?.node) return vector(value.node, target);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return target.set(value[0] || 0, value[1] || 0, value[2] || 0);
  }
  if (value && typeof value === 'object') {
    return target.set(value.x || 0, value.y || 0, value.z || 0);
  }
  return target.set(0, 0, 0);
}

function nodePosition(node) {
  return node?.vector || node?.position || node;
}

function linkEnds(link) {
  if (Array.isArray(link)) return [link[0], link[1]];
  return [
    link.a ?? link.from ?? link.start ?? link.source ?? link.nodes?.[0],
    link.b ?? link.to ?? link.end ?? link.target ?? link.nodes?.[1]
  ];
}

export class Navigation {
  constructor(world, NAV_LINKS = []) {
    this.world = world;
    this.physics = world?.physics || null;
    this.nodes = new Map();
    this.adjacency = new Map();
    this.climbLinks = [];
    this.lavaVolumes = world?.lavaVolumes || world?.data?.lava || [];
    this.climbableWalls = world?.climbableWalls || world?.data?.climbableWalls || [];

    const sourceNodes = world?.navNodes instanceof Map
      ? Array.from(world.navNodes.values())
      : world?.data?.navNodes || world?.level?.navNodes || [];
    for (const node of sourceNodes) this.addNode(node);

    const links = NAV_LINKS || world?.navLinks || world?.data?.navLinks || [];
    for (const link of links) this.addLink(link);

    for (const node of this.nodes.values()) {
      for (const link of node.links || []) {
        this.connect(node.id, typeof link === 'string' ? link : link.to || link.id, {
          cost: link.cost,
          oneWay: Boolean(link.oneWay),
          type: link.type
        });
      }
    }
  }

  addNode(node) {
    if (!node?.id) return null;
    const record = this.nodes.get(node.id) || {
      ...node,
      id: node.id,
      vector: vector(nodePosition(node)),
      roomId: node.roomId || null,
      links: node.links || []
    };
    record.vector = vector(nodePosition(node), record.vector);
    this.nodes.set(record.id, record);
    if (!this.adjacency.has(record.id)) this.adjacency.set(record.id, []);
    return record;
  }

  connect(from, to, options = {}) {
    if (!from || !to || from === to) return;
    const a = typeof from === 'string' ? this.nodes.get(from) : from;
    const b = typeof to === 'string' ? this.nodes.get(to) : to;
    if (!a || !b) return;
    if (!this.adjacency.has(a.id)) this.adjacency.set(a.id, []);
    const edges = this.adjacency.get(a.id);
    const cost = options.cost ?? a.vector.distanceTo(b.vector);
    if (!edges.some(edge => edge.to === b.id)) {
      edges.push({
        to: b.id,
        cost,
        type: options.type || 'walk',
        lava: Boolean(options.lava),
        doorId: options.doorId || null
      });
    }
    if (options.type === 'climb') this.climbLinks.push({ from: a, to: b });

    if (!options.oneWay && options.bidirectional !== false) {
      if (!this.adjacency.has(b.id)) this.adjacency.set(b.id, []);
      const reverse = this.adjacency.get(b.id);
      if (!reverse.some(edge => edge.to === a.id)) {
        reverse.push({
          to: a.id,
          cost,
          type: options.type || 'walk',
          lava: Boolean(options.lava),
          doorId: options.doorId || null
        });
      }
    }
  }

  addLink(link) {
    const [from, to] = linkEnds(link);
    if (typeof from === 'object' && from?.id && !this.nodes.has(from.id)) this.addNode(from);
    if (typeof to === 'object' && to?.id && !this.nodes.has(to.id)) this.addNode(to);
    this.connect(from, to, {
      cost: link.cost,
      oneWay: Boolean(link.oneWay || link.directed),
      type: link.type || link.kind || 'walk',
      lava: link.lava,
      doorId: link.doorId
    });
  }

  resolveNode(value, roomId = null) {
    if (!value) return null;
    if (typeof value === 'string') return this.nodes.get(value) || null;
    if (value.id && this.nodes.has(value.id) && (value.vector || value.roomId)) {
      return this.nodes.get(value.id);
    }
    return this.nearestNode(vector(value), roomId || value.roomId || null);
  }

  nearestNode(position, roomId = null) {
    const point = vector(position, _probe);
    let nearest = null;
    let nearestDistance = Infinity;
    let fallback = null;
    let fallbackDistance = Infinity;

    for (const node of this.nodes.values()) {
      const distance = node.vector.distanceToSquared(point);
      if (distance < fallbackDistance) {
        fallbackDistance = distance;
        fallback = node;
      }
      if (roomId && node.roomId && node.roomId !== roomId) continue;
      const verticalPenalty = Math.abs(node.vector.y - point.y) * 2;
      const score = distance + verticalPenalty * verticalPenalty;
      if (score < nearestDistance) {
        nearestDistance = score;
        nearest = node;
      }
    }
    return nearest || fallback;
  }

  findPath(start, end) {
    if (!this.nodes.size) {
      const target = vector(end, new THREE.Vector3());
      return [{ id: 'direct_target', vector: target, position: target.toArray(), roomId: null }];
    }

    const startNode = this.resolveNode(start);
    const endNode = this.resolveNode(end, start?.roomId || null);
    if (!endNode) return [];
    if (!startNode || startNode.id === endNode.id) return [endNode];

    const open = new Set([startNode.id]);
    const cameFrom = new Map();
    const gScore = new Map([[startNode.id, 0]]);
    const fScore = new Map([[startNode.id, startNode.vector.distanceTo(endNode.vector)]]);
    let iterations = 0;

    while (open.size && iterations++ < 1024) {
      let currentId = null;
      let currentScore = Infinity;
      for (const id of open) {
        const score = fScore.get(id) ?? Infinity;
        if (score < currentScore) {
          currentScore = score;
          currentId = id;
        }
      }
      if (currentId === endNode.id) {
        const path = [endNode];
        let cursor = currentId;
        while (cameFrom.has(cursor)) {
          cursor = cameFrom.get(cursor);
          const node = this.nodes.get(cursor);
          if (node) path.unshift(node);
        }
        return path;
      }

      open.delete(currentId);
      const current = this.nodes.get(currentId);
      for (const edge of this.adjacency.get(currentId) || []) {
        const neighbor = this.nodes.get(edge.to);
        if (!neighbor) continue;
        const door = edge.doorId ? this.world?.doors?.get(edge.doorId) : null;
        if (door?.locked && door.progress < 0.55) continue;
        const lavaPenalty = edge.lava ? 30 : 0;
        const climbPenalty = edge.type === 'climb' && start?.type !== 'imp' ? 15 : 0;
        const tentative = (gScore.get(currentId) ?? Infinity) + edge.cost + lavaPenalty + climbPenalty;
        if (tentative >= (gScore.get(edge.to) ?? Infinity)) continue;
        cameFrom.set(edge.to, currentId);
        gScore.set(edge.to, tentative);
        fScore.set(edge.to, tentative + neighbor.vector.distanceTo(endNode.vector));
        open.add(edge.to);
      }
    }
    return [endNode];
  }

  pointInLavaAhead(position, margin = 0) {
    for (const lava of this.lavaVolumes) {
      if (
        position.x >= lava.min[0] - margin &&
        position.x <= lava.max[0] + margin &&
        position.z >= lava.min[2] - margin &&
        position.z <= lava.max[2] + margin &&
        position.y <= lava.surfaceY + 1.3 &&
        position.y >= lava.min[1] - 1
      ) return lava;
    }
    return null;
  }

  avoidLava(agent, desired) {
    const result = desired?.isVector3 ? desired : vector(desired, _desired);
    if (agent?.flying || agent?.type === 'skull') return result;
    const position = vector(agent, _probe);
    const speed = Math.hypot(result.x, result.z);
    if (speed < 0.001) return result;

    _direction.set(result.x / speed, 0, result.z / speed);
    _target.copy(position).addScaledVector(_direction, Math.max(0.9, (agent.radius || 0.5) + speed * 0.14));
    _target.y = position.y;
    if (!this.pointInLavaAhead(_target, agent.radius || 0.4)) return result;

    const turn = agent.avoidanceSign || (agent.id?.length % 2 ? 1 : -1);
    _side.set(-_direction.z * turn, 0, _direction.x * turn);
    const sideProbe = position.clone().addScaledVector(_side, 1.4);
    if (this.pointInLavaAhead(sideProbe, agent.radius || 0.4)) _side.multiplyScalar(-1);
    result.x = _side.x * speed;
    result.z = _side.z * speed;
    agent.avoidanceSign = turn;
    return result;
  }

  steer(agent, target, dt = 1 / 60) {
    const position = vector(agent, _start);
    const targetPosition = vector(target, _end);
    const speed = agent.speed || agent.moveSpeed || agent.tuning?.speed || 5;
    const flying = Boolean(agent.flying || agent.type === 'skull');
    const output = new THREE.Vector3();
    let steeringTarget = targetPosition;

    agent.navRemaining = (agent.navRemaining ?? 0) - dt;
    const targetMoved = !agent.navTarget || agent.navTarget.distanceToSquared(targetPosition) > 4;
    if (agent.navRemaining <= 0 || targetMoved || !agent.navPath) {
      agent.navTarget = targetPosition.clone();
      agent.navRemaining = 0.35 + ((agent.id?.length || 0) % 5) * 0.045;
      const startHeight = flying ? 0 : Math.min(0.7, agent.height ? agent.height * 0.35 : 0.6);
      _start.y += startHeight;
      const direct = this.hasLineOfSight(_start, targetPosition);
      if (direct) {
        agent.navPath = null;
        agent.navPathIndex = 0;
      } else {
        agent.navPath = this.findPath(agent, target);
        agent.navPathIndex = agent.navPath.length > 1 ? 1 : 0;
      }
    }

    if (agent.navPath?.length) {
      let waypoint = agent.navPath[Math.min(agent.navPathIndex, agent.navPath.length - 1)];
      if (waypoint) {
        const waypointPosition = vector(nodePosition(waypoint), _target);
        const horizontalDistance = Math.hypot(waypointPosition.x - position.x, waypointPosition.z - position.z);
        if (horizontalDistance < Math.max(0.7, agent.radius || 0.5) && agent.navPathIndex < agent.navPath.length - 1) {
          agent.navPathIndex++;
          waypoint = agent.navPath[agent.navPathIndex];
        }
        if (agent.navPathIndex === agent.navPath.length - 1 && horizontalDistance < 1.1) {
          steeringTarget = targetPosition;
        } else {
          steeringTarget = vector(nodePosition(waypoint), new THREE.Vector3());
        }
      }
    }

    output.subVectors(steeringTarget, position);
    if (!flying) output.y = 0;
    if (flying && agent.hoverHeight) output.y += (agent.hoverHeight - position.y) * 0.8;
    if (output.lengthSq() > 0.001) output.normalize().multiplyScalar(speed);

    if (flying && agent.orbitWeight) {
      _direction.subVectors(targetPosition, position);
      _direction.y = 0;
      if (_direction.lengthSq() > 0.01) {
        _direction.normalize();
        _side.set(-_direction.z, 0, _direction.x).multiplyScalar((agent.orbitSign || 1) * speed * agent.orbitWeight);
        output.add(_side);
        if (output.length() > speed * 1.25) output.setLength(speed * 1.25);
      }
    }

    const neighbors = agent.neighbors || agent.avoidanceNeighbors;
    if (neighbors) {
      _separation.set(0, 0, 0);
      let count = 0;
      const desiredRange = (agent.radius || 0.55) * 2.4;
      for (const other of neighbors) {
        if (!other || other === agent || other.alive === false || other.dead) continue;
        const otherPosition = other.body?.position || other.position;
        if (!otherPosition) continue;
        const dx = position.x - otherPosition.x;
        const dz = position.z - otherPosition.z;
        const distanceSquared = dx * dx + dz * dz;
        if (distanceSquared <= 0.0001 || distanceSquared > desiredRange * desiredRange) continue;
        const distance = Math.sqrt(distanceSquared);
        const strength = (1 - distance / desiredRange) * speed * 0.85;
        _separation.x += (dx / distance) * strength;
        _separation.z += (dz / distance) * strength;
        count++;
      }
      if (count) output.addScaledVector(_separation, 1 / count);
    }

    this.avoidLava(agent, output);
    return output;
  }

  findClimbRoute(agent, target) {
    const position = vector(agent, new THREE.Vector3());
    const targetPosition = vector(target, new THREE.Vector3());
    const roomId = agent.roomId || null;
    let best = null;
    let bestDistance = Infinity;

    for (const wall of this.climbableWalls) {
      if (roomId && wall.roomId && wall.roomId !== roomId) continue;
      const baseValue = wall.bottom || wall.start || wall.position || wall.a || wall.min;
      const topValue = wall.top || wall.end || wall.b || (
        wall.position
          ? [wall.position[0], wall.position[1] + (wall.height || 4), wall.position[2]]
          : null
      );
      if (!baseValue || !topValue) continue;
      const base = vector(baseValue, new THREE.Vector3());
      const top = vector(topValue, new THREE.Vector3());
      const distance = base.distanceToSquared(position);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { wall, base, top };
      }
    }

    if (!best && this.climbLinks.length) {
      for (const link of this.climbLinks) {
        const distance = link.from.vector.distanceToSquared(position);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { wall: link, base: link.from.vector.clone(), top: link.to.vector.clone() };
        }
      }
    }

    if (!best) return [];
    const normal = vector(best.wall.normal || [0, 0, 1], new THREE.Vector3());
    if (normal.lengthSq() < 0.01) normal.set(0, 0, 1);
    normal.normalize();
    const dismount = best.top.clone().addScaledVector(normal, 1.4);
    dismount.y = targetPosition.y;
    const landing = dismount.clone().lerp(targetPosition, 0.18);
    landing.y = targetPosition.y;

    return [
      { id: `${best.wall.id || 'wall'}_approach`, vector: best.base, type: 'approach', wall: best.wall },
      { id: `${best.wall.id || 'wall'}_top`, vector: best.top, type: 'climb', wall: best.wall },
      { id: `${best.wall.id || 'wall'}_dismount`, vector: dismount, type: 'dismount', wall: best.wall },
      { id: `${best.wall.id || 'wall'}_landing`, vector: landing, type: 'landing', wall: best.wall }
    ];
  }

  hasLineOfSight(a, b) {
    if (!this.physics?.raycast) return true;
    vector(a, _start);
    vector(b, _end);
    _direction.subVectors(_end, _start);
    const distance = _direction.length();
    if (distance < 0.05) return true;
    _direction.multiplyScalar(1 / distance);
    const hit = this.physics.raycast(_start, _direction, Math.max(0, distance - 0.18), 0xffffffff);
    return !hit;
  }
}