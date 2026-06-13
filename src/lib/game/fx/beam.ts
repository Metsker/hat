import { Mesh, MeshGeometry, Shader } from 'pixi.js';
import type { Container } from 'pixi.js';

/**
 * A directional "solar lance" beam, rendered with a custom mesh shader.
 *
 * The geometry is a unit quad - x in [0,1] runs from the sigil to the tip, y in
 * [-0.5,0.5] runs across the beam - scaled to length x width and rotated to the
 * firing angle. The scene graph does the positioning, so the beam scrolls and
 * zooms with the world like every other FX (the mesh lives in the same overlay
 * container as the pooled sprites).
 *
 * The fragment shader paints a procedural plasma lance in the quad's local UV:
 * a white-hot core, a soft tinted bloom that tapers to a point, energy streaming
 * outward, and a shock front that lances to the tip as the shot ignites. Output
 * is premultiplied for additive blending so the beam reads as a light source.
 *
 * Custom mesh shaders bypass batching; PixiJS still feeds every mesh the scene
 * transform through the shared `globalUniforms` (uProjectionMatrix /
 * uWorldTransformMatrix) and a per-mesh `uTransformMatrix` (see GlMeshAdaptor /
 * MeshPipe), which is why the vertex declares those plain uniforms verbatim. The
 * beam's own uniforms avoid the reserved names `uColor`/`uRound` to dodge the
 * local-uniform group, hence `uBeamColor`.
 */

const BEAM_VERTEX = `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}
`;

const BEAM_FRAGMENT = `
in vec2 vUV;
out vec4 finalColor;

uniform float uTime;      // seconds, drives the streaming plasma
uniform float uProgress;  // 0..1 over the shot's life
uniform float uSeed;      // per-beam phase so overlapping shots differ
uniform vec3 uBeamColor;  // element tint, 0..1

float hash(float n) { return fract(sin(n) * 43758.5453123); }

void main(void) {
  float along = vUV.x;               // 0 at the sigil, 1 at the tip
  float across = vUV.y * 2.0 - 1.0;  // -1..1, 0 = centreline

  // Lance silhouette: full width at the muzzle, narrowing to a point.
  float taper = mix(1.0, 0.16, smoothstep(0.2, 1.0, along));
  float d = abs(across) / taper;
  float halo = exp(-d * d * 2.3);    // soft tinted bloom
  float core = exp(-d * d * 18.0);   // tight white-hot core

  // Length envelope: fade in at the muzzle, soften the tip to a point.
  float lengthEnv = smoothstep(0.0, 0.05, along) * (1.0 - smoothstep(0.8, 1.04, along));

  // Streaming energy flowing toward the tip - the solar / space identity.
  float t = uTime * 3.0 + uSeed * 6.2831;
  float flow = sin(along * 30.0 - t * 4.0) * 0.5 + 0.5;
  float flow2 = sin(along * 12.0 - t * 2.1 + across * 3.0) * 0.5 + 0.5;
  float grain = hash(floor(along * 64.0) + floor(t * 9.0) + uSeed * 50.0);
  float energy = 0.62 + 0.24 * flow + 0.18 * flow2 + 0.08 * grain;

  // A shock front that lances out to the tip in the first instants of the shot.
  float frontPos = uProgress * 1.5;
  float fa = (along - frontPos) * 6.5;
  float shock = exp(-fa * fa) * (1.0 - smoothstep(0.0, 0.45, uProgress));

  // Fire envelope: a hot burst, then the bar settles and fades out.
  float ignite = smoothstep(0.0, 0.12, uProgress);
  float fade = 1.0 - smoothstep(0.5, 1.0, uProgress);

  float body = (halo * 0.7 + core * 1.7) * energy * lengthEnv;
  float intensity = (body * ignite + shock * core * 2.4) * fade;

  // Whiten the hot core and shock front; keep the bloom in the element's colour.
  vec3 col = mix(uBeamColor, vec3(1.0), clamp(core * 0.85 + shock, 0.0, 1.0));
  col *= 0.65 + 0.45 * energy;

  finalColor = vec4(col * intensity, intensity); // premultiplied for additive
}
`;

/** One unit quad shared across every beam mesh (positions reference-counted). */
let sharedGeometry: MeshGeometry | null = null;
function beamGeometry(): MeshGeometry {
  if (sharedGeometry) return sharedGeometry;
  sharedGeometry = new MeshGeometry({
    positions: new Float32Array([0, -0.5, 1, -0.5, 1, 0.5, 0, 0.5]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3])
  });
  return sharedGeometry;
}

export interface BeamUniforms {
  uTime: number;
  uProgress: number;
  uSeed: number;
  uBeamColor: Float32Array;
}

interface BeamUniformResource {
  uniforms: BeamUniforms;
}

interface BeamShader extends Shader {
  resources: Shader['resources'] & {
    beamUniforms: BeamUniformResource;
  };
}

/** A pooled beam: its mesh (typed as the scene node FxLayer drives), its live
 *  uniforms, and a teardown that spares the shared geometry. */
export interface BeamHandle {
  mesh: Container;
  uniforms: BeamUniforms;
  destroy(): void;
}

export function makeBeam(): BeamHandle {
  // Pixi wraps the named literal resource into a UniformGroup; this narrows the
  // resource we just declared so the uniform writes are typed (cf. Dungeon.ts).
  const shader = Shader.from({
    gl: { vertex: BEAM_VERTEX, fragment: BEAM_FRAGMENT },
    resources: {
      beamUniforms: {
        uTime: { value: 0, type: 'f32' },
        uProgress: { value: 0, type: 'f32' },
        uSeed: { value: 0, type: 'f32' },
        uBeamColor: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' }
      }
    }
  }) as BeamShader;

  const mesh = new Mesh({ geometry: beamGeometry(), shader });
  mesh.blendMode = 'add';
  mesh.visible = false;

  return {
    mesh,
    uniforms: shader.resources.beamUniforms.uniforms,
    destroy() {
      mesh.destroy(); // no geometry flag - the shared quad outlives this beam
      shader.destroy();
    }
  };
}
