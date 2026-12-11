import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RENDER_TUNING } from '../data/tuning.js';
import { clamp } from '../core/math.js';

const _outputSize = new THREE.Vector2();

export const HitVignetteShader = {
  name: 'HellforgeHitVignette',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uHit: { value: 0 },
    uTrauma: { value: 0 },
    uChromatic: { value: RENDER_TUNING.chromaticAberration },
    uDarkness: { value: RENDER_TUNING.vignette.darkness },
    uOffset: { value: RENDER_TUNING.vignette.offset },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uExitFade: { value: 0 },
    uSlowMotion: { value: 0 }
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uHit;
    uniform float uTrauma;
    uniform float uChromatic;
    uniform float uDarkness;
    uniform float uOffset;
    uniform vec2 uResolution;
    uniform float uExitFade;
    uniform float uSlowMotion;
    varying vec2 vUv;

    float hfHash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 centred = vUv - 0.5;
      centred.x *= uResolution.x / max(uResolution.y, 1.0);
      float radius = length(centred);
      vec2 direction = centred / max(radius, 0.0001);
      direction.x *= uResolution.y / max(uResolution.x, 1.0);

      float trauma = uTrauma * uTrauma;
      float aberration = uChromatic + uHit * 0.009 + trauma * 0.0028;
      aberration *= 0.35 + radius * 1.5;
      vec2 offset = direction * aberration;

      vec3 colour;
      colour.r = texture2D(tDiffuse, clamp(vUv + offset, 0.001, 0.999)).r;
      colour.g = texture2D(tDiffuse, vUv).g;
      colour.b = texture2D(tDiffuse, clamp(vUv - offset, 0.001, 0.999)).b;

      float edgeHit = smoothstep(0.12, 0.85, radius) * uHit;
      colour += vec3(0.52, 0.012, 0.002) * edgeHit;
      colour = mix(colour, vec3(1.0, 0.13, 0.025), uHit * 0.075);

      float vignette = smoothstep(0.18, uOffset, radius);
      colour *= 1.0 - vignette * uDarkness;
      colour *= 1.0 - trauma * vignette * 0.16;

      float grain = hfHash(gl_FragCoord.xy + fract(uTime) * 173.0) - 0.5;
      colour += grain * (0.012 + uSlowMotion * 0.008);
      colour = mix(colour, colour * vec3(0.92, 0.96, 1.04), uSlowMotion * 0.22);
      colour = mix(colour, vec3(1.0, 0.94, 0.78) * 1.35, clamp(uExitFade, 0.0, 1.0));

      // A driver producing a non-finite post pixel must not turn an entire
      // render-target region black. Recover from the unmodified centre tap.
      vec3 centreTap = texture2D(tDiffuse, vUv).rgb;
      if (isnan(colour.r) || isnan(colour.g) || isnan(colour.b) ||
          isinf(colour.r) || isinf(colour.g) || isinf(colour.b)) {
        colour = centreTap;
      }
      if (isnan(colour.r) || isnan(colour.g) || isnan(colour.b) ||
          isinf(colour.r) || isinf(colour.g) || isinf(colour.b)) {
        colour = vec3(0.025, 0.012, 0.01);
      }

      gl_FragColor = vec4(max(colour, 0.0), 1.0);
    }
  `
};

export function createPost(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const pixelRatio = renderer.getPixelRatio();
  const composer = new EffectComposer(renderer);

  // Multisampled floating-point targets are not portable across all WebGL2
  // drivers when combined with SSAO. The old partial framebuffer/NaN failure
  // presented as a large black rectangle. Keep the HDR chain single-sampled.
  composer.renderTarget1.samples = 0;
  composer.renderTarget2.samples = 0;
  composer.renderTarget1.texture.name = 'hellforge_hdr_target_a';
  composer.renderTarget2.texture.name = 'hellforge_hdr_target_b';
  composer.setPixelRatio(pixelRatio);
  composer.setSize(size.x, size.y);

  const renderPass = new RenderPass(scene, camera);
  renderPass.clear = true;
  composer.addPass(renderPass);

  const ssao = new SSAOPass(
    scene,
    camera,
    Math.max(1, Math.floor(size.x * pixelRatio)),
    Math.max(1, Math.floor(size.y * pixelRatio))
  );
  ssao.kernelRadius = RENDER_TUNING.ao.kernelRadius;
  ssao.minDistance = RENDER_TUNING.ao.minDistance;
  ssao.maxDistance = RENDER_TUNING.ao.maxDistance;
  ssao.output = SSAOPass.OUTPUT.Default;
  composer.addPass(ssao);

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(size.x * pixelRatio, size.y * pixelRatio),
    RENDER_TUNING.bloom.strength,
    RENDER_TUNING.bloom.radius,
    RENDER_TUNING.bloom.threshold
  );
  composer.addPass(bloom);

  const output = new OutputPass();
  composer.addPass(output);

  const hit = new ShaderPass(HitVignetteShader);
  hit.clear = true;
  hit.uniforms.uResolution.value.set(size.x * pixelRatio, size.y * pixelRatio);
  composer.addPass(hit);

  let hitAmount = 0;
  let trauma = 0;
  let exitFade = 0;
  let slowMotion = 0;
  let reportedFailure = false;

  const restoreOutputState = () => {
    renderer.getSize(_outputSize);
    const width = Math.max(1, Math.floor(_outputSize.x));
    const height = Math.max(1, Math.floor(_outputSize.y));
    renderer.setScissor(0, 0, width, height);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
  };

  const api = {
    composer,
    passes: { render: renderPass, ssao, bloom, output, hit },

    setSize(w, h) {
      renderer.getSize(_outputSize);
      const width = Math.max(1, Math.floor(w ?? _outputSize.x));
      const height = Math.max(1, Math.floor(h ?? _outputSize.y));
      const ratio = renderer.getPixelRatio();

      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
      hit.uniforms.uResolution.value.set(width * ratio, height * ratio);
      restoreOutputState();
    },

    setHit(amount) {
      hitAmount = Math.max(hitAmount, clamp(amount, 0, 1.5));
    },

    setTrauma(amount) {
      trauma = Math.max(trauma, clamp(amount, 0, 1));
    },

    setExitFade(amount) {
      exitFade = clamp(amount, 0, 1);
    },

    setSlowMotion(amount) {
      slowMotion = clamp(amount, 0, 1);
    },

    update(dt) {
      hitAmount = Math.max(0, hitAmount - RENDER_TUNING.hitFlashDecay * dt * (0.3 + hitAmount));
      trauma = Math.max(0, trauma - dt * 1.9);
      hit.uniforms.uTime.value += dt;
      hit.uniforms.uHit.value = hitAmount;
      hit.uniforms.uTrauma.value = trauma;
      hit.uniforms.uExitFade.value = exitFade;
      hit.uniforms.uSlowMotion.value += (slowMotion - hit.uniforms.uSlowMotion.value) *
        (1 - Math.exp(-8 * dt));
    },

    render(dt) {
      restoreOutputState();
      try {
        composer.render(dt);
      } catch (error) {
        // Preserve a playable, fully drawn viewport even on a driver with a
        // broken SSAO implementation. Bloom, fog and material AO remain active
        // on the following frame; this frame falls back to the lit scene.
        if (!reportedFailure) {
          reportedFailure = true;
          console.warn('Hellforge post chain recovered from a driver fault.', error);
        }
        ssao.enabled = false;
        renderer.setRenderTarget(null);
        restoreOutputState();
        renderer.render(scene, camera);
      }
      renderer.setRenderTarget(null);
      restoreOutputState();
    },

    dispose() {
      for (const pass of composer.passes) pass.dispose?.();
      composer.dispose();
    }
  };

  return api;
}