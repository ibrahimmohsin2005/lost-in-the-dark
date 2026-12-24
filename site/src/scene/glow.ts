/** A restrained glow: whatever is on the glow layer, drawn and blurred at half size. */
import * as THREE from 'three';
import { GLOW_LAYER } from './materials';

export interface Glow {
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void;
  dispose(): void;
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Nine taps in five reads, using the hardware's filtering.
const BLUR = /* glsl */ `
uniform sampler2D uMap;
uniform vec2 uStep;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(uMap, vUv).rgb * 0.227;
  sum += (texture2D(uMap, vUv + uStep * 1.385).rgb + texture2D(uMap, vUv - uStep * 1.385).rgb) * 0.316;
  sum += (texture2D(uMap, vUv + uStep * 3.231).rgb + texture2D(uMap, vUv - uStep * 3.231).rgb) * 0.070;
  gl_FragColor = vec4(sum * uStrength, 1.0);
}
`;

export function createGlow(): Glow {
  const options = { depthBuffer: false };
  const bright = new THREE.WebGLRenderTarget(1, 1);
  const across = new THREE.WebGLRenderTarget(1, 1, options);
  const material = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: null }, uStep: { value: new THREE.Vector2() }, uStrength: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: BLUR,
    depthTest: false,
    depthWrite: false,
  });
  const triangle = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  const quad = new THREE.Mesh(triangle, material);
  quad.frustumCulled = false;
  const flat = new THREE.Camera();
  const size = new THREE.Vector2();
  const clear = new THREE.Color();

  const pass = (renderer: THREE.WebGLRenderer, from: THREE.Texture, to: THREE.WebGLRenderTarget | null, x: number, y: number) => {
    material.uniforms.uMap!.value = from;
    material.uniforms.uStep!.value.set(x, y);
    renderer.setRenderTarget(to);
    renderer.render(quad, flat);
  };

  return {
    render(renderer, scene, camera) {
      renderer.getDrawingBufferSize(size).multiplyScalar(0.5).floor();
      const w = Math.max(1, size.x);
      const h = Math.max(1, size.y);
      if (bright.width !== w || bright.height !== h) {
        bright.setSize(w, h);
        across.setSize(w, h);
      }
      renderer.getClearColor(clear);
      const alpha = renderer.getClearAlpha();
      const layers = camera.layers.mask;
      camera.layers.set(GLOW_LAYER);
      renderer.setClearColor(0x000000, 1);
      renderer.setRenderTarget(bright);
      renderer.render(scene, camera);
      camera.layers.mask = layers;
      renderer.setClearColor(clear, alpha);

      material.blending = THREE.NoBlending;
      material.uniforms.uStrength!.value = 1;
      pass(renderer, bright.texture, across, 1.3 / w, 0);
      // The second blur goes straight onto the picture, adding to it.
      material.blending = THREE.AdditiveBlending;
      material.uniforms.uStrength!.value = 0.65;
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      pass(renderer, across.texture, null, 0, 1.3 / h);
      renderer.autoClear = auto;
    },
    dispose() {
      bright.dispose();
      across.dispose();
      material.dispose();
      triangle.dispose();
    },
  };
}
