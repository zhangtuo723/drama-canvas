import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Group, Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));

export async function loadDirectorModules(paths) {
  return Promise.all(paths.map(async (url) =>
    (await runnerImport(path.resolve(root, "." + url), { root, configFile: false })).module
  ));
}

export async function loadDirectorRig() {
  const [rig, runtime] = await loadDirectorModules([
    "/web/director/lib/actor-rig.ts",
    "/web/director/lib/actor-rig-runtime.ts",
  ]);
  const bytes = await readFile(new URL("../public/models/director/ue-mannequin-retopology.glb", import.meta.url));
  const loader = new GLTFLoader();
  loader.register(() => ({
    name: "offline-rig-textures",
    loadTexture: async () => new Texture(),
  }));
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "");
  const rest = runtime.captureDirectorActorRestPose(scene);
  const placementGroup = new Group();
  placementGroup.add(scene);
  const apply = (options) => {
    const description = rig.describeDirectorActor(options);
    const placement = runtime.resolveDirectorActorPlacement(scene, rest, description);
    placementGroup.scale.setScalar(placement.scale);
    scene.position.set(...placement.position);
    runtime.applyDirectorActorRig(scene, rest, description);
    return description;
  };
  return { rig, runtime, scene, rest, placementGroup, apply };
}
