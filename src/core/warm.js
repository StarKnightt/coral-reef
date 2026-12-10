// Shaders made in the background, one at a time: three's renderer cannot precompile two things at once.
let chain = Promise.resolve();

/**
 * Compiles `object`'s shaders for this camera and scene after whatever was asked for before it. Every
 * compileAsync on the renderer should come through here: two at once trip over each other inside three.
 * `around.before` runs just before the compile is started, and `around.after` straight after: three finds
 * what there is to compile when it is started, so anything shown only for that (hidden meshes, instance
 * counts) is set up and put back there.
 */
export const warm = (renderer, object, camera, scene, around = null) => {
  chain = chain.then(() => {
    around?.before?.();
    let done;
    try { done = renderer.compileAsync(object, camera, scene); } finally { around?.after?.(); }
    return done;
  }).catch((e) => console.error(e));
  return chain;
};
