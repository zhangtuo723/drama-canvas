import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { loadDirectorRig } from "../test-support/director-rig.js";

test("the articulated mannequin uses rigid shells and visible joint hardware", async () => {
  const { rig, scene } = await loadDirectorRig();
  scene.updateMatrixWorld(true);
  const shells = [];
  const hardware = [];
  scene.traverse((object) => {
    if (!object.isSkinnedMesh) return;
    const parts =
      object.material.userData.actorTint === false ? hardware : shells;
    parts.push(object);
  });
  assert.ok(shells.length, "missing tinted body shells");
  assert.ok(hardware.length, "missing fixed-color joint hardware");

  // Sharing a single binding across each rigid triangle prevents the shoulder
  // and hip surface from collapsing when both sides of a joint rotate apart.
  for (const { geometry } of [...shells, ...hardware]) {
    const ids = geometry.getAttribute("skinIndex");
    const weights = geometry.getAttribute("skinWeight");
    for (let i = 0; i < geometry.index.count; i += 3) {
      const expected = ids.getX(geometry.index.getX(i));
      for (let corner = 0; corner < 3; corner++) {
        const vertex = geometry.index.getX(i + corner);
        assert.equal(weights.getX(vertex), 1);
        assert.equal(ids.getX(vertex), expected);
      }
    }
  }

  const partNames = ["Arm", "Forearm", "Hand", "Thigh", "Calf", "Foot"];
  const joints = ["left", "right"].flatMap((side) =>
    partNames.map((part) => side + part),
  );
  const jointPoints = new Map(
    joints.map((id) => [
      id,
      scene
        .getObjectByName(rig.DIRECTOR_ACTOR_BONES[id])
        .getWorldPosition(new Vector3()),
    ]),
  );
  const point = new Vector3();
  for (const mesh of hardware) {
    const { index } = mesh.geometry;
    for (let i = 0; i < index.count && jointPoints.size; i++) {
      mesh
        .getVertexPosition(index.getX(i), point)
        .applyMatrix4(mesh.matrixWorld);
      for (const [name, pivot] of jointPoints) {
        if (point.distanceToSquared(pivot) <= 0.065 ** 2)
          jointPoints.delete(name);
      }
    }
  }
  assert.deepEqual([...jointPoints.keys()], [], "unmodeled visible joints");
});
