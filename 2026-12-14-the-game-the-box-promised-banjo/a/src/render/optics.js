import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

import { clamp, smooth } from '../core/math.js';

const V3 = THREE.Vector3;

function supportedSamples(renderer, hdr) {
  const gl = renderer.getContext();

  if (!gl.getInternalformatParameter) return 0;

  try {
    const colors = gl.getInternalformatParameter(
      gl.RENDERBUFFER,
      hdr ? gl.RGBA16F : gl.RGBA8,
      gl.SAMPLES
    );

    const depths = gl.getInternalformatParameter(
      gl.RENDERBUFFER,
      gl.DEPTH_COMPONENT24,
      gl.SAMPLES
    );

    const supported = Array.from(colors ?? []).filter(
      n => n > 0 && n <= 4 && Array.from(depths ?? []).includes(n)
    );

    return Math.max(0, ...supported);
  } catch {
    return 0;
  }
}

function structureClass(name) {
  if (/prospecting wheel|prospector/i.test(name)) {
    return { radius: 3.35, cap: 0.087, machine: true };
  }

  if (/collector aperture/i.test(name)) {
    return { radius: 7.25, cap: 0.225, machine: true };
  }

  if (/glass nave|cathedral/i.test(name)) {
    return { radius: 6.7, cap: 0.32, machine: true, arch: true };
  }

  if (/refinery|furnace|heliostat/i.test(name)) {
    return { radius: 4.3, cap: 0.15, machine: true };
  }

  if (/wreck/i.test(name)) {
    return { radius: 2.85, cap: 0.106, wreck: true };
  }

  if (/bouquet/i.test(name)) {
    return { radius: 1.64, cap: 0.091 };
  }

  return { radius: 1.59, cap: 0.078 };
}

function rectangleDistance(x, y, x0, y0, x1, y1) {
  return Math.hypot(
    Math.max(x0 - x, 0, x - x1),
    Math.max(y0 - y, 0, y - y1)
  );
}

function project(point, camera, out) {
  out.copy(point).project(camera);
  out.x = 0.5 + out.x * 0.5;
  out.y = 0.5 - out.y * 0.5;
  return out;
}

export function createOpticalFinish(pipeline) {
  const { renderer, composer, quality, finish } = pipeline;

  const sceneTarget = composer.readBuffer;
  const spareTarget = composer.writeBuffer;

  const position = new V3();
  const screen = new V3();
  const hero = new V3();
  const dog = new V3();
  const face = new V3();
  const porch = new V3();
  const muzzle = new V3();
  const lamp = new V3();

  const objectClasses = new WeakMap();

  let samples = 0;
  let fxaa = null;
  let lastWidth = 0;
  let lastHeight = 0;
  let activeScale = 1;
  let pressure = 0;
  let recovery = 0;
  let cooldown = 1;
  let viewport = { width: 1, height: 1, dpr: 1 };
  let lastPortrait = null;
  let disposed = false;
  let visibleScenery = 0;
  let rejectedScenery = 0;

  const originalAdaptive = quality.adaptive;
  const originalDpr = quality.dpr;
  const originalMaxPixels = quality.maxPixels;

  // Adaptive sizing is coordinated here so it cannot lower both the
  // composer's scale and the canvas DPR in the same frame.
  quality.adaptive = false;

  function configureAA() {
    samples = supportedSamples(renderer, quality.hdr);

    if (quality.level === 0 && samples > 2) {
      const gl = renderer.getContext();

      try {
        const counts = gl.getInternalformatParameter(
          gl.RENDERBUFFER,
          quality.hdr ? gl.RGBA16F : gl.RGBA8,
          gl.SAMPLES
        );

        if (Array.from(counts).includes(2)) samples = 2;
      } catch {
        // Keep the supported sample count.
      }
    }

    if (samples > 0) {
      // RenderPass writes directly into readBuffer. FinishPass renders
      // to the canvas and must not exchange the two buffers afterwards.
      sceneTarget.samples = samples;
      sceneTarget.resolveDepthBuffer = false;
      sceneTarget.resolveStencilBuffer = false;
      spareTarget.samples = 0;

      finish.needsSwap = false;

      sceneTarget.dispose();
      spareTarget.dispose();
    } else if (!fxaa) {
      // Some mobile implementations expose no multisampled RGBA16F
      // attachments. Use an actual edge filter rather than blur the image.
      fxaa = new ShaderPass(FXAAShader);
      fxaa.material.depthTest = false;
      fxaa.material.depthWrite = false;

      composer.insertPass(fxaa, 1);

      // Exactly two swaps leave the original scene target in place.
      finish.needsSwap = true;
    }
  }

  function applyResolution(portrait = false) {
    const level = quality.level;

    const native = Math.max(1, viewport.dpr || 1);

    const target = portrait
      ? Math.min(native * 1.18, level === 0 ? 1.25 : 1.65)
      : Math.min(native, level === 0 ? 1.05 : 1.45);

    const pixelBudget = portrait
      ? [1850000, 2850000, 4100000][level]
      : [1450000, 2300000, 3150000][level];

    const profileScale = Math.max(
      0.45, pipeline.resolutionScale ?? quality.scale ?? 1
    );

    quality.maxPixels = pixelBudget / (profileScale * profileScale);

    const effective = target * activeScale / profileScale;

    quality.dpr = Math.max(1, effective);

    pipeline.resize(
      viewport.width,
      viewport.height,
      Math.max(0.5, effective)
    );

    const dimensions = pipeline.getMetrics();

    lastWidth = dimensions.width;
    lastHeight = dimensions.height;

    if (fxaa) {
      fxaa.material.uniforms.resolution.value.set(
        1 / Math.max(1, lastWidth),
        1 / Math.max(1, lastHeight)
      );
    }
  }

  function resize(next) {
    viewport = {
      width: Math.max(1, next.width),
      height: Math.max(1, next.height),
      dpr: next.dpr ?? 1
    };

    pressure = 0;
    recovery = 0;
    cooldown = 1;

    applyResolution(lastPortrait ?? true);
  }

  function updateResolution(frame) {
    if (disposed) return;

    const portrait = Boolean(
      frame.snapshot?.portrait ||
      frame.directorTime >= 8.15 && frame.directorTime < 10.65 &&
        frame.mode === 'director'
    );

    if (lastPortrait !== portrait) {
      lastPortrait = portrait;

      activeScale = Math.max(activeScale, portrait ? 0.93 : 0.84);

      applyResolution(portrait);

      pressure = 0;
      recovery = 0;
      cooldown = 1.2;
    }

    if (frame.paused || frame.index < 40) return;

    const dt = clamp(frame.presentationDelta ?? 0, 0, 0.1);
    const cost = frame.frameCost ?? 16.67;

    cooldown = Math.max(0, cooldown - dt);

    if (cooldown > 0 || cost > 110) return;

    if (cost > 22.6) {
      pressure += dt;
      recovery = 0;
    } else if (cost < 17.35) {
      recovery += dt;
      pressure = Math.max(0, pressure - dt * 2);
    } else {
      recovery = Math.max(0, recovery - dt);
      pressure = Math.max(0, pressure - dt);
    }

    const minimum = portrait ? 0.89 : quality.level === 0 ? 0.77 : 0.82;
    let next = activeScale;

    if (pressure > 1.05) {
      next = Math.max(minimum, activeScale - 0.07);
    } else if (recovery > 3.2) {
      next = Math.min(1, activeScale + 0.045);
    }

    if (Math.abs(next - activeScale) > 0.001) {
      activeScale = next;
      applyResolution(portrait);
      pressure = 0;
      recovery = 0;
      cooldown = 1.8;
    }
  }

  function composeScenery(route, frame, anchors) {
    if (!route?.structures || !route.root.visible) return;

    const camera = pipeline.camera;
    const phase = frame.snapshot.phase;
    const isBoss = phase === 'boss';
    const isIntro = phase === 'capture' || phase === 'launch';
    const epilogue = phase === 'epilogue';
    const aspect = camera.aspect;

    // During the repossession shot the actual tug is the subject. The
    // tracking rig and an unrelated mining wheel must not share its space.
    route.structures.visible = !isIntro && phase !== 'title';

    if (!route.structures.visible) return;

    route.root.updateWorldMatrix(true, false);

    project(anchors.heroCenter, camera, hero);
    project(anchors.face, camera, face);
    project(anchors.dogFocus, camera, dog);
    project(anchors.porchCenter, camera, porch);
    project(anchors.muzzle, camera, muzzle);
    project(anchors.lantern, camera, lamp);

    const fetching = Boolean(frame.snapshot.dog?.fetching);
    const heroHeight = Math.max(0.26, Math.abs(hero.y - face.y) * 2.9);

    const left = Math.min(
      hero.x - heroHeight * 0.27 / aspect,
      lamp.x - 0.043 / aspect
    ) * aspect;

    const right = Math.max(
      hero.x + heroHeight * 0.49 / aspect,
      muzzle.x + 0.041 / aspect,
      porch.x + heroHeight * 0.41 / aspect,
      fetching ? porch.x : dog.x + 0.081 / aspect
    ) * aspect;

    const top = Math.min(
      face.y - heroHeight * 0.21,
      hero.y - heroHeight * 0.49
    );

    const bottom = Math.max(
      porch.y + heroHeight * 0.16,
      hero.y + heroHeight * 0.58
    );

    const focal = camera.projectionMatrix.elements[5] * 0.5;

    visibleScenery = 0;
    rejectedScenery = 0;

    route.structures.traverse(object => {
      if (!object.isInstancedMesh || object.count <= 0) return;

      let config = objectClasses.get(object);

      if (!config) {
        config = structureClass(object.name);
        objectClasses.set(object, config);
      }

      const matrices = object.instanceMatrix.array;
      const colors = object.instanceColor?.array;
      const count = object.count;

      let written = 0;

      for (let i = 0; i < count; i++) {
        const base = i * 16;

        position.set(
          matrices[base + 12],
          matrices[base + 13],
          matrices[base + 14]
        );

        position.applyMatrix4(route.root.matrixWorld);
        position.applyMatrix4(camera.matrixWorldInverse);

        const depth = -position.z;

        if (depth < 0.6) {
          rejectedScenery++;
          continue;
        }

        const scale = Math.max(
          Math.hypot(matrices[base], matrices[base + 1], matrices[base + 2]),
          Math.hypot(matrices[base + 4], matrices[base + 5], matrices[base + 6]),
          Math.hypot(matrices[base + 8], matrices[base + 9], matrices[base + 10])
        );

        let radius = config.radius * scale * focal / depth;

        const cap = config.cap *
          (isBoss ? 0.57 : epilogue ? 0.89 : 1);

        let shrink = Math.min(1, cap / Math.max(0.0001, radius));

        radius *= shrink;

        screen.copy(position).applyMatrix4(camera.projectionMatrix);

        const x = (screen.x * 0.5 + 0.5) * aspect;
        const y = 0.5 - screen.y * 0.5;

        if (x < -radius || x > aspect + radius ||
          y < -radius || y > 1 + radius) {
          rejectedScenery++;
          continue;
        }

        const clearance = rectangleDistance(
          x, y, left, top, right, bottom
        );

        const protection = smooth(
          radius * 0.82 + 0.015,
          radius * 1.38 + 0.115,
          clearance
        );

        let separation = protection;

        if (fetching) {
          const dogDistance = Math.hypot(
            x - dog.x * aspect, y - dog.y
          );

          separation *= smooth(
            radius + 0.084,
            radius + 0.183,
            dogDistance
          );
        }

        if (config.machine && isBoss) separation = 0;

        if (isBoss) {
          // Preserve a clean corridor through the solar discharge.
          separation *= 0.31 + 0.69 *
            smooth(0.17, 0.41, Math.abs(y - 0.47));
        }

        if (depth < 3.4) {
          separation *= smooth(1.6, 3.4, depth);
        }

        if (separation < 0.055) {
          rejectedScenery++;
          continue;
        }

        shrink *= 0.32 + separation * 0.68;

        const destination = written * 16;

        if (written !== i) {
          matrices.copyWithin(destination, base, base + 16);
        }

        for (let column = 0; column < 3; column++) {
          const offset = destination + column * 4;
          matrices[offset] *= shrink;
          matrices[offset + 1] *= shrink;
          matrices[offset + 2] *= shrink;
        }

        if (colors) {
          const brightness = (config.machine ? 0.66 : 0.78) *
            (isBoss ? 0.63 : 1) *
            (0.4 + separation * 0.6);

          for (let j = 0; j < 3; j++) {
            colors[written * 3 + j] = colors[i * 3 + j] * brightness;
          }
        }

        written++;
        visibleScenery++;
      }

      object.count = written;
      object.visible = written > 0;
      object.instanceMatrix.needsUpdate = written > 0;

      if (object.instanceColor && written > 0) {
        object.instanceColor.needsUpdate = true;
      }
    });

    // These batches are reconstructed from their deterministic sector
    // records by route.update() before every application of this pass.
  }

  function finishFrame(frame, photography) {
    const u = finish.uniforms;
    const portrait = frame.snapshot.portrait || photography.closeup;
    const rest = frame.snapshot.special?.active;

    u.uBloom.value = quality.hdr
      ? (portrait ? 0.147 : 0.196) + frame.flash * 0.041
      : 0.107;

    u.uFlash.value = frame.flash * 0.049;

    u.uSmear.value = portrait || rest
      ? 0 : Math.min(0.35, u.uSmear.value);

    u.uChromatic.value = portrait ? 0 :
      Math.min(u.uChromatic.value, 0.115);

    u.uDistortion.value = portrait ? 0.001 :
      Math.min(0.0037, u.uDistortion.value);

    u.uGrain.value = portrait ? 0.0011 : 0.0023;
    u.uVignette.value = portrait ? 0.11 : 0.137;

    const extraction = finish.downMaterial.uniforms;
    extraction.uThreshold.value = quality.hdr
      ? portrait ? 1.66 : 1.43 : 0.84;
    extraction.uKnee.value = quality.hdr ? 0.27 : 0.12;

    const lights = pipeline.lights;

    lights.fill.intensity *= portrait ? 1.12 : 1.04;
    lights.rim.intensity *= portrait ? 1.09 : 1.13;
    lights.key.intensity *= 0.95;
  }

  configureAA();

  return {
    resize,
    updateResolution,
    composeScenery,
    finish: finishFrame,

    restoreContext() {
      sceneTarget.dispose();
      spareTarget.dispose();
      applyResolution(lastPortrait ?? true);
    },

    getMetrics() {
      return {
        samples,
        fxaa: Boolean(fxaa),
        renderScale: activeScale,
        width: lastWidth,
        height: lastHeight,
        visibleScenery,
        rejectedScenery
      };
    },

    dispose() {
      if (disposed) return;

      disposed = true;
      quality.adaptive = originalAdaptive;
      quality.dpr = originalDpr;
      quality.maxPixels = originalMaxPixels;

      if (fxaa) {
        composer.removePass(fxaa);
        fxaa.dispose();
      }
    }
  };
}