import * as THREE from 'three';

// A one-pixel pass through the live toon shaders. The depth buffer chooses
// the visible layer after skinning, hem displacement, shoe motion and clipping.
// Read the original surface coordinates alongside the actual point of contact.
export function createSurfacePicker(root: THREE.Group, sourceShader: string) {
  const target = new THREE.WebGLRenderTarget(1,1,{
    count: 3, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const surfaces: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
  const pickPixel = new THREE.Vector2();
  const passes: THREE.ShaderMaterial[] = [];
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || mesh.name.endsWith('_knitmask')) return;
    const original = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!original.every(m => (m as THREE.ShaderMaterial).fragmentShader === sourceShader)) return;
    const material = (original as THREE.ShaderMaterial[]).map(m => {
      const pass = new THREE.ShaderMaterial({
        vertexShader: m.vertexShader, fragmentShader: sourceShader,
        defines: {...m.defines, SURFACE_PICK: 1}, side: m.side,
        vertexColors: m.vertexColors, blending: THREE.NoBlending,
        uniforms: {...m.uniforms, pickPixel: {value:pickPixel}, surfaceId: {value: surfaces.length + 1}},
      });
      passes.push(pass);
      return pass;
    });
    surfaces.push({mesh, material: Array.isArray(mesh.material) ? material : material[0]});
  });
  const byMesh = new Map(surfaces.map(s => [s.mesh,s.material]));
  const bind = new Float32Array(4), world = new Float32Array(4), chart = new Float32Array(4);
  let prewarmedFor: THREE.WebGLRenderer | null = null;
  const swapIn = () => surfaces.map(({mesh,material}) => {
    const original = mesh.material;
    mesh.material = material;
    return original;
  });
  const restore = (originals: THREE.Mesh['material'][]) => {
    surfaces.forEach(({mesh},i)=>{ mesh.material = originals[i]; });
  };
  function prepare(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    if (prewarmedFor === renderer) return;
    if (!renderer.extensions.has('EXT_color_buffer_float')) return;
    // Submit variants during load to avoid compiling the whole set on pointerdown.
    const previous = renderer.getRenderTarget();
    const originals = swapIn();
    try {
      renderer.setRenderTarget(target);
      renderer.compile(root,camera);
      prewarmedFor = renderer;
    } finally {
      restore(originals);
      renderer.setRenderTarget(previous);
    }
  }
  // Non-blocking variant for the loading phase: keeps the particle state animating
  // while KHR_parallel_shader_compile finishes the pick variants on worker threads.
  async function prepareAsync(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void> {
    if (prewarmedFor === renderer) return;
    if (!renderer.extensions.has('EXT_color_buffer_float')) return;
    if (typeof renderer.compileAsync !== 'function') {
      prepare(renderer, camera);
      return;
    }
    const previous = renderer.getRenderTarget();
    const originals = swapIn();
    try {
      renderer.setRenderTarget(target);
      await renderer.compileAsync(root, camera);
      // Warm uniform/attribute introspection too, not just the link.
      const properties = (renderer as unknown as {
        properties?: { get(m: THREE.Material): { currentProgram?: { getUniforms(): unknown; getAttributes(): unknown } | null } };
      }).properties;
      for (const pass of passes) {
        try {
          const program = properties?.get(pass)?.currentProgram;
          program?.getUniforms();
          program?.getAttributes();
        } catch { /* lazy on first pick */ }
      }
      prewarmedFor = renderer;
    } finally {
      restore(originals);
      renderer.setRenderTarget(previous);
    }
  }

  function pick(renderer: THREE.WebGLRenderer, camera: THREE.Camera, x: number, y: number) {
    if (!renderer.extensions.has('EXT_color_buffer_float')) return undefined;
    const previous = renderer.getRenderTarget();
    const originals = new Map<THREE.Mesh, THREE.Mesh['material']>();
    const hidden: THREE.Mesh[] = [];
    const view = camera.clone();
    camera.updateWorldMatrix(true,false);
    camera.matrixWorld.decompose(view.position,view.quaternion,view.scale);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    pickPixel.set((x+1)*size.x/2,(y+1)*size.y/2);
    // Project just the requested pixel, leaving the host camera untouched.
    view.projectionMatrix.premultiply(new THREE.Matrix4().makeScale(size.x,size.y,1)
      .multiply(new THREE.Matrix4().makeTranslation(-x,-y,0)));
    view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
    try {
      root.traverseVisible(obj => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const pass = byMesh.get(mesh);
        if (!pass) { hidden.push(mesh); return; }
        originals.set(mesh,mesh.material);
        mesh.material = pass;
      });
      for (const mesh of hidden) mesh.visible = false;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(root,view);
      renderer.readRenderTargetPixels(target,0,0,1,1,bind,0,0);
      const surface = surfaces[-bind[3]-1];
      if (!surface) return null;
      renderer.readRenderTargetPixels(target,0,0,1,1,world,0,1);
      renderer.readRenderTargetPixels(target,0,0,1,1,chart,0,2);
      return {
        mesh: surface.mesh, restPoint: new THREE.Vector3().fromArray(bind),
        worldPoint: new THREE.Vector3().fromArray(world), shoe: world[3] < 0,
        materialPoint: new THREE.Vector3().fromArray(chart), stockY: chart[1], stockW: chart[3], member: world[3],
      };
    } finally {
      for (const [mesh,mat] of originals) mesh.material = mat;
      for (const mesh of hidden) mesh.visible = true;
      renderer.setRenderTarget(previous);
    }
  }
  return {pick, prepare, prepareAsync, dispose() {
    target.dispose();
    for (const pass of passes) pass.dispose();
  }};
}

export type SurfacePicker = ReturnType<typeof createSurfacePicker>['pick'];
