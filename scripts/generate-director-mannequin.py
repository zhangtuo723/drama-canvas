"""Build Drama Canvas's original, neutral studio mannequin using only Python 3.

Run `python scripts/generate-director-mannequin.py` from any directory.
The script takes no model, texture, calibration or network inputs. Original
metre-valued cross-sections define the shell, bevels, ball joints and sockets.
Every rigid component attaches to one bone. Skin weights, vertex normals,
inverse bind matrices and a self-contained glTF 2.0 binary are derived here.

The standing figure is 1.75 m tall. Y is up, +Z is forward, +X is the actor's
left. Each limb joint's local X follows the segment. Local Z on hips and knees
projects world -X, while local Z on shoulders and elbows projects world +X.
Positive hip Z lifts the thigh forward, negative knee Z folds the heel back,
and negative elbow Z brings the hand forward. Positive finger Z closes the
four long fingers toward the palm. Spinal local X, Y, Z point up, forward,
left respectively. The retained bone identifiers are the editor's interface.
"""

import json
import math
import struct
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public/models/director/drama-mannequin.glb"


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    x, y, z = a
    u, v, w = b
    return (y * w - z * v, z * u - x * w, x * v - y * u)


def unit(v):
    length = math.sqrt(dot(v, v))
    if length < 1e-12:
        raise ValueError("A direction has no length")
    return tuple(x / length for x in v)


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def project(basis, v):
    return tuple(dot(axis, v) for axis in basis)


def frame(along, normal_hint):
    x = unit(along)
    y = unit(cross(normal_hint, x))
    return (x, y, cross(x, y))


def quaternion(basis):
    # Rotation columns, converted via the numerically strongest diagonal.
    rows = tuple(zip(*basis))
    m = rows
    trace = m[0][0] + m[1][1] + m[2][2]
    if trace > 0:
        s = 2 * math.sqrt(1 + trace)
        return [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s,
                (m[1][0] - m[0][1]) / s, s / 4]
    i = max(range(3), key=lambda k: m[k][k])
    j, k = (i + 1) % 3, (i + 2) % 3
    s = 2 * math.sqrt(1 + m[i][i] - m[j][j] - m[k][k])
    q = [0, 0, 0, (m[k][j] - m[j][k]) / s]
    q[i], q[j], q[k] = s / 4, (m[j][i] + m[i][j]) / s, (m[k][i] + m[i][k]) / s
    return q


class Skeleton:
    def __init__(self):
        self.nodes = []
        self.points = []
        self.bases = []
        self.keys = {}

    def joint(self, key, name, parent, position, basis):
        index = len(self.nodes)
        self.keys[key] = index
        if parent is None:
            local, rotation = position, basis
        else:
            parent_index = self.keys[parent]
            parent_basis = self.bases[parent_index]
            self.nodes[parent_index].setdefault("children", []).append(index)
            local = project(parent_basis, sub(position, self.points[parent_index]))
            rotation = tuple(project(parent_basis, axis) for axis in basis)
        self.nodes.append({"name": name, "translation": local, "rotation": quaternion(rotation)})
        self.points.append(position)
        self.bases.append(basis)

    def point(self, key):
        return self.points[self.keys[key]]

    def inverse_binds(self):
        result = []
        for point, basis in zip(self.points, self.bases):
            matrix = []
            for components in zip(*basis):
                matrix.extend([*components, 0])
            matrix.extend([-dot(axis, point) for axis in basis] + [1])
            result.extend(matrix)
        return result


def build_rig():
    rig = Skeleton()
    upright = frame((0, 1, 0), (1, 0, 0))
    central = [
        ("pelvis", "Bip001_Pelvis_03", None, (0, .912, -.005)),
        ("torso", "Bip001_Spine1_05", "pelvis", (0, 1.115, -.010)),
        ("neck", "Bip001_Neck_06", "torso", (0, 1.445, -.008)),
        ("head", "Bip001_Head_055", "neck", (0, 1.521, .002)),
        ("crown", "Bip001_HeadNub_056", "head", (0, 1.750, .003)),
    ]
    for key, name, parent, p in central:
        rig.joint(key, name, parent, p, upright)

    for code, side, s in [("L", "left", 1), ("R", "right", -1)]:
        n = 0 if s == 1 else 24
        stem = "Bip001_" + code + "_"
        shoulder = (s * .194, 1.416, -.004)
        elbow = (s * .246, 1.135, -.019)
        wrist = (s * .254, .897, .020)
        palm = (s * .256, .815, .027)
        clav = (s * .051, 1.431, .006)
        for key, public, id_num, parent, p, end, hint in [
            ("Clavicle", "Clavicle", 7 + n, "torso", clav, shoulder, (0, 0, 1)),
            ("Arm", "UpperArm", 8 + n, side + "Clavicle", shoulder, elbow, (1, 0, 0)),
            ("Forearm", "Forearm", 9 + n, side + "Arm", elbow, wrist, (1, 0, 0)),
            ("Hand", "Hand", 10 + n, side + "Forearm", wrist, palm, (1, 0, 0)),
        ]:
            suffix = "0" + str(id_num)
            rig.joint(side + key, stem + public + "_" + suffix, parent, p, frame(sub(end, p), hint))

        hip = (s * .099, .913, -.004)
        knee = (s * .106, .489, .029)
        ankle = (s * .106, .080, -.020)
        ball = (s * .112, .036, .109)
        toe = (s * .114, .030, .167)
        for key, name, parent, p, end in [
            ("Thigh", stem + "Thigh_0" + str(57 if s == 1 else 61), "pelvis", hip, knee),
            ("Calf", stem + "Calf_0" + str(58 if s == 1 else 62), side + "Thigh", knee, ankle),
            ("Foot", stem + "Foot_0" + str(59 if s == 1 else 63), side + "Calf", ankle, ball),
            ("Toe", "DC_" + code + "_Toe", side + "Foot", ball, toe),
            ("ToeTip", stem + "Toe0Nub_0" + str(60 if s == 1 else 65), side + "Toe", toe, add(toe, (0, 0, .01))),
        ]:
            rig.joint(side + key, name, parent, p, frame(sub(end, p), (-1, 0, 0)))

        # Five rays leave a cupped palm. The leading ray is the opposed thumb.
        for f, (start_y, start_z, length) in enumerate([
            (.865, .060, .056), (.817, .057, .070), (.814, .0365, .078),
            (.815, .0155, .072), (.820, -.003, .057),
        ]):
            chain = []
            for t in [0, .43, .76, 1]:
                x = .254 - (.016 if f == 0 else .012) * t * t
                z = start_z + (.043 if f == 0 else .003 * (2 - f)) * t
                chain.append((s * x, start_y - length * t, z))
            for j, p in enumerate(chain):
                end = chain[min(3, j + 1)]
                along = sub(end, p) if j < 3 else sub(p, chain[j - 1])
                base = 11 + 4 * f + n
                prefix = "Bones_" + code + "_Finger" + str(f)
                name = (prefix + (str(j) if j else "") + "_0" + str(base + j)
                        if j < 3 else stem + "Finger" + str(f) + "Nub_0" + str(base + j))
                parent = side + "Hand" if j == 0 else f"{side}Digit{f}_{j - 1}"
                rig.joint(f"{side}Digit{f}_{j}", name, parent, p, frame(along, (0, 0, -s)))
    return rig


class Surface:
    def __init__(self, rig):
        self.rig = rig
        self.points, self.influences, self.faces, self.graphite = [], [], [], []

    def vertex(self, p, blend):
        i = len(self.points)
        self.points.append(p)
        self.influences.append([(self.rig.keys[b], w) for b, w in blend])
        return i

    def loft(self, rows, sample, count):
        rings = []
        for row in rows:
            rings.append([self.vertex(*sample(row, math.tau * i / count)) for i in range(count)])
        for lo, hi in zip(rings, rings[1:]):
            for i in range(count):
                j = (i + 1) % count
                self.faces.extend([(lo[i], hi[i], hi[j]), (lo[i], hi[j], lo[j])])
        for ring, bottom in [(rings[0], True), (rings[-1], False)]:
            center = tuple(sum(self.points[i][d] for i in ring) / count for d in range(3))
            center_id = len(self.points)
            self.points.append(center)
            self.influences.append(self.influences[ring[0]])
            for i in range(count):
                a, b = ring[i], ring[(i + 1) % count]
                self.faces.append((center_id, a, b) if bottom else (center_id, b, a))

    def vertical(self, rows, influence, count=16, power=1.0):
        # Each authored row: height, centre X/Z, transverse and sagittal radii.
        def sample(row, angle):
            y, x, z, rx, rz = row
            p = (x + rx * signed_power(math.cos(angle), power), y,
                 z + rz * signed_power(math.sin(angle), power))
            return p, influence(p)
        self.loft(rows, sample, count)

    def normals(self):
        accum = [(0, 0, 0)] * len(self.points)
        for a, b, c in self.faces + self.graphite:
            normal = cross(sub(self.points[b], self.points[a]), sub(self.points[c], self.points[a]))
            for i in (a, b, c):
                accum[i] = add(accum[i], normal)
        return [unit(n) for n in accum]


def signed_power(value, exponent):
    return math.copysign(abs(value) ** exponent, value)


def color_joint(mesh, start):
    # Material groups use distinct index buffers over one vertex/weight table.
    # A whole shell or a whole joint is rigid. No triangle spans moving parts.
    mesh.graphite.extend(mesh.faces[start:])
    del mesh.faces[start:]


def ball(mesh, bone, center, radii, rings=11, count=20):
    x, y, z = center
    rx, ry, rz = radii
    rows = []
    for j in range(rings):
        a = math.pi * ((j + .28) / (rings - .44) - .5)
        rows.append((y + ry * math.sin(a), x, z, rx * math.cos(a), rz * math.cos(a)))
    first = len(mesh.faces)
    mesh.vertical(rows, lambda p: [(bone, 1)], count)
    color_joint(mesh, first)


def limb(mesh, bone, end, rows, count=22):
    # Rows run from the proximal pivot to the distal pivot. Radius and the
    # fore/aft offset vary independently along that line. Closely spaced
    # rows define the rolled lip over the dark bearing at each end.
    a, b = mesh.rig.point(bone), mesh.rig.point(end)
    up = unit(sub(a, b))
    front = unit(cross((1, 0, 0), up))
    across = unit(cross(up, front))

    def sample(row, angle):
        t, rx, rz, bias = row
        dx = rx * math.cos(angle)
        dz = bias + rz * math.sin(angle)
        p = tuple(c + x * dx + z * dz for c, x, z in zip(mix(a, b, t), across, front))
        return p, [(bone, 1)]
    mesh.loft(reversed(rows), sample, count)


def torso_shell(mesh, bone, rows, power=.90):
    # y denotes the centre-front edge; rise is the height at the sides.
    # Arched seams interlock the breastplate, belly and pelvis without
    # the hard horizontal bands that a stack of cylinders would produce.
    def sample(row, angle):
        y, rx, rz, cz, rise = row
        u, v = math.cos(angle), math.sin(angle)
        p = (rx * signed_power(u, power), y + rise * abs(u)**1.65, cz + rz * signed_power(v, power))
        return p, [(bone, 1)]
    mesh.loft(rows, sample, 36)


def body(mesh):
    # Sculpted chest, an inset flexible waist, and a short separate hip yoke.
    torso_shell(mesh, "torso", [
        (1.193, .118, .078, -.007, -.042), (1.196, .128, .086, -.007, -.042),
        (1.202, .134, .093, -.007, -.042), (1.217, .139, .099, -.007, -.042),
        (1.257, .148, .108, -.006, -.038), (1.306, .160, .117, -.005, -.029),
        (1.354, .169, .119, -.004, -.020), (1.392, .175, .113, -.004, -.014),
        (1.422, .177, .101, -.005, -.012), (1.439, .174, .091, -.007, -.014),
        (1.451, .166, .080, -.009, -.014), (1.459, .146, .072, -.010, -.014),
        (1.463, .112, .064, -.011, -.009), (1.463, .071, .054, -.010, -.004),
        (1.460, .052, .048, -.010, 0)])
    torso_shell(mesh, "pelvis", [
        (1.006, .092, .072, -.007, .020), (1.009, .104, .083, -.007, .020),
        (1.017, .111, .088, -.006, .020), (1.033, .114, .093, -.005, .019),
        (1.064, .112, .094, -.004, .009), (1.096, .112, .094, -.005, -.002),
        (1.127, .115, .092, -.006, -.016), (1.150, .117, .089, -.007, -.024),
        (1.159, .115, .085, -.007, -.027), (1.164, .108, .078, -.007, -.028)])
    torso_shell(mesh, "pelvis", [
        (.838, .117, .050, -.006, .094), (.842, .132, .064, -.006, .091),
        (.850, .146, .077, -.006, .086), (.867, .157, .090, -.006, .077),
        (.892, .165, .101, -.007, .063), (.923, .166, .110, -.008, .045),
        (.949, .157, .110, -.009, .034), (.965, .145, .104, -.009, .028),
        (.973, .132, .095, -.009, .026), (.977, .120, .086, -.009, .026)], .86)
    # Inset the entire waist bearing past the rolled edge of the shell.
    # The lip remains clear even at the side of its arched opening.
    ball(mesh, "pelvis", (0, 1.145, -.007), (.103, .093, .073), 15, 28)
    ball(mesh, "pelvis", (0, .992, -.008), (.125, .066, .093))
    # Overlapping spheres follow the neck and head pivots independently.
    ball(mesh, "neck", (0, 1.474, -.006), (.055, .067, .054))
    ball(mesh, "head", (0, 1.524, .002), (.049, .042, .050))


def arm(mesh, side):
    rig = mesh.rig
    upper, lower, hand = side + "Arm", side + "Forearm", side + "Hand"
    ball(mesh, upper, rig.point(upper), (.051, .052, .053))
    ball(mesh, lower, rig.point(lower), (.039, .039, .041))
    ball(mesh, hand, rig.point(hand), (.029, .029, .031))
    limb(mesh, upper, lower, [
        (.057, .035, .036, 0), (.064, .043, .045, 0), (.080, .048, .050, 0),
        (.113, .052, .055, 0), (.183, .054, .058, .001), (.297, .054, .058, .002),
        (.440, .052, .056, .004), (.606, .049, .053, .005), (.765, .046, .048, .004),
        (.871, .043, .044, .002), (.921, .041, .042, .001), (.937, .037, .038, .001),
        (.942, .031, .033, 0)])
    limb(mesh, lower, hand, [
        (.068, .029, .030, 0), (.074, .036, .037, 0), (.089, .040, .041, 0),
        (.135, .043, .045, 0), (.226, .044, .047, 0), (.353, .043, .046, .001),
        (.513, .040, .043, .002), (.682, .036, .039, .002), (.853, .031, .034, .001),
        (.914, .029, .032, 0), (.931, .026, .029, 0), (.938, .022, .026, 0)])
    # A subtly cupped palm and articulated phalanges. The bases use exactly
    # the finger pivots edited by the existing hand pose controls.
    s = 1 if side == "left" else -1
    mesh.vertical([
        (.807, s * .254, .026, .014, .035), (.812, s * .254, .026, .019, .042),
        (.824, s * .254, .026, .022, .046), (.844, s * .255, .027, .024, .047),
        (.863, s * .255, .027, .024, .043), (.879, s * .254, .024, .023, .035),
        (.884, s * .254, .023, .021, .030), (.886, s * .254, .023, .018, .026)],
        lambda p: [(hand, 1)], 20, .76)
    for digit, r in enumerate([.0124, .0099, .0101, .0094, .0086]):
        chain = [side + f"Digit{digit}_{j}" for j in range(4)]
        for j in range(3):
            key = chain[j]
            width = r * (1 - .083 * j)
            b = width * .78
            ball(mesh, key, rig.point(key), (b, b, b), 5, 8)
            rows = [(.063, .67, .67), (.12, .91, .89), (.28, 1, .96), (.68, .94, .92)]
            rows += ([(.88, .84, .80), (.97, .57, .54), (1, .24, .23)] if j == 2 else
                     [(.84, .89, .85), (.93, .68, .63)])
            limb(mesh, key, chain[j + 1], [(t, width * x, width * z, 0) for t, x, z in rows], 8)


def leg(mesh, side):
    rig = mesh.rig
    thigh, calf, foot = side + "Thigh", side + "Calf", side + "Foot"
    ball(mesh, thigh, rig.point(thigh), (.074, .074, .076))
    ball(mesh, calf, rig.point(calf), (.052, .052, .054))
    ball(mesh, foot, rig.point(foot), (.038, .039, .041))
    limb(mesh, thigh, calf, [
        (.065, .053, .058, 0), (.072, .062, .068, 0), (.087, .069, .077, -.001),
        (.119, .075, .084, -.003), (.190, .079, .090, -.004), (.294, .081, .092, -.004),
        (.413, .080, .091, -.003), (.546, .076, .086, 0), (.686, .070, .079, .004),
        (.813, .064, .071, .006), (.894, .058, .065, .006), (.929, .055, .061, .005),
        (.949, .050, .056, .004), (.957, .042, .048, .003)])
    limb(mesh, calf, foot, [
        (.049, .042, .044, 0), (.056, .050, .052, 0), (.072, .055, .057, -.001),
        (.123, .059, .061, -.003), (.204, .062, .066, -.007), (.287, .063, .070, -.011),
        (.370, .061, .069, -.013), (.465, .058, .064, -.012), (.598, .052, .057, -.009),
        (.729, .046, .050, -.006), (.842, .041, .044, -.003), (.913, .038, .041, -.001),
        (.941, .036, .039, 0), (.951, .032, .034, 0), (.954, .027, .029, 0)])
    s = 1 if side == "left" else -1

    def last(bone, rows):
        # A low-profile sole, broad metatarsal and a separate rounded toe cap.
        # The latter follows the real toe pivot as the foot rocks off the floor.
        def sample(row, angle):
            z, lo, hi, rx, dx = row
            k = .5 * (1 - signed_power(math.sin(angle), .70))
            x = s * (.106 + dx) + rx * signed_power(math.cos(angle), .85)
            return (x, lo + k * (hi - lo), z), [(bone, 1)]
        mesh.loft(rows, sample, 24)
    last(foot, [
        (-.092, .011, .051, .020, 0), (-.089, .005, .061, .029, 0),
        (-.080, 0, .074, .036, 0), (-.059, 0, .080, .041, 0), (-.036, 0, .080, .042, 0),
        (-.009, .001, .077, .042, 0), (.015, .003, .073, .042, .001),
        (.040, .004, .066, .045, .002), (.064, .002, .059, .048, .003),
        (.087, 0, .053, .050, .004), (.098, .001, .051, .049, .005), (.101, .003, .048, .046, .005)])
    ball(mesh, foot, (s * .111, .026, .106), (.046, .023, .022), 9, 20)
    last(side + "Toe", [
        (.110, .003, .046, .045, .005), (.114, 0, .049, .049, .005), (.127, 0, .048, .049, .005),
        (.142, 0, .045, .046, .005), (.157, .003, .042, .041, .005),
        (.169, .006, .038, .033, .004), (.176, .009, .033, .022, .003), (.179, .011, .030, .013, .002)])


def build_surface(rig):
    mesh = Surface(rig)
    body(mesh)
    # A plain studio head keeps attention on proportions and silhouettes.
    mesh.vertical([
        (1.516, 0, .043, .022, .023), (1.531, 0, .029, .044, .049),
        (1.552, 0, .014, .060, .069), (1.582, 0, .008, .070, .084),
        (1.612, 0, .004, .077, .094), (1.644, 0, .003, .079, .097),
        (1.680, 0, .001, .078, .094), (1.710, 0, 0, .070, .082),
        (1.735, 0, -.001, .048, .057), (1.747, 0, -.001, .021, .028),
        (1.750, 0, 0, .006, .009),
    ], lambda p: [("head", 1)], 24, .89)

    for side in ("left", "right"):
        arm(mesh, side)
        leg(mesh, side)
    return mesh


class GltfBuffer:
    def __init__(self):
        self.bin = bytearray()
        self.views = []
        self.accessors = []

    def accessor(self, values, fmt, size, kind, target=None, bounds=False):
        while len(self.bin) % 4:
            self.bin.append(0)
        start = len(self.bin)
        self.bin.extend(struct.pack("<" + str(len(values)) + fmt, *values))
        view = {"buffer": 0, "byteOffset": start, "byteLength": len(self.bin) - start}
        if target is not None:
            view["target"] = target
        item = {"bufferView": len(self.views), "componentType": {"f": 5126, "H": 5123, "B": 5121}[fmt],
                "count": len(values) // size, "type": kind}
        if bounds:
            item["min"] = [min(values[i::size]) for i in range(size)]
            item["max"] = [max(values[i::size]) for i in range(size)]
        self.views.append(view)
        self.accessors.append(item)
        return len(self.accessors) - 1


def flatten(items):
    return [v for item in items for v in item]


def make_glb():
    rig = build_rig()
    mesh = build_surface(rig)
    buf = GltfBuffer()
    attrs = {"POSITION": buf.accessor(flatten(mesh.points), "f", 3, "VEC3", 34962, True),
             "NORMAL": buf.accessor(flatten(mesh.normals()), "f", 3, "VEC3", 34962)}
    joints, blends = [], []
    for influences in mesh.influences:
        assert len(influences) <= 4 and abs(sum(w for _, w in influences) - 1) < 1e-6
        padded = influences + [(0, 0)] * (4 - len(influences))
        joints.extend(i for i, _ in padded)
        blends.extend(w for _, w in padded)
    attrs["JOINTS_0"] = buf.accessor(joints, "H", 4, "VEC4", 34962)
    attrs["WEIGHTS_0"] = buf.accessor(blends, "f", 4, "VEC4", 34962)
    indices = buf.accessor(flatten(mesh.faces), "H", 1, "SCALAR", 34963)
    graphite = buf.accessor(flatten(mesh.graphite), "H", 1, "SCALAR", 34963)
    ibm = buf.accessor(rig.inverse_binds(), "f", 16, "MAT4")
    gltf = {
        "asset": {"version": "2.0", "generator": "Drama Canvas procedural mannequin",
                  "extras": {"title": "Drama Mannequin / 幕间基础人台",
                             "origin": "Original procedural mesh, skeleton and material, created for Drama Canvas. No external assets.",
                             "source": "scripts/generate-director-mannequin.py",
                             "units": "metres; +Y up, +Z forward, +X anatomical left"}},
        "scene": 0,
        "scenes": [{"name": "Drama Mannequin", "nodes": [0, len(rig.nodes)]}],
        "nodes": rig.nodes + [{"name": "BodyMesh", "mesh": 0, "skin": 0}],
        "meshes": [{"name": "BodyMesh", "primitives": [
            {"attributes": attrs, "indices": indices, "material": 0},
            {"attributes": attrs, "indices": graphite, "material": 1} ]}],
        "skins": [{"name": "Mannequin rig", "skeleton": 0, "joints": list(range(len(rig.nodes))), "inverseBindMatrices": ibm}],
        "materials": [{"name": "Studio porcelain", "pbrMetallicRoughness": {
            "baseColorFactor": [.87, .875, .89, 1], "metallicFactor": .025, "roughnessFactor": .54}},
            {"name": "Graphite joints", "extras": {"actorTint": False}, "pbrMetallicRoughness": {
                "baseColorFactor": [.050, .055, .064, 1], "metallicFactor": .19, "roughnessFactor": .52}}],
        "buffers": [{"byteLength": len(buf.bin)}], "bufferViews": buf.views, "accessors": buf.accessors,
    }
    header = json.dumps(gltf, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    header += b" " * (-len(header) % 4)
    binary = bytes(buf.bin) + bytes(-len(buf.bin) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 28 + len(header) + len(binary))
            + struct.pack("<I4s", len(header), b"JSON") + header
            + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


if __name__ == "__main__":
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    data = make_glb()
    OUTPUT.write_bytes(data)
    print(f"{OUTPUT.name}: {len(data):,} bytes")
