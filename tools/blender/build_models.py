"""Builds the placeholder models of Hava Harekatı and exports them to public/models/*.glb.

Run with the Python that has Blender's `bpy` module:

    pip install bpy
    python tools/blender/build_models.py

or with a normal Blender installation:

    blender --background --python tools/blender/build_models.py

Conventions the game relies on:
  * 1 unit = 1 metre, +Y is forward and +Z is up in Blender.
  * Aircraft have their origin at the centre, buildings and ships at the base.
  * Objects called "Prop..." spin around their forward axis, "Dish" around the vertical axis.
  * The material "Livery" is recoloured per pilot.
"""

import math
import pathlib

import bpy
import bmesh
from mathutils import Matrix, Vector

OUT = pathlib.Path(__file__).resolve().parents[2] / "public" / "models"

PALETTE = {
    "Ivory": "#e9e2cf",
    "Silver": "#c3cbcd",
    "Slate": "#4a6470",
    "Navy": "#23384a",
    "Belly": "#a9b4b3",
    "Livery": "#f2b632",
    "Glass": "#24404a",
    "Metal": "#5c6468",
    "Dark": "#26282b",
    "Maroon": "#6d1f2a",
    "Soot": "#35333a",
    "Bone": "#d8c9a8",
    "Olive": "#5a5f45",
    "Concrete": "#b4ada0",
    "Tin": "#8d9a98",
    "Rust": "#a5482c",
    "Wood": "#6a4b35",
    "Sand": "#c4a878",
    "HullRed": "#7c2b26",
    "HullGrey": "#4d565c",
    "Leaf": "#5f8c4a",
    "LeafDark": "#47733f",
    "Signal": "#d8482f",
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def material(name):
    existing = bpy.data.materials.get(name)
    if existing:
        return existing
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    h = PALETTE[name].lstrip("#")
    rgb = [srgb_to_linear(int(h[i : i + 2], 16) / 255) for i in (0, 2, 4)]
    shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = 0.25 if name == "Glass" else 0.75
    shader.inputs["Metallic"].default_value = 0.0
    return mat


class Part:
    """One object made of simple solids, each with its own colour."""

    def __init__(self, name, origin=(0, 0, 0)):
        self.name = name
        self.origin = Vector(origin)
        self.bm = bmesh.new()
        self.materials = []

    def _slot(self, name):
        if name not in self.materials:
            self.materials.append(name)
        return self.materials.index(name)

    def _face(self, verts, colour):
        face = self.bm.faces.new(verts)
        face.material_index = self._slot(colour)
        return face

    def loft(self, sections, colour, sides=18, colours=None):
        """Smooth tube through sections (y, z, half width, half height), closed at both ends."""
        steps = 3
        curve, fills = [], []
        for s in range(len(sections) - 1):
            before, a = sections[max(0, s - 1)], sections[s]
            b, after = sections[s + 1], sections[min(len(sections) - 1, s + 2)]
            for i in range(steps):
                t = i / steps
                point = []
                for k in range(4):
                    # Catmull-Rom, kept between the two ends so that thin tips never turn inside out.
                    v = 0.5 * (
                        2 * a[k]
                        + (b[k] - before[k]) * t
                        + (2 * before[k] - 5 * a[k] + 4 * b[k] - after[k]) * t * t
                        + (3 * a[k] - before[k] - 3 * b[k] + after[k]) * t**3
                    )
                    if k == 0:
                        v = a[k] + (b[k] - a[k]) * t
                    point.append(max(v, 0.02) if k > 1 else v)
                curve.append(point)
                fills.append(colours[s] if colours else colour)
        sections, colours = [*curve, sections[-1]], fills
        rings = []
        for y, z, rx, rz in sections:
            ring = []
            for i in range(sides):
                a = 2 * math.pi * (i + 0.5) / sides
                ring.append(self.bm.verts.new((math.cos(a) * rx, y, z + math.sin(a) * rz)))
            rings.append(ring)
        for s, (a, b) in enumerate(zip(rings, rings[1:])):
            c = colours[s] if colours else colour
            for i in range(sides):
                j = (i + 1) % sides
                self._face((a[i], a[j], b[j], b[i]), c)
        self._face(list(reversed(rings[0])), colours[0] if colours else colour)
        self._face(rings[-1], colours[-1] if colours else colour)

    def panel(self, root, tip, colour):
        """Wing or fin between two profiles, each (leading edge, trailing edge, thickness, normal)."""
        # Half thickness along the chord: a rounded leading edge that thins out to the back.
        foil = ((0.04, 0.45), (0.16, 0.85), (0.34, 1.0), (0.62, 0.68))
        ends = []
        for lead, trail, thick, normal in (root, tip):
            lead, trail, n = Vector(lead), Vector(trail), Vector(normal).normalized()
            upper = [lead.lerp(trail, t) + n * thick / 2 * k for t, k in foil]
            lower = [lead.lerp(trail, t) - n * thick / 2 * k for t, k in reversed(foil)]
            ends.append([self.bm.verts.new(p) for p in (lead, *upper, trail, *lower)])
        a, b = ends
        for i in range(len(a)):
            j = (i + 1) % len(a)
            self._face((a[i], a[j], b[j], b[i]), colour)
        self._face(list(reversed(a)), colour)
        self._face(b, colour)

    def wings(self, root, tip, colour):
        """A panel and its mirror image."""
        self.panel(root, tip, colour)
        flip = lambda v: (-v[0], v[1], v[2])
        mirror = [(flip(l), flip(t), k, flip(n)) for l, t, k, n in (root, tip)]
        self.panel(mirror[0], mirror[1], colour)

    def box(self, centre, size, colour, rotation=None, taper=1.0):
        cx, cy, cz = centre
        sx, sy, sz = (s / 2 for s in size)
        verts = []
        for z, k in ((-sz, 1), (sz, taper)):
            for x, y in ((-sx, -sy), (sx, -sy), (sx, sy), (-sx, sy)):
                v = Vector((x * k, y * k, z))
                if rotation:
                    v = rotation @ v
                verts.append(self.bm.verts.new(v + Vector((cx, cy, cz))))
        for f in ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            self._face([verts[i] for i in f], colour)

    def cylinder(self, base, top, r0, r1, colour, sides=14):
        base, top = Vector(base), Vector(top)
        axis = (top - base).normalized()
        turn = Vector((0, 0, 1)).rotation_difference(axis).to_matrix()
        rings = []
        for centre, r in ((base, r0), (top, r1)):
            rings.append(
                [
                    self.bm.verts.new(
                        centre
                        + turn @ Vector((math.cos(2 * math.pi * i / sides) * r, math.sin(2 * math.pi * i / sides) * r, 0))
                    )
                    for i in range(sides)
                ]
            )
        a, b = rings
        for i in range(sides):
            j = (i + 1) % sides
            self._face((a[i], a[j], b[j], b[i]), colour)
        self._face(list(reversed(a)), colour)
        self._face(b, colour)

    def prism(self, profile, ys, colours, cap):
        """Solid with the same outline (x, z) from front to back, one colour per stretch."""
        rings = [[self.bm.verts.new((x, y, z)) for x, z in profile] for y in ys]
        for a, b, colour in zip(rings, rings[1:], colours):
            for i in range(len(profile)):
                j = (i + 1) % len(profile)
                self._face((a[i], a[j], b[j], b[i]), colour)
        self._face(list(reversed(rings[0])), cap)
        self._face(rings[-1], cap)

    def finish(self):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        mesh = bpy.data.meshes.new(self.name)
        self.bm.transform(Matrix.Translation(-self.origin))
        self.bm.to_mesh(mesh)
        self.bm.free()
        # Round shapes shade smoothly, real edges stay sharp.
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=0.62)
        for name in self.materials:
            mesh.materials.append(material(name))
        obj = bpy.data.objects.new(self.name, mesh)
        obj.location = self.origin
        bpy.context.scene.collection.objects.link(obj)
        return obj


def propeller(name, y, x=0.0, z=0.0, radius=1.5, blades=3, spinner="Livery"):
    prop = Part(name, (x, y, z))
    prop.cylinder((x, y - 0.15, z), (x, y + 0.65, z), 0.34, 0.06, spinner, 14)
    for i in range(blades):
        a = 2 * math.pi * i / blades
        turn = Matrix.Rotation(a, 3, "Y") @ Matrix.Rotation(0.4, 3, "Z")
        offset = Matrix.Rotation(a, 3, "Y") @ Vector((0, 0, radius / 2))
        prop.box((x + offset.x, y + 0.1, z + offset.z), (0.26, 0.06, radius), "Dark", turn)
    prop.finish()


UP = (0, 0, 1)


def insignia(p, x, y, z, r):
    """Our own marking: a ring in the pilot's colour with a bright dot, on both sides of both wings."""
    for sx in (-x, x):
        for up in (1, -1):
            for radius, lift, colour in ((r, 0.0, "Navy"), (r * 0.78, 0.02, "Livery"), (r * 0.36, 0.04, "Ivory")):
                h = z + up * (0.07 + lift)
                p.cylinder((sx, y, h - up * 0.05), (sx, y, h), radius, radius, colour, 18)


def cockpit_frame(p, y0, y1, z, w, h, bars=3):
    """Thin hoops over a canopy."""
    for i in range(bars):
        y = y0 + (y1 - y0) * i / (bars - 1)
        points = [(math.cos(math.pi * k / 8) * w, math.sin(math.pi * k / 8) * h) for k in range(9)]
        for (xa, za), (xb, zb) in zip(points, points[1:]):
            p.cylinder((xa, y, z + za), (xb, y, z + zb), 0.028, 0.028, "Dark", 5)


def swift():
    """Light interceptor: slim, short elliptical wings, all engine."""
    p = Part("Body")
    p.loft(
        [(4.2, 0, 0.42, 0.42), (3.7, 0, 0.66, 0.7), (2.2, 0.02, 0.72, 0.82), (0.4, 0.06, 0.66, 0.8), (-2.0, 0.18, 0.4, 0.5), (-4.4, 0.32, 0.08, 0.16)],
        "Silver",
        colours=["Navy", "Livery", "Silver", "Silver", "Silver"],
    )
    p.loft([(0.5, 0.72, 0.08, 0.05), (0.0, 0.84, 0.36, 0.34), (-0.8, 0.88, 0.38, 0.38), (-1.9, 0.62, 0.1, 0.12)], "Glass", sides=14)
    cockpit_frame(p, 0.0, -0.9, 0.86, 0.38, 0.37)
    p.wings(((0.4, 1.2, -0.4), (0.4, -1.2, -0.4), 0.34, UP), ((2.6, 0.95, -0.12), (2.6, -1.0, -0.12), 0.24, UP), "Silver")
    p.wings(((2.6, 0.95, -0.12), (2.6, -1.0, -0.12), 0.24, UP), ((4.0, 0.45, 0.05), (4.0, -0.75, 0.05), 0.14, UP), "Silver")
    p.wings(((4.0, 0.45, 0.05), (4.0, -0.75, 0.05), 0.14, UP), ((4.75, -0.1, 0.14), (4.75, -0.5, 0.14), 0.05, UP), "Livery")
    insignia(p, 3.05, -0.05, -0.06, 0.52)
    p.wings(((0.1, -3.2, 0.34), (0.1, -4.3, 0.34), 0.13, UP), ((1.6, -3.7, 0.4), (1.6, -4.3, 0.4), 0.05, UP), "Silver")
    s = (1, 0, 0)
    p.panel(((0, -2.9, 0.5), (0, -4.5, 0.3), 0.15, s), ((0, -3.95, 1.7), (0, -4.6, 1.6), 0.06, s), "Livery")
    p.box((0, -0.5, -0.82), (0.6, 1.9, 0.36), "Navy", taper=1.2)
    for x in (-0.45, 0.45):
        p.cylinder((x, 1.6, 0.62), (x, 3.6, 0.42), 0.07, 0.06, "Dark", 8)
    for x in (-0.7, 0.7):
        for y in (2.9, 2.55, 2.2, 1.85):
            p.cylinder((x, y, 0.2), (x * 1.18, y - 0.28, 0.16), 0.07, 0.06, "Metal", 7)
    p.finish()
    propeller("Prop", 4.15, radius=1.55, blades=4)


def heron():
    """Heavy attack aircraft: two engines, long nose with guns, room for many bombs."""
    p = Part("Body")
    p.loft(
        [(5.5, -0.15, 0.3, 0.3), (4.7, -0.1, 0.72, 0.72), (2.6, 0, 0.92, 1.05), (-0.4, 0.05, 0.9, 1.05), (-3.2, 0.25, 0.52, 0.62), (-5.6, 0.45, 0.12, 0.2)],
        "Slate",
        colours=["Livery", "Slate", "Slate", "Slate", "Slate"],
    )
    p.loft([(2.7, 0.95, 0.1, 0.06), (2.0, 1.12, 0.5, 0.46), (0.4, 1.16, 0.52, 0.5), (-1.0, 0.9, 0.12, 0.14)], "Glass", sides=14)
    cockpit_frame(p, 2.0, 0.2, 1.12, 0.53, 0.52, 4)
    p.wings(((0.6, 1.9, -0.2), (0.6, -1.2, -0.2), 0.5, UP), ((3.0, 1.75, 0.0), (3.0, -1.05, 0.0), 0.42, UP), "Slate")
    p.wings(((3.0, 1.75, 0.0), (3.0, -1.05, 0.0), 0.42, UP), ((6.6, 1.1, 0.4), (6.6, -0.6, 0.4), 0.2, UP), "Slate")
    p.wings(((6.6, 1.1, 0.4), (6.6, -0.6, 0.4), 0.2, UP), ((7.7, 0.6, 0.52), (7.7, -0.4, 0.52), 0.08, UP), "Livery")
    insignia(p, 5.2, 0.25, 0.25, 0.62)
    for x in (-2.7, 2.7):
        rings = [(3.5, 0.5), (3.2, 0.72), (2.4, 0.78), (0.6, 0.7), (-1.9, 0.12)]
        for (y0, r0), (y1, r1) in zip(rings, rings[1:]):
            p.cylinder((x, y0, 0.0), (x, y1, 0.0), r0, r1, "Navy" if y0 > 3 else "Livery" if y0 > 2.5 else "Slate", 18)
        for side in (-1, 1):
            p.cylinder((x + side * 0.7, 2.2, -0.2), (x + side * 0.8, 1.2, -0.25), 0.1, 0.08, "Metal", 8)
    p.wings(((0.1, -4.2, 0.45), (0.1, -5.6, 0.45), 0.18, UP), ((2.6, -4.6, 0.55), (2.6, -5.5, 0.55), 0.09, UP), "Slate")
    s = (1, 0, 0)
    for x in (-2.6, 2.6):
        p.panel(((x, -4.3, -0.2), (x, -5.7, -0.2), 0.12, s), ((x, -4.9, 1.75), (x, -5.75, 1.7), 0.06, s), "Livery")
    for x in (-0.5, 0.5):
        p.cylinder((x, 4.2, -0.3), (x, 5.7, -0.3), 0.09, 0.07, "Dark", 8)
    p.box((0, 0.6, -1.05), (1.0, 3.6, 0.2), "Navy")
    p.finish()
    propeller("PropLeft", 3.5, x=-2.7, radius=1.6)
    propeller("PropRight", 3.5, x=2.7, radius=1.6)


def kestrel():
    p = Part("Body")
    p.loft(
        [
            (3.55, 0.0, 0.55, 0.55),
            (3.2, 0.0, 0.92, 0.92),
            (2.1, 0.02, 1.0, 1.02),
            (1.5, 0.05, 0.96, 1.0),
            (-0.6, 0.1, 0.82, 0.92),
            (-2.6, 0.22, 0.46, 0.55),
            (-4.3, 0.34, 0.12, 0.2),
        ],
        "Ivory",
        colours=["Dark", "Livery", "Dark", "Ivory", "Ivory", "Ivory"],
    )
    # Canopy
    p.loft(
        [(1.15, 0.86, 0.1, 0.06), (0.65, 0.95, 0.46, 0.42), (-0.35, 1.0, 0.48, 0.5), (-1.5, 0.82, 0.12, 0.12)],
        "Glass",
        sides=14,
    )
    cockpit_frame(p, 0.65, -0.4, 0.97, 0.49, 0.48)
    insignia(p, 3.4, 0.05, 0.0, 0.62)
    # Gull wing: a short rising inner panel, then a long flat outer one with coloured tips.
    p.wings(((0.55, 1.35, -0.35), (0.55, -1.15, -0.35), 0.42, UP), ((1.9, 1.3, 0.02), (1.9, -1.05, 0.02), 0.34, UP), "Ivory")
    p.wings(((1.9, 1.3, 0.02), (1.9, -1.05, 0.02), 0.34, UP), ((4.5, 0.85, -0.04), (4.5, -0.75, -0.04), 0.2, UP), "Ivory")
    p.wings(((4.5, 0.85, -0.04), (4.5, -0.75, -0.04), 0.2, UP), ((5.4, 0.45, -0.02), (5.25, -0.5, -0.02), 0.08, UP), "Livery")
    # Tail
    p.wings(((0.15, -3.1, 0.38), (0.15, -4.4, 0.38), 0.16, UP), ((1.9, -3.6, 0.42), (1.8, -4.35, 0.42), 0.06, UP), "Ivory")
    side = (1, 0, 0)
    p.panel(((0, -2.7, 0.55), (0, -4.45, 0.3), 0.18, side), ((0, -3.75, 1.95), (0, -4.6, 1.85), 0.07, side), "Livery")
    # Guns, exhausts, air scoop
    for x in (-2.2, 2.2):
        p.cylinder((x, 1.1, 0.02), (x, 2.15, 0.02), 0.09, 0.07, "Dark", 6)
    for x in (-0.95, 0.95):
        p.cylinder((x, 1.7, -0.25), (x * 1.08, 0.7, -0.35), 0.13, 0.1, "Metal", 6)
    p.box((0, -0.1, -0.95), (0.7, 1.7, 0.4), "Belly", taper=1.15)
    p.finish()
    propeller("Prop", 3.5, radius=1.65)


def shrike():
    p = Part("Body")
    p.loft(
        [
            (4.1, -0.05, 0.3, 0.3),
            (3.4, -0.05, 0.6, 0.66),
            (1.4, 0.0, 0.76, 0.86),
            (-0.8, 0.05, 0.72, 0.8),
            (-2.9, 0.15, 0.4, 0.45),
            (-4.2, 0.2, 0.14, 0.2),
        ],
        "Maroon",
        colours=["Soot", "Maroon", "Maroon", "Maroon", "Soot"],
    )
    p.loft([(0.7, 0.72, 0.1, 0.05), (0.2, 0.84, 0.38, 0.32), (-0.7, 0.84, 0.38, 0.34), (-1.6, 0.66, 0.1, 0.1)], "Glass", sides=14)
    cockpit_frame(p, 0.2, -0.75, 0.84, 0.385, 0.34)
    # Swept, square-cut wings with bright bars
    p.wings(((0.5, 1.6, -0.3), (0.5, -1.0, -0.3), 0.36, UP), ((3.6, 0.5, 0.02), (3.6, -1.1, 0.02), 0.2, UP), "Maroon")
    p.wings(((3.6, 0.5, 0.02), (3.6, -1.1, 0.02), 0.2, UP), ((4.2, 0.28, 0.08), (4.2, -1.12, 0.08), 0.17, UP), "Bone")
    p.wings(((4.2, 0.28, 0.08), (4.2, -1.12, 0.08), 0.17, UP), ((4.9, 0.05, 0.16), (4.9, -1.15, 0.16), 0.1, UP), "Soot")
    # Twin tail
    p.wings(((0.1, -3.2, 0.25), (0.1, -4.35, 0.25), 0.14, UP), ((1.75, -3.4, 0.25), (1.75, -4.4, 0.25), 0.08, UP), "Maroon")
    for x in (-1.75, 1.75):
        s = (1, 0, 0)
        p.panel(((x, -3.2, -0.15), (x, -4.45, -0.15), 0.12, s), ((x, -3.75, 1.35), (x, -4.6, 1.35), 0.06, s), "Bone")
    for x in (-1.6, 1.6):
        p.cylinder((x, 0.9, -0.2), (x, 2.2, -0.2), 0.09, 0.07, "Dark", 6)
    p.box((0, 0.5, -0.85), (0.8, 1.8, 0.45), "Soot", taper=1.1)
    p.finish()
    propeller("Prop", 4.0, z=-0.05, radius=1.5, spinner="Bone")


def pelican():
    p = Part("Body")
    p.loft(
        [
            (7.4, -0.5, 0.4, 0.35),
            (6.4, -0.35, 1.15, 1.1),
            (4.4, -0.1, 1.5, 1.65),
            (0.5, -0.1, 1.55, 1.75),
            (-3.0, 0.25, 1.1, 1.2),
            (-6.6, 0.75, 0.35, 0.45),
        ],
        "Olive",
        colours=["Glass", "Olive", "Olive", "Olive", "Maroon"],
    )
    p.loft([(5.0, 1.3, 0.3, 0.1), (4.3, 1.5, 0.75, 0.55), (3.2, 1.5, 0.75, 0.5), (2.4, 1.4, 0.3, 0.1)], "Glass", sides=14)
    cockpit_frame(p, 4.3, 3.2, 1.5, 0.76, 0.54)
    # Top turret
    p.cylinder((0, -0.8, 1.4), (0, -0.8, 2.15), 0.7, 0.45, "Glass", 8)
    p.wings(((0.8, 2.6, 1.05), (0.8, -1.4, 1.05), 0.6, UP), ((8.6, 1.5, 1.45), (8.6, -0.6, 1.45), 0.26, UP), "Olive")
    p.wings(((8.6, 1.5, 1.45), (8.6, -0.6, 1.45), 0.26, UP), ((10.6, 1.0, 1.55), (10.6, -0.4, 1.55), 0.12, UP), "Bone")
    for x in (-3.9, 3.9):
        rings = [(4.2, 0.55), (3.7, 0.85), (1.2, 0.82), (-1.8, 0.3)]
        for (y0, r0), (y1, r1) in zip(rings, rings[1:]):
            p.cylinder((x, y0, 0.9), (x, y1, 0.9), r0, r1, "Soot" if y0 > 4 else "Maroon", 16)
    p.wings(((0.2, -5.0, 1.0), (0.2, -6.8, 1.0), 0.22, UP), ((3.4, -5.4, 1.15), (3.4, -6.7, 1.15), 0.1, UP), "Olive")
    s = (1, 0, 0)
    p.panel(((0, -4.4, 1.1), (0, -6.9, 0.9), 0.25, s), ((0, -6.0, 3.6), (0, -7.2, 3.5), 0.1, s), "Bone")
    p.box((0, 0.6, -1.8), (1.5, 4.2, 0.25), "Soot")
    p.finish()
    propeller("PropLeft", 4.2, x=-3.9, z=0.9, radius=1.9, spinner="Bone")
    propeller("PropRight", 4.2, x=3.9, z=0.9, radius=1.9, spinner="Bone")


def bomb():
    p = Part("Body")
    p.loft([(1.0, 0, 0.08, 0.08), (0.7, 0, 0.3, 0.3), (-0.3, 0, 0.32, 0.32), (-1.0, 0, 0.1, 0.1)], "Dark", sides=8, colours=["Signal", "Dark", "Dark"])
    for a in range(4):
        turn = Matrix.Rotation(a * math.pi / 2 + math.pi / 4, 3, "Y")
        p.box(turn @ Vector((0, -0.95, 0.28)), (0.05, 0.55, 0.4), "Metal", turn)
    p.finish()


def hangar():
    p = Part("Body")
    sides, r, h, length = 20, 14.0, 13.0, 32.0
    arch = [(math.cos(math.pi * i / sides) * r, math.sin(math.pi * i / sides) * h) for i in range(sides + 1)]
    p.prism(arch, (-length / 2, -4, 4, length / 2 - 1), ("Tin", "Livery", "Tin"), "Concrete")
    p.box((0, length / 2 - 0.9, 4.2), (17, 0.6, 8.4), "Dark")
    for x in (-10.2, 10.2):
        p.box((x, length / 2 - 0.6, 4.2), (3.6, 0.8, 8.4), "Wood")
    p.box((0, 0, 0.15), (32, 38, 0.3), "Concrete")
    p.finish()


def tower():
    p = Part("Body")
    p.box((0, 0, 7.5), (7.5, 7.5, 15), "Concrete", taper=0.72)
    p.box((0, 0, 15.4), (9, 9, 0.8), "Wood")
    p.box((0, 0, 17.4), (7.2, 7.2, 3.2), "Glass", taper=1.14)
    p.box((0, 0, 19.5), (9.6, 9.6, 0.9), "Livery", taper=0.85)
    p.cylinder((0, 0, 19.9), (0, 0, 25), 0.16, 0.08, "Dark", 6)
    p.box((5.5, -1, 1.8), (5, 6, 3.6), "Concrete")
    p.box((5.5, -1, 3.9), (5.8, 6.8, 0.6), "Wood")
    p.finish()


def fuel_tank():
    p = Part("Body")
    p.cylinder((0, 0, 0), (0, 0, 0.5), 14, 14, "Concrete", 12)
    for x, y, r, h in ((-5, 4, 5.4, 10), (6, 3.4, 4.6, 8.4), (0.8, -6.4, 4.4, 9)):
        p.cylinder((x, y, 0.4), (x, y, h * 0.62), r, r, "Bone", 14)
        p.cylinder((x, y, h * 0.62), (x, y, h * 0.8), r * 1.01, r * 1.01, "Signal", 14)
        p.cylinder((x, y, h * 0.8), (x, y, h), r, r, "Bone", 14)
        p.cylinder((x, y, h), (x, y, h + 1.1), r, r * 0.3, "Rust", 14)
    p.cylinder((-5, 4, 1.3), (6, 3.4, 1.3), 0.45, 0.45, "Metal", 6)
    p.cylinder((-5, 4, 1.3), (0.8, -6.4, 1.3), 0.45, 0.45, "Metal", 6)
    p.finish()


def radar():
    p = Part("Body")
    p.box((0, 0, 2), (11, 11, 4), "Concrete", taper=0.92)
    p.box((0, 0, 4.3), (11, 11, 0.6), "Soot")
    for x in (-1, 1):
        for y in (-1, 1):
            p.cylinder((x * 3.4, y * 3.4, 4.4), (x * 1.1, y * 1.1, 18), 0.34, 0.26, "Rust", 6)
    for z, s in ((8.5, 5.3), (12.8, 3.8), (17.8, 2.6)):
        p.box((0, 0, z), (s, s, 0.35), "Rust")
    p.finish()
    d = Part("Dish", (0, 0, 18.2))
    d.cylinder((0, 0, 18), (0, 0, 20.4), 0.5, 0.4, "Metal", 8)
    for row in range(5):
        z = 19.2 + row * 1.25
        width = 12.5 - abs(row - 2) * 1.7
        bow = 0.25 + 0.16 * (row - 2) ** 2
        d.box((0, bow, z), (width, 0.22, 0.85), "Bone")
    for x in (-3, 0, 3):
        d.box((x, 0.1, 21.6), (0.3, 0.3, 6), "Metal")
    d.cylinder((0, 0.2, 21), (0, 3.6, 20.4), 0.16, 0.12, "Metal", 6)
    d.box((0, 3.7, 20.4), (0.9, 0.7, 0.9), "Signal")
    d.finish()


def flak_gun():
    p = Part("Body")
    n = 12
    for i in range(n):
        a = 2 * math.pi * i / n
        turn = Matrix.Rotation(a, 3, "Z")
        for z, r in ((0.5, 4.6), (1.4, 4.4)):
            p.box(turn @ Vector((r, 0, z)), (1.2, 2.5, 1.0), "Sand", turn, taper=0.86)
    p.cylinder((0, 0, 0), (0, 0, 1.6), 1.7, 1.2, "Metal", 8)
    p.finish()
    d = Part("Dish", (0, 0, 1.6))
    d.box((0, 0, 2.5), (1.8, 2.4, 1.8), "Soot", taper=0.8)
    lift = 0.85
    for x in (-0.55, 0.55):
        d.cylinder((x, 0.4, 2.7), (x, 0.4 + 5.6 * math.cos(lift), 2.7 + 5.6 * math.sin(lift)), 0.22, 0.14, "Dark", 6)
    d.box((0, 1.0, 3.2), (3.6, 0.2, 1.8), "Rust", Matrix.Rotation(0.4, 3, "X"))
    d.finish()


def ship():
    p = Part("Body")
    # Hull: rings of (y, half width at waterline, half width at deck, deck height)
    rings = []
    for y, low, high, deck in ((36, 0.3, 0.8, 8.2), (28, 3.6, 5.2, 7.0), (16, 6.6, 7.4, 6.0), (-24, 6.8, 7.4, 5.8), (-34, 4.4, 6.2, 6.6)):
        pts = ((-high, deck), (-low, 1.0), (-low * 0.85, -4), (low * 0.85, -4), (low, 1.0), (high, deck))
        rings.append([p.bm.verts.new((x, y, z)) for x, z in pts])
    for a, b in zip(rings, rings[1:]):
        for i, c in enumerate(("HullGrey", "HullRed", "HullRed", "HullRed", "HullGrey", "Wood")):
            j = (i + 1) % 6
            p._face((a[i], a[j], b[j], b[i]), c)
    p._face(list(reversed(rings[0])), "HullGrey")
    p._face(rings[-1], "HullGrey")
    p.box((0, -20, 9.4), (11, 13, 7.4), "Bone", taper=0.92)
    p.box((0, -18.5, 14.6), (9.4, 7.5, 3.4), "Bone")
    p.box((0, -14.7, 14.9), (8.6, 0.3, 1.5), "Glass")
    p.box((0, -18.5, 16.6), (10.6, 9, 0.5), "Soot")
    p.cylinder((0, -24, 12.5), (0, -25, 21), 1.9, 1.6, "Signal", 10)
    p.cylinder((0, -25, 21), (0, -25.2, 23), 1.7, 1.6, "Soot", 10)
    for y, c in ((8, "Rust"), (-1, "Olive"), (17, "Maroon")):
        p.box((-3, y, 7.6), (5, 7.4, 3.6), c)
        p.box((3, y, 7.2), (5, 7.4, 2.8), "Olive" if c != "Olive" else "Rust")
    for y in (12.6, 3.6):
        p.cylinder((0, y, 5.5), (0, y, 18), 0.4, 0.25, "Metal", 6)
        p.cylinder((0, y, 9), (0, y - 6.5, 16.5), 0.22, 0.18, "Metal", 6)
    p.box((0, 26.5, 8.4), (3.2, 3.2, 1.8), "Soot", taper=0.8)
    for x in (-0.5, 0.5):
        p.cylinder((x, 27, 9), (x, 30.5, 11.4), 0.18, 0.12, "Dark", 6)
    p.finish()


def pine():
    p = Part("Body")
    p.cylinder((0, 0, -1), (0, 0, 2.4), 0.5, 0.35, "Wood", 5)
    for z, r, h, c in ((1.5, 3.0, 3.6, "LeafDark"), (3.4, 2.5, 3.4, "LeafDark"), (5.3, 1.9, 3.2, "Leaf"), (7.2, 1.25, 3.0, "Leaf")):
        p.cylinder((0, 0, z), (0, 0, z + h), r, 0.05, c, 7)
    p.finish()


def broadleaf():
    p = Part("Body")
    p.cylinder((0, 0, -1), (0, 0, 3), 0.5, 0.35, "Wood", 5)
    for x, y, z, r, c in ((0, 0, 4.6, 2.7, "Leaf"), (1.4, 0.7, 3.8, 1.8, "LeafDark"), (-1.2, -0.9, 4.0, 1.9, "LeafDark")):
        p.cylinder((x, y, z - r * 0.8), (x, y, z - r * 0.1), r * 0.5, r, c, 7)
        p.cylinder((x, y, z - r * 0.1), (x, y, z + r * 0.55), r, r * 0.72, c, 7)
        p.cylinder((x, y, z + r * 0.55), (x, y, z + r * 0.95), r * 0.72, r * 0.15, c, 7)
    p.finish()


MODELS = {
    "swift": swift,
    "heron": heron,
    "kestrel": kestrel,
    "shrike": shrike,
    "pelican": pelican,
    "bomb": bomb,
    "hangar": hangar,
    "tower": tower,
    "fuelTank": fuel_tank,
    "radar": radar,
    "flakGun": flak_gun,
    "ship": ship,
    "pine": pine,
    "broadleaf": broadleaf,
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, build in MODELS.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        build()
        bpy.ops.export_scene.gltf(filepath=str(OUT / f"{name}.glb"), export_format="GLB", export_yup=True)
        print(f"{name}.glb  {(OUT / f'{name}.glb').stat().st_size / 1024:.0f} kB")


main()
