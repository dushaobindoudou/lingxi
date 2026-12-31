import type * as THREE from 'three';
import type { HumanCharacterBundle } from './human-toon-shader.ts';

interface ProgramHandle {
  getUniforms(): unknown;
  getAttributes(): unknown;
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
 * Compile a freshly upgraded character's programs while it is still hidden behind the
 * particle/loading state. Three's compileAsync queues links through
 * KHR_parallel_shader_compile and resolves once every material is ready, so the
 * materialize (particle -> solid) transition does not block on first draw or on
 * preparePicking's variant compilation.
 */
export async function prewarmHumanBundle(
  renderer: THREE.WebGLRenderer | null | undefined,
  camera: THREE.Camera,
  bundle: HumanCharacterBundle,
  withPicking = true,
): Promise<void> {
  if (!renderer) return;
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
  if (!withPicking) return;
  try {
    await bundle.preparePickingAsync(renderer, camera);
  } catch {
    // picker.prepare() still runs lazily on first pick if the prewarm fails.
  }
}
