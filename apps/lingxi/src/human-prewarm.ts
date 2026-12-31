import * as THREE from 'three';
import type { HumanCharacterBundle } from './human-toon-shader.ts';

interface ProgramHandle {
  getUniforms(): unknown;
  getAttributes(): unknown;
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

// Tiny reusable 4x4 offscreen render target per renderer to force Metal/WebGL PSO, VAO,
// bone-texture and uniform upload while the incoming character is still hidden behind particles.
const prewarmTargets = new WeakMap<THREE.WebGLRenderer, THREE.WebGLRenderTarget>();
function getPrewarmTarget(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  let rt = prewarmTargets.get(renderer);
  if (!rt) {
    rt = new THREE.WebGLRenderTarget(4, 4, {
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    prewarmTargets.set(renderer, rt);
  }
  return rt;
}

/** Collect every GPU texture referenced by a character's materials (standard props + shader uniforms). */
function collectBundleTextures(bundle: HumanCharacterBundle): THREE.Texture[] {
  const seen = new Set<THREE.Texture>();
  const inspectMaterial = (mat: THREE.Material | null | undefined) => {
    if (!mat) return;
    if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
      for (const uniform of Object.values(mat.uniforms)) {
        const v = uniform?.value;
        if (v instanceof THREE.Texture) seen.add(v);
      }
    }
    for (const value of Object.values(mat as unknown as Record<string, unknown>)) {
      if (value instanceof THREE.Texture) seen.add(value);
    }
  };
  for (const m of bundle.toonMaterials) inspectMaterial(m);
  for (const m of bundle.outlineMaterials) inspectMaterial(m);
  bundle.root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) inspectMaterial(m);
  });
  return Array.from(seen);
}

/**
 * Force first-use program introspection (uniform/attribute lists, and in dev the shader
 * diagnostics) while the character is still hidden behind the particle state, so the
 * first visible frame does not pay for it.
 */
function warmPrograms(renderer: THREE.WebGLRenderer, materials: Iterable<THREE.Material>): void {
  const properties = (renderer as unknown as {
    properties?: { get(material: THREE.Material): { currentProgram?: ProgramHandle | null } };
  }).properties;
  if (!properties) return;
  for (const material of materials) {
    try {
      const program = properties.get(material)?.currentProgram;
      program?.getUniforms();
      program?.getAttributes();
    } catch {
      // ignored: lazy initialization will happen on first draw instead
    }
  }
}

/**
 * Execute one real 4x4 offscreen draw of the unattached bundle so ANGLE/Metal compiles
 * Pipeline State Objects (PSOs), uploads SkinnedMesh bone textures, and binds VAOs before
 * `bundle.root.visible` flips to `true` during particle-to-solid handoff.
 */
function warmOffscreenDraw(
  renderer: THREE.WebGLRenderer,
  camera: THREE.Camera,
  bundle: HumanCharacterBundle,
): void {
  if (bundle.root.parent) return; // only run on detached bundle before attaching to main scene
  const rt = getPrewarmTarget(renderer);
  const tempScene = new THREE.Scene();
  const prevVisible = bundle.root.visible;
  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  // Save transition uniforms so the offscreen draw exercises the active materialize branch.
  const firstMat = bundle.toonMaterials[0];
  const prevTransMode = firstMat?.uniforms?.uTransMode?.value;
  const prevTransProg = firstMat?.uniforms?.uTransProgress?.value;
  try {
    bundle.root.visible = true;
    tempScene.add(bundle.root);
    bundle.root.updateMatrixWorld(true);
    bundle.root.traverse((obj) => {
      const skinned = obj as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh && skinned.skeleton) {
        skinned.skeleton.update();
      }
    });
    if (firstMat?.uniforms?.uTransMode) firstMat.uniforms.uTransMode.value = 1;
    if (firstMat?.uniforms?.uTransProgress) firstMat.uniforms.uTransProgress.value = 0.5;
    renderer.setRenderTarget(rt);
    renderer.autoClear = true;
    renderer.render(tempScene, camera);
  } catch {
    // Non-fatal: falls back to lazy PSO creation on first visible draw.
  } finally {
    tempScene.remove(bundle.root);
    bundle.root.visible = prevVisible;
    if (firstMat?.uniforms?.uTransMode && prevTransMode !== undefined) {
      firstMat.uniforms.uTransMode.value = prevTransMode;
    }
    if (firstMat?.uniforms?.uTransProgress && prevTransProg !== undefined) {
      firstMat.uniforms.uTransProgress.value = prevTransProg;
    }
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
  }
}

/**
 * Compile shaders, spread GPU texture/mipmap uploads across animation frames, and warm
 * Metal PSOs offscreen while the character is still hidden behind the particle state so the
 * particle -> solid handoff runs at a flat 60fps with zero first-frame hitch.
 */
export async function prewarmHumanBundle(
  renderer: THREE.WebGLRenderer | null | undefined,
  camera: THREE.Camera,
  bundle: HumanCharacterBundle,
  withPicking = true,
): Promise<void> {
  if (!renderer) return;

  // 1. Spread 2K/4K texture uploads & mipmap generation across rAF slices (3 textures/frame)
  // so the particle animation stays silky smooth instead of stalling on first visible draw.
  if (typeof renderer.initTexture === 'function') {
    const textures = collectBundleTextures(bundle);
    const BATCH = 3;
    for (let i = 0; i < textures.length; i += BATCH) {
      for (let j = i; j < Math.min(i + BATCH, textures.length); j++) {
        try {
          renderer.initTexture(textures[j]);
        } catch {
          // ignore unloaded/incomplete texture; it will upload once decoded
        }
      }
      if (i + BATCH < textures.length) {
        await nextFrame();
      }
    }
  }

  // 2. Async shader compilation (KHR_parallel_shader_compile)
  try {
    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(bundle.root, camera);
    } else {
      renderer.compile(bundle.root, camera);
    }
  } catch {
    // A failed prewarm only costs a lazy compile on first visible frame.
  }
  warmPrograms(renderer, [...bundle.toonMaterials, ...bundle.outlineMaterials]);

  // 3. Yield one frame, then trigger a tiny 4x4 offscreen draw to bake Metal PSOs & bone textures.
  await nextFrame();
  warmOffscreenDraw(renderer, camera, bundle);

  if (!withPicking) return;
  await nextFrame();
  try {
    await bundle.preparePickingAsync(renderer, camera);
  } catch {
    // picker.prepare() still runs lazily on first pick if the prewarm fails.
  }
}
