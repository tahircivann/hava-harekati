"""Builds the placeholder models of Hava Harekatı and exports them to public/models/*.glb.

Run with the Python that has Blender's `bpy` module:

    pip install bpy
    python tools/blender/build_models.py

or with a normal Blender installation:

    blender --background --python tools/blender/build_models.py

Conventions the game relies on:
  * 1 unit = 1 metre, +Y is forward and +Z is up in Blender.
  * Aircraft have their origin at the centre, buildings and ships at the base.
  * Control surfaces are called "Flap...", "Aileron...", "Elevator..." and "Rudder...". Their local X axis is
    the hinge: turning around it by a positive angle moves the trailing edge down, or a rudder to the right.
  * Objects called "Prop..." spin around their forward axis, "Dish" around the vertical axis.
  * The material "Livery" is recoloured per pilot, and "Lamp" shines in the dark.
  * Landmarks must fit their boxes in src/domain/world/landmarks.ts, because those are what aircraft hit.
"""

import math
import pathlib
import sys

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
    "Viper": "#75838c",
    "Radome": "#566168",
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
    "Lamp": "#ffe2a8",
    "Rose": "#b98f78",
    "Limestone": "#d3c7ae",
    "Lead": "#76858c",
    "Marble": "#ece6d8",
    "Masonry": "#a3947f",
    "Rock": "#7a7266",
    "Steel": "#aab2b6",
    "Sandstone": "#c0aa85",
    "SandstoneDark": "#97835f",
    "Curtain": "#4d7489",
    "CurtainPale": "#8fb0bd",
    "Brick": "#b0604a",
    "Tiles": "#9c4a36",
    "Scarlet": "#c8322f",
    "Asphalt": "#4a4b4d",
    "Drab": "#6c7050",
    "SkyGrey": "#b7c3c4",
    "Burnt": "#4b3b34",
    "Leather": "#5b3a26",
    "Skin": "#c99a78",
    "Amber": "#e8b33a",
    "LampRed": "#ff5040",
    "LampGreen": "#4dffa0",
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


# Control surfaces take the rear part of the chord, from here on.
HINGE = 0.7
# Half thickness of the wing there, as a share of its largest one.
HINGE_THICKNESS = 0.54


# Aircraft are painted lighter from below, so they are harder to see against the sky.
UNDERSIDE = {"Drab": "SkyGrey", "Slate": "SkyGrey", "Maroon": "Soot", "Olive": "Belly"}


class Part:
    """One object made of simple solids, each with its own colour."""

    def __init__(self, name, origin=(0, 0, 0)):
        self.name = name
        self.origin = Vector(origin)
        self.turn = Matrix.Identity(3)
        # Aircraft get their underside colours.
        self.painted = False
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

    def loft(self, sections, colour, sides=28, colours=None):
        """Smooth tube through sections (y, z, half width, half height), closed at both ends."""
        steps = 5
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

    def panel(self, root, tip, colour, cut=False):
        """Wing or fin between two profiles, each (leading edge, trailing edge, thickness, normal).

        With `cut` it ends at the hinge, where a control surface goes on.
        """
        # Half thickness along the chord: a rounded leading edge that thins out to the back.
        foil = ((0.012, 0.3), (0.045, 0.55), (0.12, 0.83), (0.24, 0.98), (0.36, 1.0), (0.52, 0.86), (0.64, 0.66))
        ends = []
        for lead, trail, thick, normal in (root, tip):
            lead, trail, n = Vector(lead), Vector(trail), Vector(normal).normalized()
            if cut:
                back = lead.lerp(trail, HINGE)
                shape = (*foil, (HINGE, HINGE_THICKNESS))
                upper = [lead.lerp(trail, t) + n * thick / 2 * k for t, k in shape]
                lower = [lead.lerp(trail, t) - n * thick / 2 * k for t, k in reversed(shape)]
                ends.append([self.bm.verts.new(p) for p in (lead, *upper, back, *lower)])
                continue
            shape = (*foil, (0.84, 0.3))
            upper = [lead.lerp(trail, t) + n * thick / 2 * k for t, k in shape]
            lower = [lead.lerp(trail, t) - n * thick / 2 * k for t, k in reversed(shape)]
            ends.append([self.bm.verts.new(p) for p in (lead, *upper, trail, *lower)])
        a, b = ends
        for i in range(len(a)):
            j = (i + 1) % len(a)
            slot = cut and i in (len(foil) + 1, len(foil) + 2)
            self._face((a[i], a[j], b[j], b[i]), "Dark" if slot else colour)
        self._face(list(reversed(a)), colour)
        self._face(b, colour)

    def wings(self, root, tip, colour):
        """A panel and its mirror image."""
        self.panel(root, tip, colour)
        flip = lambda v: (-v[0], v[1], v[2])
        mirror = [(flip(l), flip(t), k, flip(n)) for l, t, k, n in (root, tip)]
        self.panel(mirror[0], mirror[1], colour)

    def round_tip(self, station, out, colour, steps=6):
        """Closes a wing or fin with an elliptical edge that reaches `out` beyond its last profile."""
        lead, trail, thick, normal = station
        lead, trail, out = Vector(lead), Vector(trail), Vector(out)
        middle = lead.lerp(trail, 0.45)

        def at(i):
            s = min(0.985, math.sin(math.pi / 2 * i / steps))
            k = math.sqrt(1 - s * s)
            return (middle.lerp(lead, k) + out * s, middle.lerp(trail, k) + out * s, thick * max(k, 0.12), normal)

        for i in range(steps):
            self.panel(at(i), at(i + 1), colour)

    def round_tips(self, station, out, colour):
        flip = lambda v: (-v[0], v[1], v[2])
        lead, trail, thick, normal = station
        self.round_tip(station, out, colour)
        self.round_tip((flip(lead), flip(trail), thick, flip(normal)), flip(out), colour)

    def fillets(self, station, colour, reach=0.55):
        """Blends the wing into the fuselage."""
        (x, front, z), (_, back, _), thick, normal = station
        for i, k in enumerate((1.0, 0.45, 0.15)):
            x0, x1 = x + reach * i / 3, x + reach * (i + 1) / 3
            k1 = (0.45, 0.15, 0.0)[i]
            grow = lambda at, k: ((at, front + 0.22 * k, z + 0.05 * k), (at, back - 0.5 * k, z + 0.1 * k), thick * (1 + 0.75 * k), normal)
            self.wings(grow(x0, k), grow(x1, k1), colour)

    def tube(self, profile, colour, x=0.0, z=0.0, sides=28, colours=None):
        """Open round shell around the forward axis through points (y, radius)."""
        rings = [
            [self.bm.verts.new((x + math.cos(2 * math.pi * i / sides) * r, y, z + math.sin(2 * math.pi * i / sides) * r)) for i in range(sides)]
            for y, r in profile
        ]
        for s, (a, b) in enumerate(zip(rings, rings[1:])):
            for i in range(sides):
                j = (i + 1) % sides
                self._face((a[i], a[j], b[j], b[i]), colours[s] if colours else colour)

    def radial_engine(self, y, r, x=0.0, z=0.0, lip="Livery", cylinders=9):
        """Open front of a cowling at y, with the engine behind it."""
        self.tube([(y - 0.45, r * 0.8), (y - 0.05, r * 0.82), (y + 0.03, r * 0.86), (y + 0.02, r * 0.93), (y - 0.08, r * 1.0), (y - 0.4, r * 1.03)], lip, x, z, colours=["Dark", "Dark", lip, lip, lip])
        self.cylinder((x, y - 0.46, z), (x, y - 0.42, z), r * 0.8, r * 0.8, "Dark", 20)
        self.cylinder((x, y - 0.44, z), (x, y - 0.06, z), r * 0.34, r * 0.24, "Metal", 16)
        for i in range(cylinders):
            a = 2 * math.pi * i / cylinders
            d = Vector((math.cos(a), 0, math.sin(a)))
            c = Vector((x, y - 0.26, z))
            self.cylinder(c + d * r * 0.3, c + d * r * 0.74, r * 0.12, r * 0.13, "Steel", 8)
            self.cylinder(c + d * r * 0.62, c + d * r * 0.78, r * 0.1, r * 0.08, "Dark", 6)

    def cockpit(self, y, z, w, length):
        """Dark tub with seat, instrument panel and pilot. The canopy goes over it."""
        self.loft([(y + length * 0.5, z - 0.05, w * 0.4, 0.04), (y + length * 0.3, z, w * 0.86, 0.06), (y - length * 0.3, z, w * 0.86, 0.06), (y - length * 0.5, z - 0.05, w * 0.4, 0.04)], "Dark", sides=16)
        self.box((0, y + length * 0.3, z + 0.12), (w * 1.3, 0.12, 0.2), "Dark")
        self.box((0, y - 0.24, z + 0.2), (w * 0.9, 0.09, 0.5), "Metal")
        self.loft([(y - 0.15, z + 0.04, w * 0.46, 0.13), (y - 0.02, z + 0.07, w * 0.52, 0.15), (y + 0.12, z + 0.03, w * 0.4, 0.1)], "Leather", sides=12)
        head = z + 0.33
        self.loft([(y - 0.15, head, 0.05, 0.05), (y - 0.1, head, 0.115, 0.125), (y, head, 0.13, 0.145), (y + 0.08, head - 0.01, 0.105, 0.12), (y + 0.13, head - 0.02, 0.05, 0.07)], "Leather", sides=14, colours=["Leather", "Leather", "Leather", "Skin"])
        self.box((0, y + 0.1, head + 0.035), (0.2, 0.07, 0.065), "Dark")

    def fittings(self, mast, pitot, tips):
        """Radio mast, speed probe under the left wing, and lamps at the wing tips: red left, green right."""
        x, y, z, height = mast
        self.box((x, y, z + height / 2), (0.04, 0.14, height), "Dark", taper=0.5)
        x, y, z = pitot
        self.cylinder((x, y - 0.35, z), (x, y + 0.45, z), 0.028, 0.018, "Steel", 6)
        x, y, z = tips
        for side, lamp in ((-1, "LampRed"), (1, "LampGreen")):
            self.cylinder((side * x, y - 0.09, z), (side * x, y + 0.09, z), 0.06, 0.035, lamp, 8)

    def hinged(self, root, tip, colour, surfaces):
        """A panel with control surfaces (name, from, to, colour) along its span, both from 0 to 1."""
        at = lambda s: tuple(
            tuple(a + (b - a) * s for a, b in zip(u, v)) if isinstance(u, tuple) else u + (v - u) * s for u, v in zip(root, tip)
        )
        done = 0
        for name, start, end, paint in surfaces:
            if start > done:
                self.panel(at(done), at(start), colour)
            self.panel(at(start), at(end), colour, cut=True)
            control_surface(name, at(start + 0.006), at(end - 0.006), paint)
            done = end
        if done < 1:
            self.panel(at(done), at(1), colour)

    def hinged_wings(self, root, tip, colour, surfaces):
        flip = lambda v: (-v[0], v[1], v[2])
        mirror = [(flip(l), flip(t), k, flip(n)) for l, t, k, n in (root, tip)]
        self.hinged(root, tip, colour, [(f"{name}Right", *rest) for name, *rest in surfaces])
        self.hinged(mirror[0], mirror[1], colour, [(f"{name}Left", *rest) for name, *rest in surfaces])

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

    def revolve(self, centre, profile, colour, sides=20):
        """Round solid around the vertical axis through points (radius, height), closed at both ends."""
        cx, cy, cz = centre
        rings = [
            [
                self.bm.verts.new((cx + math.cos(2 * math.pi * i / sides) * r, cy + math.sin(2 * math.pi * i / sides) * r, cz + z))
                for i in range(sides)
            ]
            for r, z in ((max(r, 0.05), z) for r, z in profile)
        ]
        for a, b in zip(rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                self._face((a[i], a[j], b[j], b[i]), colour)
        self._face(list(reversed(rings[0])), colour)
        self._face(rings[-1], colour)

    def dome(self, centre, radius, height, colour="Lead", sides=20):
        steps = 5
        arc = [math.pi / 2 * i / steps for i in range(steps + 1)]
        self.revolve(centre, [(math.cos(a) * radius, math.sin(a) * height) for a in arc], colour, sides)
        x, y, z = centre
        self.cylinder((x, y, z + height - 0.2), (x, y, z + height + radius * 0.22), radius * 0.03, 0.02, "Livery", 5)

    def minaret(self, x, y, height, colour="Limestone", r=1.7):
        shaft = height * 0.76
        self.box((x, y, height * 0.09), (r * 2.7, r * 2.7, height * 0.18), colour)
        self.cylinder((x, y, height * 0.18), (x, y, shaft), r, r * 0.8, colour, 10)
        for z in (height * 0.46, height * 0.62, shaft):
            self.cylinder((x, y, z - 1.2), (x, y, z), r * 0.9, r * 1.6, "Marble", 10)
            self.cylinder((x, y, z), (x, y, z + 0.5), r * 1.6, r * 1.6, "Lamp", 10)
        self.cylinder((x, y, shaft), (x, y, height * 0.83), r * 0.75, r * 0.7, colour, 10)
        self.cylinder((x, y, height * 0.83), (x, y, height), r * 0.95, 0.05, "Lead", 10)

    def finish(self):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        if self.name != "Canopy" and self.painted:
            for face in self.bm.faces:
                under = UNDERSIDE.get(self.materials[face.material_index])
                if under and face.normal.z < -0.3:
                    face.material_index = self._slot(under)
        mesh = bpy.data.meshes.new(self.name)
        self.bm.transform(self.turn.inverted().to_4x4() @ Matrix.Translation(-self.origin))
        self.bm.to_mesh(mesh)
        self.bm.free()
        # Round shapes shade smoothly, real edges stay sharp.
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=0.62)
        for name in self.materials:
            mesh.materials.append(material(name))
        obj = bpy.data.objects.new(self.name, mesh)
        obj.location = self.origin
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = self.turn.to_quaternion()
        bpy.context.scene.collection.objects.link(obj)
        return obj


def control_surface(name, root, tip, colour):
    """The rear part of a wing or fin, as an object that turns around its hinge."""
    ends = []
    for lead, trail, thick, normal in (root, tip):
        lead, trail, n = Vector(lead), Vector(trail), Vector(normal).normalized()
        ends.append((lead.lerp(trail, HINGE), lead.lerp(trail, HINGE + 0.012), trail, n * thick / 2 * HINGE_THICKNESS))
    (hinge_a, front_a, trail_a, rise_a), (hinge_b, front_b, trail_b, rise_b) = ends
    p = Part(name, (hinge_a + hinge_b) / 2)
    p.painted = True
    along = (hinge_b - hinge_a).normalized()
    # The hinge always points to the right, or up on a fin, so that positive angles mean the same on both sides.
    if along.x < -0.5 or along.z < -0.5:
        along = -along
    back = (trail_a + trail_b - hinge_a - hinge_b).normalized()
    back = (back - along * back.dot(along)).normalized()
    p.turn = Matrix((along, -back, along.cross(-back))).transposed()
    a, b = ([p.bm.verts.new(v) for v in (front + rise, trail + rise * 0.12, trail - rise * 0.12, front - rise)] for _, front, trail, rise in ends)
    for i, paint in enumerate((colour, "Dark", colour, "Dark")):
        j = (i + 1) % 4
        p._face((a[i], a[j], b[j], b[i]), paint)
    p._face(list(reversed(a)), "Dark")
    p._face(b, "Dark")
    p.finish()


def propeller(name, y, x=0.0, z=0.0, radius=1.5, blades=3, spinner="Livery", hub=0.3):
    """Twisted blades with painted tips around a rounded spinner."""
    prop = Part(name, (x, y, z))
    prop.tube([(y - 0.16, hub), (y + 0.12, hub * 1.0), (y + 0.34, hub * 0.84), (y + 0.52, hub * 0.55), (y + 0.62, hub * 0.24), (y + 0.65, 0.01)], spinner, x, z, 20)
    prop.cylinder((x, y - 0.17, z), (x, y - 0.15, z), hub, hub, "Dark", 20)
    # Distance from the hub, width, twist and thickness.
    shape = ((0.12, 0.13, 1.1, 0.13), (0.26, 0.2, 0.95, 0.09), (0.5, 0.27, 0.66, 0.06), (0.75, 0.25, 0.48, 0.045), (0.88, 0.21, 0.42, 0.035), (0.96, 0.14, 0.4, 0.03), (1.0, 0.04, 0.38, 0.02))
    for i in range(blades):
        around = Matrix.Rotation(2 * math.pi * i / blades, 3, "Y")
        rings = []
        for r, width, twist, thick in shape:
            turn = around @ Matrix.Rotation(twist, 3, "Z")
            up = around @ Vector((0, 0, r * radius))
            section = ((-0.5, 0), (-0.2, 0.5), (0.2, 0.42), (0.5, 0), (0.2, -0.42), (-0.2, -0.5))
            rings.append([prop.bm.verts.new(Vector((x, y + 0.1, z)) + up + turn @ Vector((a * width, b * thick, 0))) for a, b in section])
        for k, (a, b) in enumerate(zip(rings, rings[1:])):
            for n in range(6):
                m = (n + 1) % 6
                prop._face((a[n], a[m], b[m], b[n]), "Amber" if k >= 4 else "Dark")
        prop._face(rings[-1], "Amber")
    prop.finish()


def canopy(sections):
    p = Part("Canopy")
    p.loft(sections, "Glass", sides=20)
    p.finish()


UP = (0, 0, 1)


def insignia(p, x, y, z, r, half_thickness):
    """Our own marking: a ring in the pilot's colour with a bright dot, on both sides of both wings."""
    for sx in (-x, x):
        for up in (1, -1):
            for radius, lift, colour in ((r, 0.0, "Navy"), (r * 0.78, 0.02, "Livery"), (r * 0.36, 0.04, "Ivory")):
                h = z + up * (half_thickness + lift)
                p.cylinder((sx, y, h - up * 0.05), (sx, y, h), radius, radius, colour, 18)


def cockpit_frame(p, y0, y1, z, w, h, bars=3):
    """Thin hoops over a canopy."""
    for i in range(bars):
        y = y0 + (y1 - y0) * i / (bars - 1)
        points = [(math.cos(math.pi * k / 8) * w, math.sin(math.pi * k / 8) * h) for k in range(9)]
        for (xa, za), (xb, zb) in zip(points, points[1:]):
            p.cylinder((xa, y, z + za), (xb, y, z + zb), 0.022, 0.022, "Metal", 5)


def swift():
    """Light interceptor in bare metal: slim, short elliptical wings, all engine."""
    p = Part("Body")
    p.painted = True
    p.loft(
        [(4.2, 0, 0.3, 0.3), (3.7, 0, 0.52, 0.56), (2.2, 0.02, 0.62, 0.78), (0.4, 0.06, 0.62, 0.8), (-2.0, 0.18, 0.38, 0.5), (-3.4, 0.27, 0.2, 0.3), (-4.5, 0.34, 0.05, 0.12)],
        "Silver",
        colours=["Livery", "Livery", "Silver", "Silver", "Livery", "Silver"],
    )
    # Dull paint in front of the windscreen against glare.
    p.loft([(3.6, 0.5, 0.12, 0.05), (2.6, 0.7, 0.3, 0.08), (1.4, 0.76, 0.34, 0.09), (0.6, 0.78, 0.3, 0.08)], "Navy", sides=12)
    glass = [(0.7, 0.74, 0.08, 0.05), (0.15, 0.84, 0.34, 0.33), (-0.5, 0.88, 0.37, 0.4), (-1.2, 0.8, 0.28, 0.32), (-1.9, 0.62, 0.06, 0.1)]
    canopy(glass)
    cockpit_frame(p, 0.12, -0.75, 0.86, 0.36, 0.385, 2)
    p.cockpit(-0.35, 0.82, 0.34, 1.3)
    root = ((0.4, 1.2, -0.4), (0.4, -1.2, -0.4), 0.34, UP)
    middle = ((2.6, 0.95, -0.12), (2.6, -1.0, -0.12), 0.24, UP)
    outer = ((4.0, 0.45, 0.05), (4.0, -0.75, 0.05), 0.14, UP)
    p.hinged_wings(root, middle, "Silver", [("Flap", 0.2, 0.97, "Silver")])
    p.hinged_wings(middle, outer, "Silver", [("Aileron", 0.05, 0.97, "Silver")])
    p.fillets(root, "Silver", 0.5)
    p.round_tips(outer, (0.78, -0.12, 0.09), "Livery")
    insignia(p, 3.05, 0.22, -0.065, 0.4, 0.108)
    tail = ((1.6, -3.7, 0.4), (1.6, -4.3, 0.4), 0.05, UP)
    p.hinged_wings(((0.1, -3.2, 0.34), (0.1, -4.3, 0.34), 0.13, UP), tail, "Silver", [("Elevator", 0.12, 0.96, "Silver")])
    p.round_tips(tail, (0.22, -0.03, 0.01), "Silver")
    s = (1, 0, 0)
    fin = ((0, -3.95, 1.7), (0, -4.6, 1.6), 0.06, s)
    p.hinged(((0, -2.9, 0.5), (0, -4.5, 0.3), 0.15, s), fin, "Livery", [("Rudder", 0.12, 0.94, "Navy")])
    p.round_tip(fin, (0, -0.06, 0.2), "Livery")
    # Radiator under the belly
    p.loft([(0.7, -0.92, 0.26, 0.17), (0.2, -0.93, 0.32, 0.24), (-0.9, -0.78, 0.28, 0.22), (-1.8, -0.42, 0.12, 0.1)], "Silver", sides=16)
    p.box((0, 0.71, -0.92), (0.42, 0.03, 0.24), "Dark")
    for x in (-0.6, 0.6):
        for k in range(6):
            y = 3.25 - k * 0.27
            p.cylinder((x * 0.9, y, 0.26), (x * 1.18, y - 0.2, 0.24), 0.055, 0.05, "Burnt", 7)
        for r in (1.55, 1.9):
            p.cylinder((math.copysign(r, x), 0.7, -0.24), (math.copysign(r, x), 1.4, -0.24), 0.05, 0.035, "Dark", 7)
    p.fittings((0, -2.1, 0.62, 0.5), (-3.5, 0.75, -0.12), (4.72, -0.2, 0.14))
    p.finish()
    propeller("Prop", 4.15, radius=1.55, blades=4, hub=0.3)
    wing_rockets([[(x, 0.25, z)] for x, z in ((2.4, -0.43), (2.85, -0.36))])


def heron():
    """Heavy attack aircraft: two engines, long nose with guns, racks for many rockets."""
    p = Part("Body")
    p.painted = True
    p.loft(
        [(5.5, -0.15, 0.22, 0.22), (5.2, -0.13, 0.48, 0.48), (4.5, -0.1, 0.74, 0.76), (2.6, 0, 0.88, 1.02), (-0.4, 0.05, 0.86, 1.02), (-2.6, 0.2, 0.58, 0.7), (-4.2, 0.34, 0.32, 0.42), (-5.7, 0.46, 0.08, 0.14)],
        "Slate",
        colours=["Livery", "Slate", "Slate", "Slate", "Slate", "Livery", "Slate"],
    )
    canopy([(2.9, 0.92, 0.08, 0.06), (2.2, 1.06, 0.46, 0.42), (1.3, 1.12, 0.5, 0.5), (0.3, 1.08, 0.46, 0.46), (-1.0, 0.86, 0.08, 0.12)])
    cockpit_frame(p, 2.15, 0.35, 1.09, 0.49, 0.49, 4)
    p.cockpit(1.35, 1.03, 0.46, 1.9)
    root = ((0.6, 1.9, -0.2), (0.6, -1.2, -0.2), 0.5, UP)
    middle = ((3.0, 1.75, 0.0), (3.0, -1.05, 0.0), 0.42, UP)
    outer = ((6.6, 1.1, 0.4), (6.6, -0.6, 0.4), 0.2, UP)
    p.hinged_wings(root, middle, "Slate", [("FlapInner", 0.18, 0.72, "Slate")])
    p.hinged_wings(middle, outer, "Slate", [("FlapOuter", 0.04, 0.42, "Slate"), ("Aileron", 0.46, 0.97, "Slate")])
    p.fillets(root, "Slate")
    p.round_tips(outer, (1.1, -0.1, 0.12), "Livery")
    insignia(p, 5.2, 0.62, 0.245, 0.5, 0.15)
    for x in (-2.7, 2.7):
        p.tube([(3.0, 0.76), (2.4, 0.79), (1.6, 0.76), (0.6, 0.68), (-0.6, 0.5), (-1.6, 0.22), (-2.1, 0.02)], "Slate", x, colours=["Livery", "Slate", "Slate", "Slate", "Slate", "Slate"])
        p.radial_engine(3.4, 0.74, x, lip="Navy")
        for side in (-1, 1):
            p.cylinder((x + side * 0.72, 2.2, -0.25), (x + side * 0.82, 1.3, -0.32), 0.11, 0.09, "Burnt", 9)
        p.box((x, 1.6, -0.74), (0.34, 1.0, 0.22), "Slate", taper=1.2)
    tail = ((2.6, -4.6, 0.55), (2.6, -5.5, 0.55), 0.09, UP)
    p.hinged_wings(((0.1, -4.2, 0.45), (0.1, -5.6, 0.45), 0.18, UP), tail, "Slate", [("Elevator", 0.12, 0.94, "Slate")])
    s = (1, 0, 0)
    for x, which in ((-2.6, "RudderLeft"), (2.6, "RudderRight")):
        low, high = ((x, -4.3, -0.2), (x, -5.7, -0.2), 0.12, s), ((x, -4.9, 1.65), (x, -5.75, 1.6), 0.07, s)
        p.hinged(low, high, "Livery", [(which, 0.06, 0.94, "Navy")])
        p.round_tip(high, (0, -0.08, 0.28), "Livery")
        p.round_tip(low, (0, -0.05, -0.28), "Livery")
    for x, z in ((-0.3, -0.38), (0.3, -0.38), (-0.17, 0.02), (0.17, 0.02)):
        p.cylinder((x, 4.7, z), (x, 5.75, z), 0.06, 0.045, "Dark", 8)
    p.box((0, 0.6, -1.0), (0.9, 3.6, 0.2), "Navy")
    p.fittings((0, -1.7, 0.72, 0.6), (-5.9, 1.2, 0.25), (7.62, 0.1, 0.52))
    p.finish()
    propeller("PropLeft", 3.5, x=-2.7, radius=1.6, hub=0.26)
    propeller("PropRight", 3.5, x=2.7, radius=1.6, hub=0.26)
    wing_rockets([[(x, 0.5, z), (x, 0.5, z - 0.25)] for x, z in ((4.75, -0.12), (5.1, -0.07), (5.45, -0.02), (5.8, 0.03))])


def kestrel():
    p = Part("Body")
    p.painted = True
    p.loft(
        [(3.05, 0.0, 0.94, 0.94), (2.2, 0.02, 0.98, 1.0), (1.6, 0.04, 0.95, 0.99), (0.6, 0.08, 0.86, 0.95), (-0.8, 0.12, 0.72, 0.84), (-2.2, 0.2, 0.5, 0.6), (-3.3, 0.28, 0.3, 0.38), (-4.5, 0.36, 0.06, 0.12)],
        "Drab",
        colours=["Livery", "Drab", "Drab", "Drab", "Drab", "Livery", "Drab"],
    )
    p.radial_engine(3.42, 0.91)
    # Cooling flaps behind the engine
    for i in range(16):
        a = 2 * math.pi * (i + 0.5) / 16
        if math.sin(a) < -0.75:
            continue
        turn = Matrix.Rotation(-a, 3, "Y")
        p.box(turn @ Vector((1.01, 1.98, 0)) + Vector((0, 0, 0.02)), (0.05, 0.34, 0.33), "Drab", turn @ Matrix.Rotation(0.09, 3, "Z"))
    canopy([(1.2, 0.84, 0.08, 0.06), (0.65, 0.93, 0.42, 0.42), (-0.05, 0.98, 0.46, 0.5), (-0.8, 0.92, 0.38, 0.42), (-1.65, 0.74, 0.07, 0.1)])
    cockpit_frame(p, 0.6, -0.5, 0.95, 0.44, 0.475)
    p.cockpit(0.1, 0.93, 0.42, 1.5)
    insignia(p, 3.4, 0.33, -0.015, 0.48, 0.135)
    # Gull wing: a short rising inner panel, then a long flat outer one with coloured tips.
    root = ((0.55, 1.35, -0.35), (0.55, -1.15, -0.35), 0.42, UP)
    knee = ((1.9, 1.3, 0.02), (1.9, -1.05, 0.02), 0.34, UP)
    outer = ((4.5, 0.85, -0.04), (4.5, -0.75, -0.04), 0.2, UP)
    p.hinged_wings(root, knee, "Drab", [("FlapInner", 0.3, 0.97, "Drab")])
    p.hinged_wings(knee, outer, "Drab", [("FlapOuter", 0.02, 0.4, "Drab"), ("Aileron", 0.44, 0.97, "Drab")])
    p.fillets(root, "Drab")
    p.round_tips(outer, (0.88, -0.08, 0.02), "Livery")
    # Tail
    tail = ((1.8, -3.6, 0.42), (1.8, -4.35, 0.42), 0.07, UP)
    p.hinged_wings(((0.15, -3.1, 0.38), (0.15, -4.4, 0.38), 0.16, UP), tail, "Drab", [("Elevator", 0.12, 0.95, "Drab")])
    p.round_tips(tail, (0.26, -0.03, 0.0), "Drab")
    side = (1, 0, 0)
    fin = ((0, -3.7, 1.8), (0, -4.6, 1.7), 0.08, side)
    p.hinged(((0, -2.7, 0.55), (0, -4.45, 0.3), 0.18, side), fin, "Drab", [("Rudder", 0.12, 0.95, "Livery")])
    p.round_tip(fin, (0, -0.1, 0.28), "Livery")
    # Guns, exhausts, air scoop
    for x in (-2.2, 2.2):
        for dx in (0, 0.28):
            p.cylinder((x + math.copysign(dx, x), 1.0, 0.0), (x + math.copysign(dx, x), 1.85 - dx, 0.0), 0.055, 0.04, "Dark", 8)
    for x in (-0.95, 0.95):
        for k in range(3):
            p.cylinder((x * 0.94, 1.75 - k * 0.12, -0.3 - k * 0.17), (x * 1.08, 1.35 - k * 0.12, -0.34 - k * 0.17), 0.075, 0.065, "Burnt", 8)
    p.loft([(1.9, -1.0, 0.24, 0.13), (1.3, -1.0, 0.3, 0.18), (-0.2, -0.85, 0.28, 0.16), (-1.0, -0.62, 0.1, 0.06)], "Drab", sides=16)
    p.box((0, 1.91, -1.0), (0.38, 0.03, 0.17), "Dark")
    p.fittings((0, -1.75, 0.68, 0.6), (-3.95, 1.05, -0.08), (5.3, 0.05, -0.02))
    p.finish()
    propeller("Prop", 3.5, radius=1.65, hub=0.27)
    wing_rockets([[(x, 0.35, z)] for x, z in ((1.9, -0.6), (2.35, -0.55), (2.8, -0.5), (3.25, -0.45))])


def shrike():
    p = Part("Body")
    p.painted = True
    p.loft(
        [(4.1, -0.05, 0.3, 0.3), (3.4, -0.05, 0.54, 0.6), (1.4, 0.0, 0.7, 0.84), (-0.8, 0.05, 0.66, 0.78), (-2.6, 0.14, 0.4, 0.48), (-4.3, 0.22, 0.07, 0.12)],
        "Maroon",
        colours=["Bone", "Maroon", "Maroon", "Maroon", "Soot"],
    )
    canopy([(0.85, 0.7, 0.07, 0.05), (0.3, 0.8, 0.36, 0.33), (-0.5, 0.84, 0.37, 0.36), (-1.7, 0.62, 0.06, 0.08)])
    cockpit_frame(p, 0.26, -0.8, 0.82, 0.37, 0.35)
    p.cockpit(-0.2, 0.78, 0.34, 1.3)
    # Swept, square-cut wings with bright bars
    root = ((0.5, 1.6, -0.3), (0.5, -1.0, -0.3), 0.36, UP)
    outer = ((3.6, 0.5, 0.02), (3.6, -1.1, 0.02), 0.2, UP)
    bar = ((4.2, 0.28, 0.08), (4.2, -1.12, 0.08), 0.17, UP)
    p.hinged_wings(root, outer, "Maroon", [("Flap", 0.14, 0.52, "Maroon"), ("Aileron", 0.56, 0.97, "Maroon")])
    p.fillets(root, "Maroon", 0.5)
    p.wings(outer, bar, "Bone")
    p.round_tips(bar, (0.7, -0.24, 0.08), "Soot")
    # Twin tail
    p.hinged_wings(((0.1, -3.2, 0.25), (0.1, -4.35, 0.25), 0.14, UP), ((1.75, -3.4, 0.25), (1.75, -4.4, 0.25), 0.08, UP), "Maroon", [("Elevator", 0.12, 0.94, "Maroon")])
    for x, which in ((-1.75, "RudderLeft"), (1.75, "RudderRight")):
        s = (1, 0, 0)
        low, high = ((x, -3.2, -0.15), (x, -4.45, -0.15), 0.12, s), ((x, -3.75, 1.2), (x, -4.6, 1.2), 0.07, s)
        p.hinged(low, high, "Bone", [(which, 0.06, 0.94, "Soot")])
        p.round_tip(high, (0, -0.08, 0.22), "Bone")
        p.round_tip(low, (0, -0.05, -0.18), "Bone")
    for x in (-1.6, 1.6):
        p.cylinder((x, 0.9, -0.2), (x, 2.2, -0.2), 0.08, 0.05, "Dark", 8)
    for x in (-0.62, 0.62):
        for k in range(6):
            y = 3.0 - k * 0.27
            p.cylinder((x * 0.88, y, 0.2), (x * 1.16, y - 0.2, 0.18), 0.055, 0.05, "Burnt", 7)
    p.loft([(1.5, -0.9, 0.3, 0.15), (0.9, -0.9, 0.36, 0.22), (-0.4, -0.74, 0.3, 0.16), (-1.2, -0.5, 0.1, 0.06)], "Maroon", sides=16)
    p.box((0, 1.51, -0.9), (0.46, 0.03, 0.2), "Dark")
    p.fittings((0, -1.9, 0.58, 0.5), (-3.2, 0.7, -0.05), (4.82, -0.5, 0.15))
    p.finish()
    propeller("Prop", 4.0, z=-0.05, radius=1.5, spinner="Bone", hub=0.29)


def pelican():
    p = Part("Body")
    p.painted = True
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
    canopy([(5.0, 1.3, 0.3, 0.1), (4.3, 1.5, 0.75, 0.55), (3.2, 1.5, 0.75, 0.5), (2.4, 1.4, 0.3, 0.1)])
    p.cockpit(3.75, 1.5, 0.7, 1.8)
    cockpit_frame(p, 4.3, 3.2, 1.5, 0.76, 0.54)
    # Top turret
    p.cylinder((0, -0.8, 1.4), (0, -0.8, 2.15), 0.7, 0.45, "Glass", 8)
    p.hinged_wings(((0.8, 2.6, 1.05), (0.8, -1.4, 1.05), 0.6, UP), ((8.6, 1.5, 1.45), (8.6, -0.6, 1.45), 0.26, UP), "Olive", [("Flap", 0.1, 0.5, "Olive"), ("Aileron", 0.56, 0.97, "Olive")])
    p.round_tips(((8.6, 1.5, 1.45), (8.6, -0.6, 1.45), 0.26, UP), (2.0, -0.1, 0.1), "Bone")
    p.fillets(((0.8, 2.6, 1.05), (0.8, -1.4, 1.05), 0.6, UP), "Olive", 0.9)
    p.fittings((0, 1.2, 1.6, 0.8), (-7.5, 1.9, 1.3), (10.5, 0.3, 1.55))
    for x in (-3.9, 3.9):
        p.tube([(3.7, 0.84), (2.6, 0.86), (1.2, 0.8), (0, 0.62), (-1.2, 0.36), (-2.1, 0.02)], "Maroon", x, 0.9, colours=["Soot", "Maroon", "Maroon", "Maroon", "Maroon"])
        p.radial_engine(4.1, 0.82, x, 0.9, lip="Soot")
    p.hinged_wings(((0.2, -5.0, 1.0), (0.2, -6.8, 1.0), 0.22, UP), ((3.4, -5.4, 1.15), (3.4, -6.7, 1.15), 0.1, UP), "Olive", [("Elevator", 0.12, 0.95, "Olive")])
    s = (1, 0, 0)
    p.hinged(((0, -4.4, 1.1), (0, -6.9, 0.9), 0.25, s), ((0, -6.0, 3.6), (0, -7.2, 3.5), 0.1, s), "Bone", [("Rudder", 0.1, 0.95, "Soot")])
    p.box((0, 0.6, -1.8), (1.5, 4.2, 0.25), "Soot")
    p.finish()
    propeller("PropLeft", 4.2, x=-3.9, z=0.9, radius=1.9, spinner="Bone")
    propeller("PropRight", 4.2, x=3.9, z=0.9, radius=1.9, spinner="Bone")


def homing_rocket(p, x, y, z, k=1.0):
    """Slim body with a glass seeker, four wings and four tail fins. `y` is its middle."""
    p.tube([(y + a * k, r * k) for a, r in ((-1.5, 0.09), (-1.5, 0.11), (1.05, 0.11), (1.35, 0.085), (1.48, 0.03), (1.5, 0.002))], "Ivory", x, z, 12, ["Dark", "Ivory", "Ivory", "Glass", "Glass"])
    p.cylinder((x, y - 1.49 * k, z), (x, y - 1.47 * k, z), 0.09 * k, 0.09 * k, "Dark", 12)
    p.cylinder((x, y + 0.72 * k, z), (x, y + 0.84 * k, z), 0.114 * k, 0.114 * k, "Signal", 12)
    for a in range(4):
        turn = Matrix.Rotation(a * math.pi / 2 + math.pi / 4, 3, "Y")
        for along, size in ((-1.25, 0.42), (0.55, 0.26)):
            p.box(Vector((x, y + along * k, z)) + turn @ Vector((0, 0, 0.24 * k)), (0.025 * k, size * k, 0.3 * k), "Steel", turn, taper=0.7)


def wing_rockets(parts):
    """Plain rockets on both wings. Every entry of `parts` is a list of places (x, y, z) and disappears as one."""
    for i, places in enumerate(parts):
        r = Part(f"Rocket{i + 1}", places[0])
        for x0, y, z in places:
            for x in (-x0, x0):
                r.tube([(y - 0.75, 0.05), (y - 0.72, 0.075), (y + 0.4, 0.075), (y + 0.5, 0.095), (y + 0.7, 0.075), (y + 0.86, 0.003)], "Metal", x, z, 10, ["Dark", "Metal", "Amber", "Dark", "Dark"])
                r.cylinder((x, y - 0.74, z), (x, y - 0.73, z), 0.07, 0.07, "Dark", 10)
                r.box((x, y, z + 0.14), (0.04, 0.5, 0.16), "Dark")
                for a in range(4):
                    turn = Matrix.Rotation(a * math.pi / 2 + math.pi / 4, 3, "Y")
                    r.box(Vector((x, y - 0.6, z)) + turn @ Vector((0, 0, 0.13)), (0.02, 0.22, 0.14), "Steel", turn, taper=0.7)
        r.finish()


def f16():
    """Jet fighter: air intake under the chin, bubble canopy, wings that blend into the body."""
    p = Part("Body")
    p.painted = True
    p.loft(
        [(7.0, 0.0, 0.02, 0.02), (6.4, 0.02, 0.17, 0.17), (5.2, 0.05, 0.38, 0.38), (3.6, 0.1, 0.55, 0.54), (1.6, 0.14, 0.72, 0.62), (-1.0, 0.15, 0.82, 0.66), (-3.6, 0.12, 0.72, 0.62), (-5.4, 0.1, 0.58, 0.58), (-6.0, 0.1, 0.52, 0.52)],
        "Viper",
        colours=["Radome", "Radome", "Viper", "Viper", "Viper", "Viper", "Viper", "Radome"],
    )
    p.cylinder((0, 6.95, 0), (0, 7.75, 0), 0.03, 0.012, "Steel", 6)
    # Pale belly, and the intake that hangs below it.
    p.loft([(4.6, -0.13, 0.3, 0.26), (3.0, -0.16, 0.5, 0.4), (0.0, -0.2, 0.7, 0.46), (-3.0, -0.12, 0.62, 0.46), (-5.2, 0.02, 0.45, 0.45)], "Belly")
    p.loft([(2.9, -0.78, 0.5, 0.3), (1.6, -0.78, 0.58, 0.36), (-0.8, -0.62, 0.6, 0.38), (-3.2, -0.34, 0.4, 0.28)], "Belly", sides=24)
    p.loft([(2.93, -0.78, 0.42, 0.23), (2.7, -0.78, 0.42, 0.23)], "Dark", sides=24)
    p.loft([(1.0, 0.72, 0.1, 0.05), (-0.6, 0.76, 0.24, 0.12), (-3.4, 0.68, 0.18, 0.1), (-4.6, 0.6, 0.05, 0.05)], "Livery", sides=14)
    glass = [(4.5, 0.42, 0.06, 0.05), (3.9, 0.56, 0.3, 0.27), (3.1, 0.66, 0.4, 0.44), (2.1, 0.68, 0.38, 0.4), (1.1, 0.66, 0.2, 0.17), (0.7, 0.66, 0.05, 0.05)]
    canopy(glass)
    p.cockpit(2.85, 0.58, 0.36, 1.7)
    # Sharp shoulders in front of the wings
    p.wings(((0.4, 3.5, 0.13), (0.4, 0.6, 0.13), 0.12, UP), ((1.3, 1.0, 0.1), (1.3, 0.6, 0.1), 0.05, UP), "Viper")
    root = ((0.5, 1.45, 0.1), (0.5, -2.5, 0.1), 0.2, UP)
    middle = ((3.0, -0.3, 0.1), (3.0, -2.35, 0.1), 0.11, UP)
    outer = ((4.3, -1.2, 0.1), (4.3, -2.27, 0.1), 0.06, UP)
    p.hinged_wings(root, middle, "Viper", [("Flap", 0.22, 0.98, "Viper")])
    p.hinged_wings(middle, outer, "Viper", [("Aileron", 0.03, 0.9, "Viper")])
    p.fillets(root, "Viper", 0.6)
    tail = ((2.55, -5.55, 0.0), (2.55, -6.35, 0.0), 0.05, UP)
    p.hinged_wings(((0.5, -4.2, 0.05), (0.5, -6.1, 0.05), 0.11, UP), tail, "Viper", [("Elevator", 0.08, 0.97, "Viper")])
    s = (1, 0, 0)
    waist = ((0, -4.75, 2.45), (0, -6.0, 2.45), 0.08, s)
    p.hinged(((0, -2.7, 0.6), (0, -5.6, 0.6), 0.17, s), waist, "Viper", [("Rudder", 0.1, 0.97, "Viper")])
    p.panel(waist, ((0, -5.35, 3.15), (0, -6.2, 3.15), 0.06, s), "Livery")
    for x in (-1, 1):
        p.panel(((x * 0.42, -3.7, -0.25), (x * 0.42, -4.9, -0.25), 0.07, s), ((x * 0.72, -4.2, -0.95), (x * 0.72, -4.95, -0.95), 0.04, s), "Viper")
        # Rails at the tips and pylons below the wings
        p.box((x * 4.38, -1.6, 0.1), (0.12, 2.0, 0.1), "Livery")
        p.box((x * 3.0, -1.2, -0.08), (0.08, 1.5, 0.3), "Viper")
    # Nozzle with its petals
    p.tube([(-5.9, 0.53), (-6.4, 0.5), (-6.85, 0.4), (-6.85, 0.36), (-6.3, 0.42), (-6.1, 0.42)], "Burnt", 0, 0.1, 20, ["Metal", "Burnt", "Burnt", "Dark", "Dark"])
    p.cylinder((0, -6.15, 0.1), (0, -6.1, 0.1), 0.42, 0.42, "Dark", 20)
    p.box((-0.6, 2.45, 0.38), (0.12, 0.5, 0.12), "Dark")
    insignia(p, 2.55, -1.2, 0.1, 0.46, 0.066)
    p.fittings((0, -1.2, 0.8, 0.35), (-0.42, 5.0, -0.1), (4.42, -1.1, 0.1))
    p.finish()
    # The game hides them from the last to the first as they are fired.
    for i, (x, y, z) in enumerate(((3.0, -0.9, -0.36), (-3.0, -0.9, -0.36), (4.55, -1.3, 0.1), (-4.55, -1.3, 0.1))):
        r = Part(f"Rocket{i + 1}", (x, y, z))
        homing_rocket(r, x, y, z)
        r.finish()


def rocket():
    p = Part("Body")
    homing_rocket(p, 0, 0, 0)
    p.finish()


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


def windows(p, x, y, z, width, height, columns, side, colour="Glass", share=0.45):
    """A row of tall windows on a wall that looks along the axis `side`: +x, -x, +y or -y."""
    step = width / columns
    for i in range(columns):
        o = (i - (columns - 1) / 2) * step
        across = side in ("+y", "-y")
        centre = (x + o, y, z) if across else (x, y + o, z)
        size = (step * share, 0.5, height) if across else (0.5, step * share, height)
        p.box(centre, size, colour)


def around(p, half_x, half_y, z, height, columns, colour="Glass", share=0.45):
    windows(p, 0, half_y, z, half_x * 2, height, columns, "+y", colour, share)
    windows(p, 0, -half_y, z, half_x * 2, height, columns, "-y", colour, share)
    windows(p, half_x, 0, z, half_y * 2, height, columns, "+x", colour, share)
    windows(p, -half_x, 0, z, half_y * 2, height, columns, "-x", colour, share)


def imperial_mosque(p, stone, trim, heights):
    """Square hall, half domes on all sides, a ring of small domes and four minarets."""
    p.box((0, 0, 7), (62, 62, 30), stone)
    around(p, 31, 31, 7, 4.5, 9)
    around(p, 31, 31, 14.5, 4.5, 9)
    p.box((0, 0, 21.6), (63.4, 63.4, 1), trim)
    p.box((0, 0, 28), (43, 43, 12), stone)
    around(p, 21.5, 21.5, 28.5, 4, 7)
    p.box((0, 0, 34.2), (44, 44, 0.8), trim)
    for x, y in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        p.dome((x * 17.5, y * 17.5, 22), 13.5, 12.5)
    for x in (-1, 1):
        for y in (-1, 1):
            p.dome((x * 25, y * 25, 22), 5.2, 5.4, sides=12)
            p.cylinder((x * 18, y * 18, 22), (x * 18, y * 18, 38), 2.6, 2.2, stone, 8)
            p.dome((x * 18, y * 18, 38), 2.5, 3, sides=8)
    p.cylinder((0, 0, 34), (0, 0, 39), 14.4, 14, stone, 24)
    for i in range(16):
        a = 2 * math.pi * i / 16
        p.box((math.cos(a) * 14.1, math.sin(a) * 14.1, 36.6), (0.6, 1.8, 2.8), "Lamp", Matrix.Rotation(a, 3, "Z"))
    p.dome((0, 0, 39), 14, 12, sides=28)
    for (x, y), h in zip(((-34, -34), (34, -34), (-34, 34), (34, 34)), heights):
        p.minaret(x, y, h, "Limestone")


def hagia_sophia():
    p = Part("Body")
    imperial_mosque(p, "Rose", "Masonry", (72, 72, 68, 68))
    for x in (-1, 1):
        for y in (-13, 13):
            p.box((x * 27, y, 16), (12, 8, 34), "Rose", taper=0.8)
    p.finish()


def blue_mosque():
    p = Part("Body")
    imperial_mosque(p, "Limestone", "Lead", (72, 72, 72, 72))
    # Courtyard with its arcades, towards the south.
    for x in (-28, 28):
        p.box((x, -62, 2), (6, 56, 16), "Limestone")
    p.box((0, -87, 2), (62, 6, 16), "Limestone")
    p.box((0, -62, -1), (52, 52, 8), "Marble")
    for i in range(7):
        for x in (-28, 28):
            p.dome((x, -39 - i * 7.6, 10), 3, 2.6, sides=10)
        p.dome((-23 + i * 7.6, -87, 10), 3, 2.6, sides=10)
    p.minaret(-34, -90, 64)
    p.minaret(34, -90, 64)
    p.finish()


def suleymaniye():
    p = Part("Body")
    imperial_mosque(p, "Limestone", "Masonry", (58, 58, 74, 74))
    p.finish()


def small_mosque():
    p = Part("Body")
    p.box((0, 0, 3.5), (22, 22, 19), "Limestone")
    around(p, 11, 11, 6.5, 5, 4)
    p.box((0, 0, 13), (23, 23, 0.8), "Marble")
    p.cylinder((0, 0, 13), (0, 0, 15.5), 9, 8.8, "Limestone", 16)
    for i in range(10):
        a = 2 * math.pi * i / 10
        p.box((math.cos(a) * 8.7, math.sin(a) * 8.7, 14.4), (0.5, 1.4, 1.4), "Lamp", Matrix.Rotation(a, 3, "Z"))
    p.dome((0, 0, 15.5), 8.8, 7.4, sides=20)
    p.minaret(-13, -9, 38, r=1.1)
    p.minaret(13, -9, 38, r=1.1)
    p.finish()


def galata_tower():
    p = Part("Body")
    p.cylinder((0, 0, -6), (0, 0, 4), 9.6, 8.8, "Masonry", 20)
    p.cylinder((0, 0, 4), (0, 0, 38), 8.2, 7.9, "Masonry", 20)
    for z, h in ((13, 2.2), (21, 2.2), (29, 2.2), (35.5, 3)):
        for i in range(8):
            a = 2 * math.pi * (i + z) / 8
            p.box((math.cos(a) * 8, math.sin(a) * 8, z), (0.7, 1.3, h), "Glass", Matrix.Rotation(a, 3, "Z"))
    p.cylinder((0, 0, 38), (0, 0, 39.5), 8.6, 9.4, "Limestone", 20)
    p.cylinder((0, 0, 39.5), (0, 0, 45), 7.4, 7.4, "Masonry", 20)
    for i in range(14):
        a = 2 * math.pi * i / 14
        p.box((math.cos(a) * 7.3, math.sin(a) * 7.3, 42), (0.8, 1.7, 3.6), "Lamp", Matrix.Rotation(a, 3, "Z"))
    p.cylinder((0, 0, 45), (0, 0, 46.2), 8.6, 8.4, "Limestone", 20)
    p.cylinder((0, 0, 46.2), (0, 0, 60), 7.8, 0.4, "Lead", 20)
    p.cylinder((0, 0, 59.5), (0, 0, 64), 0.25, 0.05, "Livery", 6)
    p.finish()


def maidens_tower():
    p = Part("Body")
    p.cylinder((0, 0, -14), (0, 0, 1.6), 30, 21, "Rock", 13)
    p.box((0, 0, 2), (38, 30, 2.4), "Limestone")
    p.box((-8, 0, 6), (18, 18, 7), "Marble")
    windows(p, -8, -9, 6, 18, 3, 4, "-y", "Lamp")
    windows(p, -8, 9, 6, 18, 3, 4, "+y", "Lamp")
    p.box((-8, 0, 10.4), (20, 20, 2.4), "Tiles", taper=0.55)
    p.box((6, 0, 10.5), (9, 9, 16), "Marble")
    p.box((6, 0, 18.8), (11, 11, 0.8), "Limestone")
    p.cylinder((6, 0, 19), (6, 0, 23.4), 3.6, 3.6, "Lamp", 8)
    p.cylinder((6, 0, 23.4), (6, 0, 24.2), 4.4, 4.4, "Limestone", 12)
    p.dome((6, 0, 24.2), 3.8, 3.6, sides=12)
    p.cylinder((6, 0, 27), (6, 0, 34), 0.2, 0.1, "Dark", 5)
    p.finish()


def waterfront_palace():
    p = Part("Body")
    p.box((0, 0, 5), (220, 30, 22), "Marble")
    for z in (5, 11.8):
        windows(p, 0, -15, z, 214, 4.2, 38, "-y")
        windows(p, 0, 15, z, 214, 4.2, 38, "+y")
    p.box((0, 0, 16.4), (222, 32, 1), "Limestone")
    p.box((0, 0, 18), (214, 25, 2.4), "Lead", taper=0.9)
    p.box((0, 0, 10), (50, 44, 32), "Marble")
    windows(p, 0, -22, 8, 46, 6.5, 9, "-y", "Lamp")
    windows(p, 0, -22, 18.6, 46, 5, 9, "-y", "Lamp")
    windows(p, 0, 22, 8, 46, 6.5, 9, "+y")
    p.box((0, 0, 26.4), (52, 46, 0.9), "Limestone")
    p.box((0, 0, 28.6), (44, 38, 4), "Lead", taper=0.6)
    for x in (-72, 72, -104, 104):
        p.box((x, 0, 9), (13, 34, 18), "Marble")
        p.box((x, 0, 19.2), (12, 30, 3), "Lead", taper=0.6)
    # Clock tower next to the garden.
    p.box((128, 0, 9), (7, 7, 30), "Marble", taper=0.8)
    p.box((128, 0, 26), (4.6, 4.6, 5), "Lamp")
    p.cylinder((128, 0, 28), (128, 0, 33), 3, 0.1, "Lead", 8)
    p.finish()


def bosphorus_bridge():
    p = Part("Body")
    span, end, deck = 537, 780, 64
    p.box((0, 0, deck), (end * 2, 28, 3.4), "Steel")
    p.box((0, 0, deck + 1.8), (end * 2, 25, 0.5), "Asphalt")
    for x in (-span, span):
        for y in (-14, 14):
            p.box((x, y, 75), (7, 5.6, 180), "Steel", taper=0.72)
            p.box((x, y, -4), (18, 12, 14), "Concrete")
        for z in (54, 107, 159):
            p.box((x, 0, z), (5, 28, 6), "Steel")
    for x in (610, 690, 770):
        for s in (-1, 1):
            for y in (-8, 8):
                p.box((s * x, y, 26), (4, 4, 74), "Concrete")
    height = lambda x: 70 + 92 * (x / span) ** 2 if abs(x) <= span else 162 - (abs(x) - span) / (end - span) * 96
    points = [i * span / 14 for i in range(-14, 15)]
    points = [-end, *points, end]
    for y in (-14, 14):
        for a, b in zip(points, points[1:]):
            p.cylinder((a, y, height(a)), (b, y, height(b)), 0.75, 0.75, "Steel", 5)
        for i in range(-14, 15):
            x = i * span / 14
            if abs(i) < 14:
                p.cylinder((x, y, deck), (x, y, height(x)), 0.22, 0.22, "Steel", 4)
        for i in range(-28, 29):
            x = i * span / 28
            p.box((x, y * 1.02, height(x) + 0.9), (1.5, 1.2, 1.2), "Lamp")
        for i in range(-38, 39):
            p.box((i * 20, y * 0.98, deck + 3), (0.8, 0.8, 1.8), "Lamp")
    p.finish()


def girder_bridge():
    p = Part("Body")
    p.box((0, 0, 13), (600, 19, 2.6), "Concrete")
    p.box((0, 0, 14.5), (600, 16, 0.5), "Asphalt")
    for y in (-9.2, 9.2):
        p.box((0, y, 15.2), (600, 0.5, 1.6), "Steel")
        for i in range(-14, 15):
            p.cylinder((i * 21, y, 15), (i * 21, y, 20), 0.18, 0.14, "Metal", 4)
            p.box((i * 21, y * 0.95, 20.2), (1.1, 1.1, 0.7), "Lamp")
    for i in range(-3, 4):
        p.box((i * 80, 0, -1), (5, 16, 27), "Masonry", taper=0.8)
        for s in (-1, 1):
            p.cylinder((i * 80, 0, 5), (i * 80 + s * 26, 0, 12), 1.6, 1.2, "Steel", 6)
    p.finish()


def cable_bridge():
    p = Part("Body")
    p.box((0, 0, 13), (530, 25, 2.6), "Steel")
    p.box((0, 0, 14.5), (530, 22, 0.5), "Asphalt")
    top = Vector((-70, 0, 88))
    for y in (-1, 1):
        p.cylinder((-70, y * 15, -14), (-70, y * 14, 14), 3.4, 2.8, "Marble", 10)
        p.cylinder((-70, y * 14, 14), (-70, y * 3.2, 62), 2.8, 2.1, "Marble", 10)
        for i in range(1, 13):
            for s in (-1, 1):
                x = -70 + s * i * 14.5
                p.cylinder((x, y * 11.6, 14), (-70, y * 1.4, 56 + i * 2.4), 0.26, 0.26, "Steel", 4)
        for i in range(-12, 13):
            p.box((i * 21, y * 12, 16), (0.9, 0.9, 1.6), "Lamp")
    p.box((-70, 0, 74), (5, 6.5, 28), "Marble", taper=0.7)
    p.box(top, (2, 2, 2), "Lamp")
    for x in (-190, 60, 150, 220):
        p.box((x, 0, -1), (4.4, 17, 27), "Concrete", taper=0.85)
    p.finish()


def camlica_tower():
    p = Part("Body")
    p.revolve((0, 0, -6), ((16, 0), (11, 14), (8.2, 40), (7, 78), (7.2, 106), (9.5, 118)), "Marble", 24)
    p.revolve((0, 0, 112), ((9.5, 0), (13.2, 10), (13.6, 22), (12, 38), (8.5, 50), (5, 56)), "Curtain", 24)
    for z, r in ((118, 12.6), (126, 13.9), (134, 14.2), (142, 13.6), (150, 12.6), (157, 10.6)):
        p.cylinder((0, 0, z), (0, 0, z + 1.5), r, r, "Marble", 24)
        p.cylinder((0, 0, z + 1.5), (0, 0, z + 2.2), r * 0.99, r * 0.99, "Lamp", 24)
    p.cylinder((0, 0, 167), (0, 0, 190), 3.4, 2.2, "Marble", 10)
    p.cylinder((0, 0, 190), (0, 0, 218), 1.6, 0.4, "Scarlet", 8)
    p.box((0, 0, 218), (1.4, 1.4, 1.4), "Lamp")
    p.finish()


def palace_of_culture():
    p = Part("Body")
    stone, dark = "Sandstone", "SandstoneDark"

    def tier(half, low, high, columns, crown=True, colour="Glass"):
        p.box((0, 0, (low + high) / 2), (half * 2, half * 2, high - low), stone)
        around(p, half, half, (low + high) / 2, (high - low) * 0.86, columns, colour, 0.4)
        p.box((0, 0, high), (half * 2 + 1.4, half * 2 + 1.4, 1.6), dark)
        if crown:
            for x in (-1, 1):
                for y in (-1, 1):
                    p.box((x * half * 0.93, y * half * 0.93, high + 3), (3, 3, 7), stone, taper=0.4)

    # Four wings around the base, lower than the main block.
    p.box((0, 0, 7), (120, 74, 26), stone)
    p.box((0, 0, 7), (74, 120, 26), stone)
    for side, x, y in (("+x", 60, 0), ("-x", -60, 0), ("+y", 0, 60), ("-y", 0, -60)):
        windows(p, x, y, 10, 70, 15, 12, side, "Glass", 0.42)
    p.box((0, 0, 20.4), (121.4, 75, 1), dark)
    p.box((0, 0, 20.4), (75, 121.4, 1), dark)
    for x in (-1, 1):
        for y in (-1, 1):
            p.box((x * 48, y * 48, 6), (22, 22, 24), stone)
            p.dome((x * 48, y * 48, 18), 8, 6, "Lead", 14)
    tier(33, 20, 52, 9)
    tier(21, 52, 140, 9)
    for z in (74, 96, 118):
        p.box((0, 0, z), (42.8, 42.8, 0.9), dark)
    tier(14, 140, 160, 5)
    for side, x, y in (("x", 14.4, 0), ("x", -14.4, 0), ("y", 0, 14.4), ("y", 0, -14.4)):
        ends = ((x - 0.4, y, 166), (x + 0.4, y, 166)) if side == "x" else ((x, y - 0.4, 166), (x, y + 0.4, 166))
        p.cylinder(*ends, 5.4, 5.4, "Lamp", 20)
    p.box((0, 0, 166), (28, 28, 13), stone)
    p.box((0, 0, 172.8), (29.4, 29.4, 1.4), dark)
    p.box((0, 0, 178), (16, 16, 11), stone, taper=0.7)
    p.cylinder((0, 0, 183), (0, 0, 196), 4.6, 2.6, "Lead", 8)
    p.cylinder((0, 0, 196), (0, 0, 237), 1.6, 0.15, "Metal", 6)
    p.box((0, 0, 237), (1.2, 1.2, 1.2), "Lamp")
    p.finish()


def glass_block(p, centre, size, bands, colour="Curtain"):
    x, y, z = centre
    w, d, h = size
    p.box(centre, size, colour)
    for i in range(bands):
        level = z - h / 2 + (i + 0.5) * h / bands
        p.box((x, y, level), (w + 0.4, d + 0.4, h / bands * 0.22), "CurtainPale")
    for i in range(bands):
        level = z - h / 2 + (i + 0.5) * h / bands
        for k, (ox, oy, sx, sy) in enumerate(((0, d / 2, w, 0), (0, -d / 2, w, 0), (w / 2, 0, 0, d), (-w / 2, 0, 0, d))):
            # Offices with the light on, scattered over the facade.
            shift = ((i * 37 + k * 53) % 100) / 100 - 0.5
            if (i * 7 + k * 5) % 3 == 0:
                continue
            p.box(
                (x + ox + shift * sx * 0.6, y + oy + shift * sy * 0.6, level + h / bands * 0.3),
                (sx * 0.3 or 0.5, sy * 0.3 or 0.5, h / bands * 0.22),
                "Lamp",
            )


def varso_tower():
    p = Part("Body")
    glass_block(p, (0, 0, 72), (46, 40, 156), 26)
    glass_block(p, (5, 0, 182), (36, 34, 68), 11)
    p.box((5, 0, 217), (30, 28, 4), "Steel")
    p.cylinder((14, 0, 214), (14, 0, 310), 1.7, 0.4, "Steel", 8)
    p.box((14, 0, 310), (2, 2, 2), "Lamp")
    p.finish()


def warsaw_spire():
    p = Part("Body")
    glass_block(p, (0, 0, 87), (36, 34, 186), 30)
    for x in (-1, 1):
        p.panel(
            ((x * 20, 17, -4), (x * 20, -17, -4), 5, (1, 0, 0)),
            ((x * 20, 10, 218), (x * 20, -10, 212), 3, (1, 0, 0)),
            "CurtainPale",
        )
    p.box((0, 0, 181), (30, 28, 3), "Steel")
    p.finish()


def national_stadium():
    p = Part("Body")
    n = 40
    rx, ry = 123, 143
    ring = lambda k, z: [((math.cos(2 * math.pi * i / n)) * rx * k, (math.sin(2 * math.pi * i / n)) * ry * k, z) for i in range(n)]
    # Facade of red and white panels, seats inside, white roof.
    rows = [(ring(0.93, -6), None), (ring(0.95, 8), "Concrete"), (ring(1.0, 34), None), (ring(0.96, 38), "Marble"), (ring(0.52, 34), "Marble")]
    verts = [[p.bm.verts.new(v) for v in points] for points, _ in rows]
    for (a, b), colour in zip(zip(verts, verts[1:]), ("Concrete", None, "Marble", "Marble")):
        for i in range(n):
            j = (i + 1) % n
            c = colour or ("Marble" if i % 5 == 2 else "Scarlet")
            p._face((a[i], a[j], b[j], b[i]), c)
    p._face(verts[-1], "CurtainPale")
    p._face(list(reversed(verts[0])), "Concrete")
    for i in range(0, n, 2):
        a = 2 * math.pi * i / n
        x, y = math.cos(a), math.sin(a)
        p.cylinder((x * rx * 0.97, y * ry * 0.97, 30), (x * rx * 1.03, y * ry * 1.03, 52), 1.0, 0.7, "Marble", 6)
        p.cylinder((x * rx * 1.03, y * ry * 1.03, 52), (0, 0, 68), 0.22, 0.22, "Steel", 4)
        p.box((x * rx * 1.03, y * ry * 1.03, 52.6), (1.6, 1.6, 1.6), "Lamp")
    p.cylinder((0, 0, 34), (0, 0, 80), 0.9, 0.2, "Marble", 8)
    p.cylinder((0, 0, 40), (0, 0, 44), 0.8, 3.6, "Steel", 8)
    p.finish()


def royal_castle():
    p = Part("Body")
    for x, y, w, d in ((0, -33, 96, 14), (0, 33, 96, 14), (-41, 0, 14, 80), (41, 0, 14, 80)):
        p.box((x, y, 6), (w, d, 24), "Brick")
        long = (w > d)
        p.box((x, y, 21), (w + 2, d + 2, 7), "Tiles", taper=0.55 if not long else 0.6)
    p.box((0, 0, -1), (70, 54, 8), "Limestone")
    for z in (6, 13):
        windows(p, 0, -40, z, 92, 3.6, 15, "-y", "Lamp" if z > 6 else "Glass", 0.32)
        windows(p, 0, 40, z, 92, 3.6, 15, "+y", "Glass", 0.32)
        windows(p, 48, 0, z, 76, 3.6, 12, "+x", "Glass", 0.32)
        windows(p, -48, 0, z, 76, 3.6, 12, "-x", "Glass", 0.32)
    for x in (-44, 44):
        for y in (-36, 36):
            p.box((x, y, 11), (12, 12, 34), "Brick")
            p.box((x, y, 31), (13, 13, 6), "Lead", taper=0.3)
    # Clock tower above the gate.
    p.box((0, -36, 17), (11, 11, 46), "Brick")
    for y in (-41.7, -30.3):
        p.cylinder((0, y - 0.3, 34), (0, y + 0.3, 34), 3, 3, "Lamp", 16)
    p.box((0, -36, 40.6), (12.6, 12.6, 1.2), "Limestone")
    p.revolve((0, -36, 41), ((5.6, 0), (6, 3), (3, 6), (2.2, 9), (3, 11), (1.6, 14), (0.4, 21)), "Lead", 10)
    p.finish()


MODELS = {
    "swift": swift,
    "heron": heron,
    "kestrel": kestrel,
    "shrike": shrike,
    "pelican": pelican,
    "f16": f16,
    "bomb": bomb,
    "rocket": rocket,
    "hangar": hangar,
    "tower": tower,
    "fuelTank": fuel_tank,
    "radar": radar,
    "flakGun": flak_gun,
    "ship": ship,
    "pine": pine,
    "broadleaf": broadleaf,
    "hagiaSophia": hagia_sophia,
    "blueMosque": blue_mosque,
    "suleymaniye": suleymaniye,
    "smallMosque": small_mosque,
    "galataTower": galata_tower,
    "maidensTower": maidens_tower,
    "waterfrontPalace": waterfront_palace,
    "bosphorusBridge": bosphorus_bridge,
    "girderBridge": girder_bridge,
    "camlicaTower": camlica_tower,
    "palaceOfCulture": palace_of_culture,
    "varsoTower": varso_tower,
    "warsawSpire": warsaw_spire,
    "nationalStadium": national_stadium,
    "royalCastle": royal_castle,
    "cableBridge": cable_bridge,
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # Names on the command line build only those models.
    chosen = [name for name in sys.argv[1:] if name in MODELS] or list(MODELS)
    for name, build in ((name, MODELS[name]) for name in chosen):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        build()
        bpy.ops.export_scene.gltf(filepath=str(OUT / f"{name}.glb"), export_format="GLB", export_yup=True)
        print(f"{name}.glb  {(OUT / f'{name}.glb').stat().st_size / 1024:.0f} kB")


main()
