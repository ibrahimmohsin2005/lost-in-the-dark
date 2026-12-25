/**
 * The one place dungeon surfaces are lit. A standard PBR material gets the baked
 * torch and flame light (with its direction, so normal maps answer to it), world
 * space texturing, grime where stone meets floor, and darkness over the unknown.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import { MAP_X, MAP_Z } from './lightmap';

const blank = () => {
  const t = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** How many impact lights can burn at once. */
export const FLASHES = 4;

export const uniforms = {
  uTorchL: { value: blank() as THREE.Texture },
  uTorchF: { value: blank() as THREE.Texture },
  uFlameL: { value: blank() as THREE.Texture },
  uFlameF: { value: blank() as THREE.Texture },
  uSoft: { value: blank() as THREE.Texture },
  /** Per cell: r is how far what stands there has faded in, g how far the rock has changed over. */
  uCellMask: { value: blank() as THREE.Texture },
  /** Per cell, how far to the nearest known cell and floor, for the cover. */
  uField: { value: blank() as THREE.Texture },
  uWallBlur: { value: blank() as THREE.Texture },
  uTime: { value: 0 },
  /** Brief lights where stone strikes: a place, and in w its strength, 0 when out. */
  uFlashes: { value: Array.from({ length: FLASHES }, () => new THREE.Vector4()) },
};

export const NOISE = /* glsl */ `
float hash21(vec2 p) { p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float noise21(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise21(p) * 0.55 + noise21(p * 2.13 + 7.1) * 0.3 + noise21(p * 4.7 + 3.3) * 0.15; }
`;

export const BOARD = /* glsl */ `
const vec2 BOARD = vec2(${COLS}.0, ${ROWS}.0);
uniform sampler2D uSoft;
/** 1 on discovered ground and beyond the board, 0 in the unknown. */
float knownAt(vec2 p) {
  vec2 uv = p / BOARD + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  return texture2D(uSoft, uv).r;
}
`;

/** 0..1 of the way there; anything off the board is always there. */
const FADE = (channel: 'r' | 'g') => `(aCell.x < 0.0 ? 1.0 : texture2D(uCellMask, aCell).${channel})`;
const HIDE = (channel: 'r' | 'g') => `if (${FADE(channel)} < 0.5) transformed = vec3(0.0);`;
/** A fine grain that new and old stone share out between them as one takes over. */
const GRAIN = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))';

/** The same hiding for the shadow pass. */
export function hiddenDepth(channel: 'r' | 'g' = 'r') {
  const material = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCellMask = uniforms.uCellMask;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell; uniform sampler2D uCellMask;')
      .replace('#include <project_vertex>', `${HIDE(channel)}\n#include <project_vertex>`);
  };
  material.customProgramCacheKey = () => `depth:${channel}`;
  return material;
}

export interface Surface {
  /** Textured in world space; scale is repeats per cell. */
  maps?: { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture; scale: number; bump?: number };
  /** Has an `aCell` attribute: it fades in when that cell is discovered. */
  hides?: boolean;
  /** Follows the rock's change-over instead: `in` arriving, `out` leaving. */
  rock?: 'in' | 'out';
  /** Its brightness comes from how near the known it lies. */
  cover?: boolean;
  /** Darker and mossier where it meets floor beside a wall. */
  grime?: number;
  /** A coloured edge light, so a figure stands out from the stone. */
  rim?: THREE.Color;
  /** How much of the warm key from the viewer's side a figure takes. */
  key?: number;
  /** Share of the baked torch and flame light taken; figures keep their own colours. */
  take?: [torch: number, flame: number];
  /** Ignore the scanned roughness: dry rock. */
  matte?: boolean;
  /** Moss over what faces the sky. */
  moss?: boolean;
  /** How bright it stays where nothing is known: 0 goes to black, 1 ignores the darkness. */
  unknown?: number;
  /** Its vertex colours fade it out to true black, highlights and all. */
  fades?: boolean;
  /** Instances choose a half of the map with `aHalf`. */
  halves?: boolean;
}

export function dress<M extends THREE.MeshStandardMaterial>(material: M, surface: Surface = {}): M {
  const { maps, hides, rock, cover, grime = 0, rim, key = 1, take = [1, 1], matte, moss: mossy, unknown = 0, fades, halves } = surface;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (maps)
      Object.assign(shader.uniforms, {
        uDiff: { value: maps.diff },
        uNor: { value: maps.nor },
        uArm: { value: maps.arm },
        uScale: { value: maps.scale },
        uBump: { value: maps.bump ?? 1.2 },
      });
    if (rim) shader.uniforms.uRim = { value: rim };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vDW;
${hides ? 'attribute vec2 aCell; uniform sampler2D uCellMask; varying float vFade;' : ''}
${cover ? `uniform sampler2D uField;` : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `${hides ? (rock === 'out' ? '' : HIDE(rock ? 'g' : 'r')) : ''}
${hides ? `vFade = ${FADE(rock ? 'g' : 'r')};` : ''}
#include <project_vertex>
vec4 dw = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
dw = instanceMatrix * dw;
#endif
vDW = (modelMatrix * dw).xyz;`,
      );

    if (cover)
      shader.vertexShader = shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
{
  vec2 near_ = texture2D(uField, position.xz / vec2(${COLS}.0, ${ROWS}.0) + 0.5).rg;
  vColor.rgb *= clamp((3.6 - near_.r) / 2.6, 0.0, 1.0) * clamp((near_.g - 0.9) / 1.3, 0.0, 1.0);
}`,
      );

    if (halves)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aHalf;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv.x += aHalf;');

    let fragment = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
varying vec3 vDW;
uniform sampler2D uTorchL, uTorchF, uFlameL, uFlameF, uWallBlur;
uniform float uTime;
uniform vec4 uFlashes[${FLASHES}];
${rim ? 'uniform vec3 uRim;' : ''}
${hides ? 'varying float vFade;' : ''}
${maps ? 'uniform sampler2D uDiff, uNor, uArm; uniform float uScale, uBump;' : ''}
${NOISE}
${BOARD}
const vec2 MAP = vec2(${MAP_X}.0, ${MAP_Z}.0);`,
    );

    if (hides)
      fragment = fragment.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if (vFade < 0.999 ${rock === 'out' ? '|| true' : ''}) { if (${GRAIN} ${rock === 'out' ? '<' : '>='} vFade) discard; }`,
      );

    if (maps) {
      fragment = fragment
        .replace(
          '#include <map_fragment>',
          `vec3 face_ = cross(dFdx(vDW), dFdy(vDW));
vec3 wn = face_ / max(length(face_), 1e-12);
vec3 tw = pow(abs(wn), vec3(6.0)); tw /= max(tw.x + tw.y + tw.z, 1e-4);
vec3 tp = vDW * uScale;
#ifdef USE_INSTANCING_COLOR
tp += vColor.rgb * 17.0;
#endif
vec2 ux = tp.zy, uy = tp.xz, uz = tp.xy;
vec3 albedo = texture2D(uDiff, ux).rgb * tw.x + texture2D(uDiff, uy).rgb * tw.y + texture2D(uDiff, uz).rgb * tw.z;
vec3 arm = texture2D(uArm, ux).rgb * tw.x + texture2D(uArm, uy).rgb * tw.y + texture2D(uArm, uz).rgb * tw.z;
// Broad blotches, so no repeat of the scan can be picked out.
albedo *= 0.68 + 0.66 * fbm(vDW.xz * 0.55 + vDW.y * 1.3);
albedo = mix(albedo, albedo * vec3(1.18, 1.0, 0.8), smoothstep(0.45, 0.8, fbm(vDW.xz * 0.21 + 9.0)) * 0.6);
diffuseColor.rgb *= albedo * mix(0.45, 1.0, arm.r);
// Damp, dirty patches: darker and glossier.
float damp = smoothstep(0.62, 0.78, fbm(vDW.xz * 0.8 + 31.0)) * step(0.5, wn.y) * step(vDW.y, 0.1);
diffuseColor.rgb *= 1.0 - damp * 0.45;
arm.g *= 1.0 - damp * 0.6;
float soil = smoothstep(0.45, 0.75, fbm(vDW.xz * 0.45 + 57.0)) * step(0.5, wn.y) * step(vDW.y, 0.1);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.62, 0.45), soil);
${
  mossy
    ? `float patch_ = smoothstep(0.66, 0.84, fbm(vDW.xz * 0.55 + 3.0) + 0.25 * fbm(vDW.xz * 4.0) - 0.08) * smoothstep(0.55, 0.85, wn.y);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.066, 0.028) * (0.5 + 1.4 * fbm(vDW.xz * 9.0)), patch_ * 0.85);
arm.g = mix(arm.g, 1.0, patch_);`
    : ''
}`,
        )
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = ${matte ? '1.0' : 'clamp(roughness * arm.g, 0.3, 1.0)'};`)
        .replace(
          '#include <normal_fragment_maps>',
          `{
  vec3 gn = inverseTransformDirection(normal, viewMatrix);
  vec3 nx = texture2D(uNor, ux).xyz * 2.0 - 1.0;
  vec3 ny = texture2D(uNor, uy).xyz * 2.0 - 1.0;
  vec3 nz = texture2D(uNor, uz).xyz * 2.0 - 1.0;
  nx.xy *= uBump; ny.xy *= uBump; nz.xy *= uBump;
  vec3 bent = vec3(0.0, nx.y, nx.x) * tw.x + vec3(ny.x, 0.0, ny.y) * tw.y + vec3(nz.x, nz.y, 0.0) * tw.z;
  normal = normalize(mat3(viewMatrix) * (gn + bent));
}`,
        );
    }

    fragment = fragment
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
vec3 worldN = inverseTransformDirection(geometryNormal, viewMatrix);
float grime = 0.0;
{
  vec2 bu = vDW.xz / BOARD + 0.5;
  float near = texture2D(uWallBlur, bu).r;
  grime = ${grime.toFixed(2)} * (1.0 - smoothstep(0.02, 0.55, vDW.y)) * smoothstep(0.08, 0.6, near);
  float moss = grime * smoothstep(0.42, 0.7, fbm(vDW.xz * 1.7 + vDW.y * 2.0));
  vec3 kept = material.diffuseColor;
  material.diffuseColor = mix(material.diffuseColor * (1.0 - grime * 0.72), vec3(0.018, 0.032, 0.008), moss);
  float shrink = dot(material.diffuseColor, vec3(0.333)) / max(dot(kept, vec3(0.333)), 1e-4);
  reflectedLight.directDiffuse *= shrink;
  reflectedLight.indirectDiffuse *= shrink;
  material.diffuseContribution = material.diffuseColor * (1.0 - metalnessFactor);
}
{
  vec2 lp = (vDW.xz + worldN.xz * 0.22) / MAP + 0.5;
  float flick = 0.9 + 0.2 * noise21(floor(vDW.xz * 0.32) * 13.0 + uTime * 5.0);
  IncidentLight baked;
  baked.visible = true;
  vec3 torch = texture2D(uTorchL, lp).rgb * flick;
  vec3 flame = texture2D(uFlameL, lp).rgb * (0.94 + 0.12 * noise21(vec2(uTime * 9.0, 3.0)));
  vec3 high = vec3(1.0) * (1.0 - 0.45 * smoothstep(1.5, 3.2, vDW.y));
  for (int i = 0; i < 2; i++) {
    vec3 irradiance = (i == 0 ? torch : flame) * high;
    if (irradiance.r + irradiance.g + irradiance.b < 0.002) continue;
    vec3 f = (i == 0 ? texture2D(uTorchF, lp) : texture2D(uFlameF, lp)).xyz;
    vec3 toLight = normalize(vec3(f.x, max(f.z - vDW.y, 0.25), f.y));
    baked.direction = normalize(mat3(viewMatrix) * toLight);
    baked.color = irradiance * 3.4 * (i == 0 ? ${take[0].toFixed(2)} : ${take[1].toFixed(2)});
    RE_Direct(baked, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    reflectedLight.indirectDiffuse += irradiance * material.diffuseColor * 0.16 * (i == 0 ? ${take[0].toFixed(2)} : ${take[1].toFixed(2)});
  }
}
for (int i = 0; i < ${FLASHES}; i++) {
  if (uFlashes[i].w <= 0.0) continue;
  vec3 to = uFlashes[i].xyz - vDW;
  float reach = uFlashes[i].w / (1.0 + dot(to, to) * 0.11);
  // Never on ground nobody has seen.
  reflectedLight.indirectDiffuse += vec3(1.0, 0.6, 0.28) * reach * (0.5 + max(dot(worldN, normalize(to)), 0.0)) * material.diffuseColor * knownAt(vDW.xz);
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `${
          rim
            ? `outgoingLight += uRim * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.5) * 0.9;
// A warm key from the viewer's side, so a face never turns into a silhouette.
vec3 sun = normalize(mat3(viewMatrix) * vec3(0.35, 0.75, 0.6));
outgoingLight += diffuseColor.rgb * vec3(1.0, 0.9, 0.78) * (0.2 + 0.85 * saturate(dot(geometryNormal, sun))) * ${key.toFixed(2)};`
            : ''
        }
#include <opaque_fragment>
gl_FragColor.rgb *= mix(${unknown.toFixed(2)}, 1.0, smoothstep(0.05, 0.95, knownAt(vDW.xz + worldN.xz * 0.3)));
${fades ? 'gl_FragColor.rgb *= smoothstep(0.0, 0.55, vColor.r);' : ''}
// A sliver seen edge on can come out as not-a-number or blinding, and bloom makes a lamp of it.
if (!(dot(gl_FragColor.rgb, vec3(1.0)) < 24.0)) gl_FragColor.rgb = vec3(0.0);`,
      );
    shader.fragmentShader = fragment;
  };
  material.customProgramCacheKey = () => `dungeon:${key}:${rock}:${cover}:${Boolean(maps)}:${Boolean(hides)}:${grime}:${Boolean(rim)}:${take}:${matte}:${mossy}:${unknown}:${fades}:${halves}`;
  return material;
}
