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
import random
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
UNDERSIDE = {"Drab": "SkyGrey", "Slate": "SkyGrey", "Maroon": "Soot", "Olive": "Belly", "Viper": "Belly"}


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
        # Single faces that must look in a given direction.
        self.facing = []
        # Faces that already have the right colour for their side.
        self.settled = set()

    def _slot(self, name):
        if name not in self.materials:
            self.materials.append(name)
        return self.materials.index(name)

    def _face(self, verts, colour):
        face = self.bm.faces.new(verts)
        face.material_index = self._slot(colour)
        return face

    def faces_to(self, verts, colour, direction):
        """A face without a back, for markings on a surface."""
        self.facing.append((self._face(verts, colour), Vector(direction)))

    def skin(self, hull, colour, sides=24, colours=None, back=None, belly=True):
        """Surface of a Hull, closed at both ends. `colours` has one entry for every stretch between two sections.

        `back` = (colour, stretches) paints a strip along the top. Without `belly` it has no pale underside.
        """
        rings = [[self.bm.verts.new(hull.around(row, 2 * math.pi * (i + 0.5) / sides)) for i in range(sides)] for _, row in hull.rows]
        for (stretch, _), a, b in zip(hull.rows, rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                top = back and stretch in back[1] and abs((i + 1) / sides - 0.25) < 0.1
                paint = back[0] if top else colours[stretch] if colours else colour
                # By place and not by slope, so that the edge of the pale belly is one clean line.
                if self.painted and belly and math.sin(2 * math.pi * (i + 1) / sides) < -0.4:
                    paint = UNDERSIDE.get(paint, paint)
                self.settled.add(self._face((a[i], a[j], b[j], b[i]), paint))
        self._face(list(reversed(rings[0])), colours[0] if colours else colour)
        self._face(rings[-1], colours[-1] if colours else colour)

    def wire(self, points, r, colour="Metal"):
        """Thin square bar along points."""
        rings = []
        for i, point in enumerate(points):
            along = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            side = along.cross(Vector((0.01, 1, 0.02) if abs(along.y) < 0.7 else (0.02, 0.01, 1))).normalized()
            up = side.cross(along)
            rings.append([self.bm.verts.new(point + (side * a + up * b) * r) for a, b in ((1, 1), (-1, 1), (-1, -1), (1, -1))])
        for a, b in zip(rings, rings[1:]):
            for i in range(4):
                j = (i + 1) % 4
                self._face((a[i], a[j], b[j], b[i]), colour)
        self._face(list(reversed(rings[0])), colour)
        self._face(rings[-1], colour)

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

    def cockpit(self, y, z, w, length, sink=0.0):
        """Dark tub with seat, instrument panel and pilot, who sits `sink` deeper. The canopy goes over it."""
        tub = ((0.5, z - 0.05, 0.4, 0.04), (0.3, z, 0.86, 0.06), (-0.3, z, 0.86, 0.06), (-0.5, z - 0.05, 0.4, 0.04))
        self._blob([(y + length * k, at, w * half, height) for k, at, half, height in tub], "Dark", 16)
        self.box((0, y + length * 0.3, z + 0.12), (w * 1.3, 0.12, 0.2), "Dark")
        z -= sink
        self.box((0, y - 0.24, z + 0.2), (w * 0.9, 0.09, 0.5), "Metal")
        self._blob([(y - 0.15, z + 0.04, w * 0.46, 0.13), (y - 0.02, z + 0.07, w * 0.52, 0.15), (y + 0.12, z + 0.03, w * 0.4, 0.1)], "Leather", 10)
        head = z + 0.33
        self._blob([(y - 0.15, head, 0.05, 0.05), (y - 0.1, head, 0.115, 0.125), (y, head, 0.13, 0.145), (y + 0.08, head - 0.01, 0.105, 0.12), (y + 0.13, head - 0.02, 0.05, 0.07)], "Leather", 12, ["Leather", "Leather", "Leather", "Skin"])
        self.box((0, y + 0.1, head + 0.035), (0.2, 0.07, 0.065), "Dark")

    def _blob(self, sections, colour, sides, colours=None):
        """Small body through sections (y, z, half width, half height)."""
        self.skin(Hull([(y, z - rz, z + rz, rx) for y, z, rx, rz in sections], steps=2), colour, sides, colours)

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
        for face, direction in self.facing:
            if face.normal.dot(direction) < 0:
                face.normal_flip()
        if self.name != "Canopy" and self.painted:
            for face in self.bm.faces:
                under = UNDERSIDE.get(self.materials[face.material_index])
                if under and face.normal.z < -0.3 and face not in self.settled:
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


def control_surface(name, root, tip, colour, hinge=HINGE):
    """The rear part of a wing or fin, as an object that turns around its hinge: a share of the chord, or one for each end."""
    ends = []
    hinges = hinge if isinstance(hinge, tuple) else (hinge, hinge)
    for (lead, trail, thick, normal), at in zip((root, tip), hinges):
        lead, trail, n = Vector(lead), Vector(trail), Vector(normal).normalized()
        thickness = HINGE_THICKNESS if at == HINGE else foil(at)
        ends.append((lead.lerp(trail, at), lead.lerp(trail, at + 0.004), trail, n * thick / 2 * thickness))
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
    a, b = ([p.bm.verts.new(v) for v in (front + rise, trail + rise * 0.08, trail - rise * 0.08, front - rise)] for _, front, trail, rise in ends)
    for i, paint in enumerate((colour, "Dark", colour, "Dark")):
        j = (i + 1) % 4
        p._face((a[i], a[j], b[j], b[i]), paint)
    p._face(list(reversed(a)), "Dark")
    p._face(b, "Dark")
    p.finish()


def propeller(name, y, x=0.0, z=0.0, radius=1.5, blades=3, spinner="Livery", hub=0.3, nose=0.65):
    """Twisted blades with painted tips around a rounded spinner that reaches `nose` ahead of y."""
    prop = Part(name, (x, y, z))
    prop.tube([(y - 0.16, hub), (y + 0.12, hub * 1.0), (y + nose * 0.52, hub * 0.84), (y + nose * 0.8, hub * 0.55), (y + nose * 0.95, hub * 0.24), (y + nose, 0.01)], spinner, x, z, 20)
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


def ease(rows, steps=4):
    """Smooth curve through rows of numbers that never swings beyond them. Returns (number of the stretch, row)."""
    far = [0.0]
    for a, b in zip(rows, rows[1:]):
        far.append(far[-1] + max(1e-4, abs(b[0] - a[0]) + 0.3 * max(abs(q - p) for p, q in zip(a[1:4], b[1:4]))))
    gaps = [b - a for a, b in zip(far, far[1:])]
    columns = []
    for k in range(len(rows[0])):
        rise = [(rows[i + 1][k] - rows[i][k]) / gaps[i] for i in range(len(gaps))]
        slope = [rise[0], *(0 if a * b <= 0 else 2 * a * b / (a + b) for a, b in zip(rise, rise[1:])), rise[-1]]
        column = []
        for i, gap in enumerate(gaps):
            a, b = rows[i][k], rows[i + 1][k]
            for n in range(steps):
                t = n / steps
                column.append(a * (1 + 2 * t) * (1 - t) ** 2 + slope[i] * gap * t * (1 - t) ** 2 + b * t * t * (3 - 2 * t) + slope[i + 1] * gap * t * t * (t - 1))
        columns.append([*column, rows[-1][k]])
    return [(min(n // steps, len(gaps) - 1), row) for n, row in enumerate(zip(*columns))]


class Hull:
    """Long rounded body, described the way a three-view drawing shows it.

    Sections are (y, bottom, top, half width, height of the widest point from 0 to 1, squareness), the last two
    may be left out. Squareness 2 is an ellipse, more is boxier. They may run back into an opening.
    """

    def __init__(self, sections, x=0.0, steps=4):
        self.x = x
        self.rows = ease([(*s, *(0.5, 2.0)[len(s) - 4 :]) for s in sections], steps)

    def around(self, row, angle, lift=0.0):
        y, bottom, top, width, middle, square = row
        c, s = math.cos(angle), math.sin(angle)
        z = bottom + (top - bottom) * middle
        height = (top - z if s > 0 else z - bottom) + lift
        power = 2 / square
        return Vector((self.x + math.copysign(abs(c) ** power, c) * (width + lift), y, z + math.copysign(abs(s) ** power, s) * height))

    def at(self, y):
        for (_, a), (_, b) in zip(self.rows, self.rows[1:]):
            if min(a[0], b[0]) <= y <= max(a[0], b[0]) and a[0] != b[0]:
                t = (y - a[0]) / (b[0] - a[0])
                return tuple(p + (q - p) * t for p, q in zip(a, b))
        return self.rows[0][1] if abs(y - self.rows[0][1][0]) < abs(y - self.rows[-1][1][0]) else self.rows[-1][1]

    def point(self, y, degrees, lift=0.0):
        """On the skin. 0 degrees is the right side, 90 the top."""
        return self.around(self.at(y), math.radians(degrees), lift)

    def side(self, y, z, lift=0.0):
        """On the skin at the right side, at a given height."""
        _, bottom, top, width, middle, square = self.at(y)
        widest = bottom + (top - bottom) * middle
        k = min(1.0, abs(z - widest) / max(0.01, top - widest if z > widest else widest - bottom))
        return Vector((self.x + width * (1 - k**square) ** (1 / square) + lift, y, z))


# Half thickness of a wing along its chord: rounded in front, sharp at the back.
FOIL = ((0.0, 0.0), (0.012, 0.3), (0.045, 0.55), (0.12, 0.83), (0.24, 0.98), (0.38, 1.0), (0.54, 0.84), (0.68, 0.6), (0.84, 0.3), (1.0, 0.02))


def foil(t):
    for (t0, k0), (t1, k1) in zip(FOIL, FOIL[1:]):
        if t <= t1:
            return k0 + (k1 - k0) * max(0, t - t0) / (t1 - t0)
    return FOIL[-1][1]


class Wing:
    """Both wings, a tailplane or a fin, from stations (distance from the root, leading edge, trailing edge, height, thickness).

    A fin (`fin` is its x) stands upright, so there the distance is z and the height goes sideways.
    `tip` and `foot` round off the ends that far beyond the last and first station, and `square` says how boxy.
    """

    def __init__(self, stations, tip=0.0, square=2.5, foot=0.0, fin=None):
        self.fin = fin
        self.stations = [*stations]
        if foot:
            self.stations = self._rounded(stations[1], stations[0], foot, square)[::-1] + self.stations
        if tip:
            self.stations += self._rounded(stations[-2], stations[-1], tip, square)

    @staticmethod
    def _rounded(inner, last, reach, square, steps=5):
        out = []
        for i in range(1, steps + 1):
            a = math.pi / 2 * min(0.985, i / steps)
            s, k = math.sin(a) ** (2 / square), max(0.05, math.cos(a) ** (2 / square))
            # Goes on with the taper of the wing and closes in on a point a little before the middle.
            t = reach * s / abs(last[0] - inner[0])
            far, lead, trail, height, thick = (b + (b - a) * t for a, b in zip(inner, last))
            centre = lead + (trail - lead) * 0.45
            out.append((far, centre + (lead - centre) * k, centre + (trail - centre) * k, height, max(0.02, thick * max(k, 0.25))))
        return out

    def at(self, far):
        for a, b in zip(self.stations, self.stations[1:]):
            if far <= b[0]:
                break
        t = (far - a[0]) / (b[0] - a[0])
        return tuple(p + (q - p) * t for p, q in zip(a, b))

    def place(self, side, far, y, height):
        return Vector((self.fin + height, y, far)) if self.fin is not None else Vector((side * far, y, height))

    def skin(self, side, far, y, up, lift=0.0):
        """Point on the upper (up = 1) or lower (up = -1) surface."""
        _, lead, trail, height, thick = self.at(far)
        return self.place(side, far, y, height + up * (thick / 2 * foil((lead - y) / (lead - trail)) + lift))

    def under(self, far, y):
        return self.skin(1, far, y, -1).z

    def build(self, p, paint, surfaces=()):
        """`paint` is a colour or a list of (from this distance, colour). `surfaces` are (name, from, to, hinge, colour).

        The hinge is a share of the chord, or a pair of them for both ends.
        """
        paint = [(-99, paint)] if isinstance(paint, str) else paint
        edges = sorted({self.stations[0][0], self.stations[-1][0], *(s[1] for s in surfaces), *(s[2] for s in surfaces)})
        for side in (1, -1) if self.fin is None else (1,):
            for a, b in zip(edges, edges[1:]):
                surface = next((s for s in surfaces if s[1] <= a and b <= s[2]), None)
                stops = sorted({a, b, *(s[0] for s in self.stations if a < s[0] < b), *(f for f, _ in paint if a < f < b)})
                colours = [[c for f, c in paint if f <= stop + 1e-6][-1] for stop in stops[:-1]]
                self._strip(p, side, stops, colours, surface and surface[3])
                if surface:
                    name, start, end, hinge, colour = surface
                    suffix = "" if self.fin is not None else "Right" if side > 0 else "Left"
                    control_surface(name + suffix, *(self._profile(side, self.at(f)) for f in (start + 0.012, end - 0.012)), colour, hinge)

    def _profile(self, side, station):
        far, lead, trail, height, thick = station
        return self.place(side, far, lead, height), self.place(side, far, trail, height), thick, UP if self.fin is None else (1, 0, 0)

    def _strip(self, p, side, stops, colours, hinge):
        hinges = hinge if isinstance(hinge, tuple) else (hinge, hinge)
        front = [t for t, _ in FOIL[1:-1] if not hinge or t < min(hinges) - 0.04]
        rings = []
        for stop in stops:
            if hinge:
                hinge = hinges[0] + (hinges[1] - hinges[0]) * (stop - stops[0]) / (stops[-1] - stops[0])
            chord = [*front, hinge] if hinge else front
            far, lead, trail, height, thick = self.at(stop)
            at = lambda t, up: self.place(side, far, lead + (trail - lead) * t, height + up * thick / 2 * foil(t))
            points = [at(0, 0), *(at(t, 1) for t in chord), at(hinge or 1, 0), *(at(t, -1) for t in reversed(chord))]
            rings.append([p.bm.verts.new(v) for v in points])
        for a, b, colour in zip(rings, rings[1:], colours):
            for i in range(len(a)):
                j = (i + 1) % len(a)
                slot = hinge and i in (len(chord), len(chord) + 1)
                p._face((a[i], a[j], b[j], b[i]), "Dark" if slot else colour)
        p._face(list(reversed(rings[0])), colours[0])
        p._face(rings[-1], colours[-1])

    def fillet(self, p, colour, start, reach, thicker=0.8, back=0.5, front=0.15, steps=4):
        """Smooth corner between the wing and the fuselage, thicker and longer towards the root."""
        stations = []
        for i in range(steps + 1):
            q = (1 - i / steps) ** 2
            far, lead, trail, height, thick = self.at(start + reach * i / steps)
            stations.append((far, lead + front * q, trail - back * q, height + thick * thicker * q * 0.42, thick * (1 + thicker * q)))
        # Goes on inside, because the fuselage gets narrower towards the tail.
        inside = (stations[0][0] - 0.28, *stations[0][1:])
        Wing([inside, *stations], fin=self.fin).build(p, colour)

    def roundel(self, p, far, y, r):
        """Our own marking: a ring in the pilot's colour with a bright dot, on both sides of both wings."""
        n = 20
        for side in (1, -1):
            for up in (1, -1):
                rings = [[p.bm.verts.new(self.skin(side, far + math.cos(2 * math.pi * i / n) * r * k, y + math.sin(2 * math.pi * i / n) * r * k, up, 0.016)) for i in range(n)] for k in (1, 0.78, 0.36)]
                for a, b, colour in ((rings[0], rings[1], "Navy"), (rings[1], rings[2], "Livery")):
                    for i in range(n):
                        j = (i + 1) % n
                        p.faces_to((a[i], a[j], b[j], b[i]), colour, (0, 0, up))
                p.faces_to(rings[2], "Ivory", (0, 0, up))

    def outline(self, p, corners, width=0.03, colour="Dark"):
        """Thin dark line on the lower surface through (distance, y), for the doors of the landing gear."""
        for side in (1, -1):
            for (xa, ya), (xb, yb) in zip(corners, corners[1:]):
                along = Vector((xb - xa, yb - ya))
                across = Vector((-along.y, along.x)).normalized() * width / 2
                cuts = max(1, round(abs(along.y) / 0.3))
                pairs = [[p.bm.verts.new(self.skin(side, xa + along.x * i / cuts + s * across.x, ya + along.y * i / cuts + s * across.y, -1, 0.01)) for s in (1, -1)] for i in range(cuts + 1)]
                for (a, b), (c, d) in zip(pairs, pairs[1:]):
                    p.faces_to((a, b, d, c), colour, (0, 0, -1))


def wing_rockets_under(wing, rows, y, layers=1):
    """Rockets right below the wing, one part for every distance in `rows`."""
    drop = 0.2
    wing_rockets([[(far, y, min(wing.under(far, y + 0.25), wing.under(far, y - 0.25)) - drop - 0.25 * k) for k in range(layers)] for far in rows])


def canopy_over(p, hull, hoops=(), rails=(), sills=(), radius=0.022):
    """Perspex in the shape of `hull`. Frames go around it at `hoops`, along it at `rails` (degrees, from, to) and `sills` (height, from, to)."""
    glass = Part("Canopy")
    glass.skin(hull, "Glass", 20)
    glass.finish()
    for y in hoops:
        p.wire([hull.point(y, -10 + 200 * i / 10, 0.004) for i in range(11)], radius)
    for degrees, start, end in rails:
        for angle in {degrees, 180 - degrees}:
            p.wire([hull.point(start + (end - start) * i / 6, angle, 0.004) for i in range(7)], radius)
    for z, start, end in sills:
        points = [hull.side(start + (end - start) * i / 6, z, 0.004) for i in range(7)]
        for side in (1, -1):
            p.wire([Vector((v.x * side, v.y, v.z)) for v in points], radius)


def exhausts(p, hull, y, z, count=6, gap=0.24):
    """Row of short pipes on both sides of an engine."""
    for k in range(count):
        at = y - k * gap
        reach = hull.side(at, z).x - hull.x
        for side in (-1, 1):
            x = hull.x + side * reach
            p.cylinder((x - side * 0.05, at, z), (x + side * 0.07, at - 0.17, z - 0.02), 0.05, 0.045, "Burnt", 7)


def swift():
    """Light interceptor in bare metal, measured from the three-view drawing of the P-51D in the manual AN 01-60-3 (1945).

    The drawing is public domain. Everything is 0.942 times as large as there, and the propeller turns around z = 0.
    """
    p = Part("Body")
    p.painted = True
    body = Hull(
        [
            (4.09, -0.35, 0.34, 0.335),
            (3.95, -0.47, 0.365, 0.355, 0.5, 2.1),
            (3.64, -0.61, 0.404, 0.395, 0.5, 2.3),
            (3.08, -0.7, 0.46, 0.43, 0.5, 2.5),
            (2.36, -0.738, 0.507, 0.445, 0.5, 2.6),
            (1.6, -0.735, 0.535, 0.45, 0.5, 2.6),
            (1.25, -0.725, 0.47, 0.447, 0.5, 2.6),  # Lower below the glass, for the cockpit
            (1.0, -0.715, 0.4, 0.445, 0.5, 2.8),
            (0.1, -0.655, 0.4, 0.42, 0.5, 2.7),
            (-0.3, -0.62, 0.5, 0.395, 0.5, 2.4),
            (-0.62, -0.59, 0.56, 0.365, 0.5, 2.3),
            (-1.53, -0.51, 0.512, 0.305, 0.5, 2.2),
            (-2.17, -0.453, 0.5, 0.262, 0.5, 2.1),
            (-2.75, -0.38, 0.49, 0.217),
            (-3.55, -0.24, 0.46, 0.13),
            (-3.94, -0.148, 0.4, 0.075),
            (-4.1, -0.07, 0.34, 0.02),
        ],
        steps=3,
    )
    metal = ["Silver"] * 16
    metal[0] = metal[1] = metal[12] = "Livery"
    p.skin(body, "Silver", 28, metal, back=("Navy", (0, 1, 2, 3, 4)))  # Dull paint against glare
    # Air for the carburettor, right below the spinner
    p.skin(Hull([(3.1, -0.68, -0.3, 0.16, 0.5, 2.4), (3.6, -0.625, -0.3, 0.22, 0.5, 2.6), (3.98, -0.525, -0.33, 0.2, 0.5, 2.8), (4.04, -0.49, -0.35, 0.18, 0.5, 2.8), (4.02, -0.475, -0.365, 0.155, 0.5, 2.8), (3.85, -0.47, -0.37, 0.14, 0.5, 2.8)], steps=2), "Livery", 16, ["Silver", "Livery", "Livery", "Livery", "Dark"])
    # Bubble canopy behind a flat windscreen
    glass = Hull(
        [
            (1.58, 0.36, 0.53, 0.2, 0.35, 2.4),
            (1.4, 0.3, 0.65, 0.285, 0.3, 2.4),
            (1.17, 0.27, 0.795, 0.34, 0.3, 2.2),
            (0.92, 0.29, 0.86, 0.358, 0.3, 2.1),
            (0.6, 0.32, 0.86, 0.35, 0.3),
            (0.2, 0.36, 0.806, 0.31, 0.3),
            (-0.22, 0.42, 0.706, 0.235, 0.35),
            (-0.52, 0.48, 0.61, 0.14, 0.4),
            (-0.7, 0.53, 0.56, 0.04),
        ],
        steps=3,
    )
    canopy_over(p, glass, (1.17,), sills=((0.45, 1.5, 1.2),), radius=0.02)
    for degrees in (62, 118):
        p.wire([glass.point(1.55 - 0.38 * i / 5, degrees, 0.004) for i in range(6)], 0.015)
    # The hood stands on a metal rail that rises towards the back
    for side in (1, -1):
        rail = [glass.side(1.15 - 1.72 * i / 10, 0.415 + 0.15 * (i / 10) ** 1.3, 0.004) for i in range(11)]
        p.wire([Vector((v.x * side, v.y, v.z)) for v in rail], 0.022)
    p.cockpit(0.45, 0.4, 0.3, 1.2, sink=0.08)
    # Shelf behind the seat, below the rear of the glass
    p.skin(Hull([(0.05, 0.3, 0.5, 0.2), (-0.1, 0.3, 0.535, 0.21), (-0.5, 0.3, 0.57, 0.1)], steps=2), "Dark", 14)
    # Radiator: its mouth hangs free below the wing, the tunnel narrows towards the tail
    scoop = [
        (-1.78, -0.48, -0.2, 0.12, 0.5, 2.3),
        (-1.53, -0.55, -0.2, 0.19, 0.5, 2.3),
        (-1.17, -0.715, -0.25, 0.25, 0.55, 2.4),
        (-0.76, -0.86, -0.3, 0.3, 0.6, 2.4),
        (-0.2, -0.99, -0.4, 0.34, 0.65, 2.4),
        (0.3, -1.05, -0.5, 0.36, 0.65, 2.4),
        (0.62, -1.055, -0.68, 0.36, 0.65, 2.5),
        (0.72, -1.045, -0.775, 0.355, 0.62, 2.6),
        (0.95, -0.99, -0.79, 0.325, 0.6, 2.8),
        (1.03, -0.94, -0.805, 0.3, 0.55, 2.8),
        (1.01, -0.925, -0.82, 0.28, 0.55, 2.8),
        (0.75, -0.92, -0.825, 0.26, 0.55, 2.8),
    ]
    radiator = Hull(scoop, steps=3)
    p.skin(radiator, "Silver", 24, [*["Silver"] * 10, "Dark"])
    p.wire([radiator.point(-1.1, -160 + 14 * i, 0.0) for i in range(11)], 0.014, "Dark")
    # The tips are cut off at a slant: long in front, a corner at the back
    wing = Wing(
        [
            (0.3, 2.17, -0.335, -0.495, 0.37),
            (1.2, 2.062, -0.175, -0.41, 0.33),
            (4.6, 1.806, 0.45, -0.085, 0.17),
            (5.1, 1.765, 0.54, -0.038, 0.14),
            (5.18, 1.74, 0.72, -0.031, 0.12),
            (5.25, 1.69, 0.98, -0.025, 0.09),
            (5.295, 1.62, 1.24, -0.021, 0.055),
            (5.315, 1.52, 1.42, -0.02, 0.02),
        ]
    )
    wing.build(p, [(0, "Silver"), (4.6, "Livery")], [("Flap", 0.62, 3.12, (0.765, 0.8), "Silver"), ("Aileron", 3.17, 5.08, (0.81, 0.855), "Silver")])
    wing.fillet(p, "Silver", 0.38, 0.5, thicker=0.5, back=0.32, front=0.2)
    wing.roundel(p, 3.75, 1.14, 0.43)
    wing.outline(p, [(0.92, 1.05), (0.92, 1.72), (1.14, 1.68), (1.3, 1.54), (2.15, 1.48), (2.15, 1.26), (1.3, 1.2), (1.14, 1.05), (0.92, 1.05)])
    tail = Wing([(0.05, -2.78, -4.0, 0.3, 0.14), (1.72, -3.1, -3.852, 0.3, 0.075), (1.8, -3.13, -3.68, 0.3, 0.06), (1.86, -3.18, -3.5, 0.3, 0.045), (1.896, -3.27, -3.36, 0.3, 0.02)])
    tail.build(p, "Silver", [("Elevator", 0.2, 1.7, (0.645, 0.622), "Silver")])
    tail.fillet(p, "Silver", 0.1, 0.24, thicker=0.3, back=0.0, front=0.14)
    # The rudder reaches down to the lower edge of the body
    fin = Wing(
        [
            (-0.155, -3.2, -3.99, 0, 0.1),
            (-0.085, -3.1, -4.29, 0, 0.11),
            (0.02, -2.95, -4.455, 0, 0.12),
            (0.13, -2.94, -4.505, 0, 0.125),
            (0.25, -2.99, -4.525, 0, 0.13),
            (1.48, -3.465, -4.245, 0, 0.075),
            (1.56, -3.53, -4.225, 0, 0.055),
            (1.602, -3.68, -4.16, 0, 0.02),
        ],
        fin=0,
    )
    fin.build(p, [(-9, "Navy"), (0.25, "Livery")], [("Rudder", 0.25, 1.46, (0.62, 0.61), "Navy")])
    Wing([(0.44, -2.1, -3.6, 0, 0.12), (0.53, -2.5, -3.6, 0, 0.1), (0.615, -3.02, -3.7, 0, 0.085), (0.72, -3.15, -3.7, 0, 0.05)], fin=0).build(p, "Silver")
    exhausts(p, body, 3.63, 0.085, gap=0.158)
    for side in (-1, 1):
        for far in (1.94, 2.11, 2.28):
            at = wing.skin(side, far, 1.95, 1)
            z = wing.at(far)[3]
            p.cylinder((at.x, 1.8, z), (at.x, 2.1, z), 0.032, 0.026, "Dark", 7)
    p.fittings((0, -1.55, 0.5, 0.46), (-3.9, 1.45, -0.3), (5.3, 1.45, -0.02))
    p.finish()
    propeller("Prop", 4.13, radius=1.603, blades=4, hub=0.335, nose=0.6)
    wing_rockets_under(wing, (2.75, 3.2), 0.85)


def heron():
    """Heavy attack aircraft, built like a Bf 110: slim body, long glasshouse, long engine nacelles and two fins."""
    p = Part("Body")
    p.painted = True
    body = Hull(
        [
            (5.4, -0.26, 0.06, 0.13),
            (5.15, -0.42, 0.24, 0.3),
            (4.5, -0.6, 0.45, 0.43, 0.5, 2.2),
            (3.2, -0.72, 0.62, 0.52, 0.5, 2.4),
            (1.8, -0.74, 0.7, 0.54, 0.5, 2.4),
            (0.0, -0.68, 0.7, 0.52, 0.5, 2.3),
            (-1.7, -0.46, 0.64, 0.4, 0.5, 2.1),
            (-2.9, -0.2, 0.56, 0.29),
            (-3.6, -0.04, 0.52, 0.23),
            (-5.1, 0.24, 0.44, 0.1),
            (-5.6, 0.32, 0.4, 0.03),
        ],
        steps=3,
    )
    p.skin(body, "Slate", colours=[*["Slate"] * 7, "Livery", "Slate", "Slate"])
    glass = Hull([(3.35, 0.5, 0.63, 0.2), (3.05, 0.5, 0.88, 0.32), (2.65, 0.5, 1.13, 0.37), (1.9, 0.5, 1.25, 0.4), (0.6, 0.5, 1.22, 0.38), (-0.5, 0.5, 1.08, 0.32), (-1.25, 0.5, 0.7, 0.1)], steps=3)
    canopy_over(p, glass, (2.7, 2.0, 1.3, 0.6, -0.1), ((62, 2.7, -0.4),), ((0.72, 3.1, -0.9),))
    p.cockpit(1.95, 0.72, 0.38, 1.6)
    p.cockpit(0.1, 0.72, 0.36, 1.4)
    p.cylinder((0, -0.75, 0.98), (0, -1.55, 1.12), 0.03, 0.025, "Dark", 6)
    wing = Wing([(0.4, 2.45, -0.8, -0.32, 0.5), (2.45, 2.1, -0.58, -0.16, 0.42), (7.1, 1.3, 0.12, 0.24, 0.17)], tip=0.72, square=2.4)
    wing.build(
        p,
        [(0, "Slate"), (6.9, "Livery")],
        [("FlapInner", 0.95, 1.95, 0.8, "Slate"), ("FlapOuter", 2.95, 4.4, 0.8, "Slate"), ("Aileron", 4.45, 6.9, 0.76, "Slate")],
    )
    wing.fillet(p, "Slate", 0.42, 0.55, thicker=0.5)
    wing.roundel(p, 5.9, 0.78, 0.46)
    for x in (-2.45, 2.45):
        nacelle = Hull(
            [
                (3.75, -0.38, 0.34, 0.34),
                (3.2, -0.55, 0.42, 0.42, 0.5, 2.3),
                (2.2, -0.63, 0.44, 0.45, 0.5, 2.5),
                (0.9, -0.63, 0.38, 0.44, 0.5, 2.5),
                (-0.5, -0.5, 0.14, 0.34, 0.5, 2.2),
                (-1.15, -0.32, -0.02, 0.18),
                (-1.5, -0.19, -0.11, 0.05),
            ],
            x,
            3,
        )
        p.skin(nacelle, "Slate", 22, ["Livery", *["Slate"] * 5])
        exhausts(p, nacelle, 3.1, 0.18, gap=0.25)
        # Oil cooler below the engine, a radiator under the wing next to it, doors of the wheels
        p.skin(Hull([(1.9, -0.7, -0.5, 0.1), (2.6, -0.8, -0.4, 0.2, 0.5, 3), (3.0, -0.76, -0.5, 0.2, 0.5, 3), (2.96, -0.73, -0.53, 0.17, 0.5, 3), (2.8, -0.72, -0.54, 0.16, 0.5, 3)], x, 2), "Slate", 14, ["Slate", "Slate", "Slate", "Dark"])
        side = math.copysign(1, x)
        p.skin(Hull([(-0.35, -0.3, -0.2, 0.3, 0.5, 5), (0.3, -0.48, -0.1, 0.38, 0.5, 5), (0.95, -0.46, -0.1, 0.38, 0.5, 5), (0.92, -0.43, -0.22, 0.34, 0.5, 5), (0.8, -0.42, -0.23, 0.33, 0.5, 5)], x + side * 1.05, 2), "Slate", 16, ["Slate", "Slate", "Slate", "Dark"])
        p.wire([nacelle.point(1.6 - k * 0.45, -90, 0.0) for k in range(6)], 0.014, "Dark")
        for angle in (-52, -128):
            p.wire([nacelle.point(1.6 - k * 0.45, angle, 0.0) for k in range(6)], 0.014, "Dark")
    fins = 2.32
    tail = Wing([(0.05, -4.45, -5.6, 0.44, 0.16), (fins, -4.68, -5.55, 0.44, 0.1)])
    tail.build(p, "Slate", [("Elevator", 0.2, 2.2, 0.6, "Slate")])
    for side, which in ((-1, "RudderLeft"), (1, "RudderRight")):
        fin = Wing([(0.0, -4.58, -5.84, 0, 0.11), (1.12, -4.74, -5.8, 0, 0.09)], tip=0.42, foot=0.38, square=2.2, fin=side * fins)
        fin.build(p, "Livery", [(which, 0.02, 1.1, 0.56, "Navy")])
    for x, z in ((-0.26, 0.0), (0.26, 0.0), (-0.13, 0.14), (0.13, 0.14)):
        p.cylinder((x, 4.7, z), (x, 5.62, z), 0.045, 0.035, "Dark", 8)
    for x in (-0.2, 0.2):
        p.cylinder((x, 4.6, -0.4), (x, 5.5, -0.4), 0.06, 0.045, "Dark", 8)
    # The twin guns of the back seat, above the end of the glasshouse
    p.cylinder((0, -0.72, 0.95), (0, -0.98, 1.1), 0.1, 0.07, "Dark", 8)
    for x in (-0.07, 0.07):
        p.cylinder((x, -0.75, 1.1), (x, -1.35, 1.17), 0.05, 0.045, "Dark", 8)
        p.cylinder((x, -1.35, 1.17), (x, -2.4, 1.3), 0.026, 0.02, "Dark", 6)
    p.fittings((0, -1.5, 0.62, 0.5), (-6.4, 1.2, 0.08), (7.74, 0.6, 0.29))
    p.finish()
    propeller("PropLeft", 3.88, x=-2.45, z=-0.02, radius=1.62, hub=0.33, nose=0.62)
    propeller("PropRight", 3.88, x=2.45, z=-0.02, radius=1.62, hub=0.33, nose=0.62)
    wing_rockets_under(wing, (4.75, 5.1, 5.45, 5.8), 0.6, layers=2)


def kestrel():
    """All-rounder, built like an F6F: big round cowling, deep body, high cockpit and a wide wing with blunt tips."""
    p = Part("Body")
    p.painted = True
    body = Hull(
        [
            (3.05, -0.74, 0.7, 0.7),
            (2.6, -0.78, 0.72, 0.72),
            (2.05, -0.78, 0.72, 0.7),
            (2.03, -0.73, 0.68, 0.64),
            (1.2, -0.8, 0.84, 0.63, 0.47, 2.2),
            (0.3, -0.85, 0.92, 0.62, 0.45, 2.2),
            (-0.9, -0.76, 0.88, 0.53, 0.47, 2.1),
            (-2.2, -0.46, 0.74, 0.37, 0.5, 2),
            (-2.85, -0.26, 0.67, 0.28, 0.5, 2),
            (-3.8, 0.02, 0.56, 0.14),
            (-4.5, 0.24, 0.44, 0.03),
        ]
    )
    p.skin(body, "Drab", colours=["Livery", *["Drab"] * 6, "Livery", "Drab", "Drab"])
    p.radial_engine(3.42, 0.68)
    # Intake below the engine
    p.skin(Hull([(0.6, -0.86, -0.4, 0.2), (1.6, -0.9, -0.4, 0.3, 0.5, 2.4), (2.8, -0.92, -0.4, 0.33, 0.5, 2.6), (3.22, -0.88, -0.6, 0.3, 0.5, 2.6), (3.18, -0.85, -0.66, 0.27, 0.5, 2.6), (3.0, -0.84, -0.66, 0.25, 0.5, 2.6)], steps=3), "Drab", 18, ["Drab", "Drab", "Drab", "Drab", "Dark"])
    # Cooling flaps behind the engine
    for i in range(14):
        a = 2 * math.pi * (i + 0.5) / 14
        if math.sin(a) < -0.6:
            continue
        turn = Matrix.Rotation(-a, 3, "Y")
        p.box(turn @ Vector((0.71, 1.96, 0)) + Vector((0, 0, -0.02)), (0.035, 0.3, 0.27), "Drab", turn @ Matrix.Rotation(0.1, 3, "Z"))
    # High cockpit, and the spine that slopes down from it to the tail
    p.skin(Hull([(-0.36, 0.5, 1.24, 0.27, 0.1), (-0.5, 0.5, 1.28, 0.31, 0.1), (-1.0, 0.45, 1.2, 0.34, 0.1), (-2.0, 0.4, 0.95, 0.28, 0.1), (-3.3, 0.3, 0.66, 0.12, 0.1)]), "Drab", 18)
    glass = Hull([(1.12, 0.78, 0.9, 0.18), (0.9, 0.76, 1.07, 0.27), (0.62, 0.74, 1.27, 0.31), (0.2, 0.72, 1.37, 0.33), (-0.25, 0.72, 1.33, 0.31), (-0.56, 0.72, 1.25, 0.27)])
    canopy_over(p, glass, (0.62, 0.05, -0.5), ((90, 1.05, 0.62),), ((0.96, 0.95, -0.5),))
    p.cockpit(0.1, 0.9, 0.34, 1.35, sink=0.1)
    # Flat middle, then outer panels that rise
    wing = Wing([(0.4, 1.8, -0.72, -0.42, 0.4), (1.75, 1.72, -0.68, -0.42, 0.36), (4.95, 1.28, 0.0, -0.04, 0.16)], tip=0.55, square=3.2)
    wing.build(p, [(0, "Drab"), (4.9, "Livery")], [("FlapInner", 0.95, 1.73, 0.79, "Drab"), ("FlapOuter", 1.77, 3.1, 0.79, "Drab"), ("Aileron", 3.14, 4.85, 0.76, "Drab")])
    wing.fillet(p, "Drab", 0.5, 0.55, back=0.55)
    wing.roundel(p, 3.95, 0.66, 0.47)
    wing.outline(p, [(1.3, 0.05), (1.3, 1.1), (1.95, 1.1), (1.95, 0.05), (1.6, -0.18), (1.3, 0.05)])
    tail = Wing([(0.05, -3.0, -4.3, 0.44, 0.15), (1.85, -3.4, -4.22, 0.44, 0.07)], tip=0.28, square=3)
    tail.build(p, "Drab", [("Elevator", 0.2, 1.85, 0.62, "Drab")])
    fin = Wing([(0.5, -2.9, -4.66, 0, 0.15), (1.62, -3.42, -4.62, 0, 0.08)], tip=0.32, square=2.8, fin=0)
    fin.build(p, [(0, "Drab"), (1.6, "Livery")], [("Rudder", 0.52, 1.6, 0.6, "Livery")])
    fin.fillet(p, "Drab", 0.56, 0.3, thicker=1, back=0, front=0.4)
    # Guns and exhausts
    for side in (-1, 1):
        for far, reach in ((2.1, 2.2), (2.34, 2.12), (2.58, 2.04)):
            at = wing.at(far)
            p.cylinder((side * far, 1.4, at[3]), (side * far, reach, at[3]), 0.05, 0.035, "Dark", 8)
        for k in range(3):
            at = body.point(1.9, -28 - 13 * k)
            p.cylinder((side * (at.x - 0.02), 2.0, at.z), (side * (at.x + 0.05), 1.7, at.z - 0.02), 0.06, 0.055, "Burnt", 8)
    p.fittings((0, -1.3, 1.05, 0.5), (-4.3, 1.1, -0.14), (5.46, 0.68, 0.02))
    p.finish()
    propeller("Prop", 3.55, radius=1.68, hub=0.2, nose=0.48)
    wing_rockets_under(wing, (2.05, 2.5, 2.95, 3.4), 0.5)


def shrike():
    """Raider fighter, built like an Fw 190: big spinner in a tight cowling, canopy sunk into the back, tall square tail."""
    p = Part("Body")
    p.painted = True
    body = Hull(
        [
            (3.52, -0.5, 0.5, 0.5),
            (3.4, -0.6, 0.6, 0.6),
            (3.15, -0.64, 0.64, 0.64),
            (2.0, -0.66, 0.67, 0.65, 0.5, 2.1),
            (1.97, -0.65, 0.65, 0.56, 0.5, 2.2),
            (1.1, -0.67, 0.7, 0.5, 0.5, 2.4),
            (0.2, -0.64, 0.73, 0.46, 0.5, 2.3),
            (-0.9, -0.5, 0.69, 0.37, 0.5, 2.1),
            (-2.2, -0.24, 0.57, 0.24),
            (-3.5, 0.04, 0.45, 0.11),
            (-4.4, 0.2, 0.36, 0.03),
        ]
    )
    p.skin(body, "Maroon", colours=["Bone", "Bone", *["Maroon"] * 6, "Soot", "Soot"])
    # Dark mouth of the cowling around the spinner
    p.cylinder((0, 3.4, 0), (0, 3.535, 0), 0.47, 0.46, "Dark", 24)
    # Bulges over the guns in the nose
    for x in (-0.24, 0.24):
        p.skin(Hull([(2.5, 0.4, 0.62, 0.1), (2.0, 0.4, 0.76, 0.16), (1.4, 0.4, 0.78, 0.15), (0.9, 0.4, 0.68, 0.06)], x, 3), "Maroon", 12)
        p.cylinder((x * 0.8, 1.9, 0.69), (x * 0.8, 2.75, 0.66), 0.035, 0.03, "Dark", 7)
    glass = Hull([(1.12, 0.55, 0.7, 0.17), (0.9, 0.55, 0.88, 0.25), (0.62, 0.55, 1.08, 0.28), (0.2, 0.55, 1.14, 0.3), (-0.4, 0.53, 1.06, 0.28), (-1.1, 0.5, 0.85, 0.17), (-1.65, 0.48, 0.65, 0.05)])
    canopy_over(p, glass, (0.62, -0.75), ((60, 0.95, 0.62),), ((0.72, 1.0, -1.3),))
    p.cockpit(0.05, 0.72, 0.29, 1.3, sink=0.1)
    # Straight tapered wing with bright bars
    wing = Wing([(0.3, 2.05, -0.5, -0.42, 0.38), (1.15, 1.75, -0.45, -0.36, 0.34), (4.55, 1.22, 0.05, -0.06, 0.14)], tip=0.5, square=3)
    wing.build(p, [(0, "Maroon"), (3.75, "Bone"), (4.15, "Soot")], [("Flap", 1.17, 2.65, 0.78, "Maroon"), ("Aileron", 2.69, 4.5, 0.77, "Maroon")])
    wing.fillet(p, "Maroon", 0.32, 0.6)
    wing.outline(p, [(0.85, 0.75), (0.85, 1.45), (2.1, 1.35), (2.3, 1.1), (2.1, 0.85), (0.85, 0.75)], colour="Soot")
    tail = Wing([(0.05, -2.95, -4.02, 0.4, 0.14), (1.7, -3.3, -3.98, 0.4, 0.07)], tip=0.17, square=3)
    tail.build(p, "Maroon", [("Elevator", 0.16, 1.68, 0.6, "Maroon")])
    fin = Wing([(0.38, -2.75, -4.55, 0, 0.15), (1.66, -3.3, -4.52, 0, 0.08)], tip=0.18, square=4, fin=0)
    fin.build(p, "Bone", [("Rudder", 0.4, 1.62, 0.62, "Soot")])
    # Cannons and exhausts
    for side in (-1, 1):
        for far, reach, r in ((0.82, 2.4, 0.04), (1.6, 2.4, 0.05)):
            at = wing.at(far)
            p.cylinder((side * far, 1.4, at[3]), (side * far, reach, at[3]), r, r * 0.7, "Dark", 8)
        for k in range(5):
            at = body.point(1.9, 22 - 13 * k)
            p.cylinder((side * (at.x - 0.03), 2.02, at.z), (side * (at.x + 0.05), 1.72, at.z), 0.05, 0.045, "Burnt", 7)
    p.fittings((0, -1.9, 0.58, 0.35), (-4.0, 1.1, -0.12), (5.0, 0.7, -0.01))
    p.finish()
    propeller("Prop", 3.68, radius=1.62, spinner="Bone", hub=0.34, nose=0.62)


def pelican():
    """Raider bomber, built like a Ju 88: glazed nose, engines far ahead of a long thin wing, one tall fin."""
    p = Part("Body")
    p.painted = True
    body = Hull(
        [
            (7.31, -0.38, -0.12, 0.13),
            (7.25, -0.5, 0.0, 0.25),
            (6.95, -0.78, 0.24, 0.5),
            (6.4, -0.95, 0.46, 0.64),
            (5.6, -1.04, 0.66, 0.72, 0.5, 2.1),
            (4.4, -1.06, 0.8, 0.75, 0.5, 2.3),
            (2.5, -1.02, 0.86, 0.73, 0.5, 2.4),
            (0.0, -0.9, 0.85, 0.7, 0.5, 2.3),
            (-2.4, -0.55, 0.8, 0.54, 0.5, 2.1),
            (-4.2, -0.17, 0.75, 0.38),
            (-6.0, 0.22, 0.68, 0.19),
            (-7.1, 0.44, 0.6, 0.05),
        ],
        steps=2,
    )
    p.skin(body, "Olive", 20, colours=[*["Glass"] * 4, *["Olive"] * 5, "Maroon", "Maroon"])
    # Frames of the glazed nose
    for y in (6.95, 6.4, 5.62):
        p.wire([body.point(y, i * 360 / 12, 0.004) for i in range(13)], 0.025, "Olive")
    for angle in range(0, 360, 60):
        p.wire([body.point(7.2 - k * 0.32, angle, 0.004) for k in range(6)], 0.02, "Olive")
    glass = Hull([(5.55, 0.5, 0.7, 0.3), (5.1, 0.5, 1.12, 0.5), (4.6, 0.5, 1.42, 0.55), (3.8, 0.5, 1.52, 0.57), (2.9, 0.5, 1.48, 0.53), (2.2, 0.5, 1.2, 0.38), (1.8, 0.5, 0.88, 0.12)], steps=2)
    canopy_over(p, glass, (4.65, 4.05, 3.45, 2.8), ((55, 5.1, 2.4),), ((0.88, 5.05, 2.2),), 0.028)
    p.cockpit(3.85, 0.88, 0.5, 1.9)
    p.cylinder((0, 2.2, 1.2), (0, 1.1, 1.36), 0.04, 0.03, "Dark", 6)
    # Gondola for the lower gunner, right of the middle
    p.skin(Hull([(5.5, -1.05, -0.7, 0.15), (5.2, -1.32, -0.7, 0.3), (4.5, -1.5, -0.7, 0.36, 0.5, 2.6), (3.2, -1.5, -0.7, 0.36, 0.5, 2.6), (2.5, -1.3, -0.7, 0.3), (2.0, -1.0, -0.7, 0.12)], 0.22, 2), "Olive", 12, ["Glass", "Olive", "Olive", "Olive", "Glass"])
    p.cylinder((0.22, 2.4, -1.2), (0.22, 1.5, -1.34), 0.035, 0.03, "Dark", 6)
    wing = Wing([(0.5, 3.15, -0.8, -0.3, 0.62), (2.95, 2.85, -0.5, -0.18, 0.5), (9.5, 1.55, 0.2, 0.42, 0.2)], tip=1.0, square=2.3)
    wing.build(p, [(0, "Olive"), (8.6, "Bone")], [("Flap", 3.75, 6.1, 0.79, "Olive"), ("Aileron", 6.15, 9.3, 0.77, "Olive")])
    wing.fillet(p, "Olive", 0.55, 0.8, thicker=0.45, back=0.8)
    for x in (-2.95, 2.95):
        # Round cowling with a ring of radiators, then the bay of the wheels behind it
        nacelle = Hull(
            [
                (5.95, -0.62, 0.42, 0.52),
                (5.85, -0.74, 0.54, 0.64),
                (5.3, -0.82, 0.6, 0.71),
                (4.4, -0.84, 0.6, 0.72),
                (4.38, -0.8, 0.56, 0.67),
                (2.6, -0.88, 0.46, 0.64, 0.5, 2.3),
                (0.4, -0.86, 0.2, 0.55, 0.5, 2.3),
                (-1.0, -0.58, -0.05, 0.33),
                (-1.75, -0.3, -0.16, 0.07),
            ],
            x,
            2,
        )
        p.skin(nacelle, "Maroon", 18, ["Soot", "Soot", "Maroon", "Maroon", *["Olive"] * 4])
        p.cylinder((x, 5.8, -0.1), (x, 5.965, -0.1), 0.48, 0.47, "Dark", 18)
        exhausts(p, nacelle, 4.0, 0.16, 4, 0.3)
        for angle in (-48, -132):
            p.wire([nacelle.point(2.2 - k * 0.55, angle, 0.0) for k in range(6)], 0.018, "Dark")
        # Bomb between the engine and the body
        bomb_x = math.copysign(1.55, x)
        p.skin(Hull([(2.9, -0.98, -0.94, 0.02), (2.6, -1.13, -0.79, 0.17), (1.6, -1.15, -0.77, 0.19), (0.7, -1.04, -0.88, 0.08)], bomb_x, 2), "Soot", 10)
        p.box((bomb_x, 1.8, -0.66), (0.08, 0.9, 0.3), "Dark")
        for a in range(4):
            turn = Matrix.Rotation(a * math.pi / 2 + math.pi / 4, 3, "Y")
            p.box(Vector((bomb_x, 0.78, -0.96)) + turn @ Vector((0, 0, 0.14)), (0.02, 0.36, 0.2), "Dark", turn)
    tail = Wing([(0.05, -5.15, -6.8, 0.66, 0.2), (3.55, -5.7, -6.7, 0.7, 0.1)], tip=0.42, square=2.5)
    tail.build(p, "Olive", [("Elevator", 0.35, 3.5, 0.6, "Olive")])
    fin = Wing([(0.62, -4.95, -7.35, 0, 0.24), (2.55, -5.75, -7.42, 0, 0.12)], tip=0.42, square=2.6, fin=0)
    fin.build(p, "Bone", [("Rudder", 0.7, 2.5, 0.6, "Soot")])
    fin.fillet(p, "Maroon", 0.64, 0.3, thicker=1.4, back=0, front=0.7)
    p.fittings((0, 0.9, 0.85, 0.6), (-8.0, 1.8, 0.28), (10.36, 0.75, 0.5))
    p.finish()
    propeller("PropLeft", 6.12, x=-2.95, z=-0.1, radius=1.75, spinner="Bone", hub=0.34, nose=0.62)
    propeller("PropRight", 6.12, x=2.95, z=-0.1, radius=1.75, spinner="Bone", hub=0.34, nose=0.62)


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


def moving_tail(name, wing, side, pivot, colour):
    """A tailplane that turns as a whole. The axis goes through (distance, y, z) `pivot`."""
    far, y, z = pivot
    p = Part(name, (side * far, y, z))
    p.painted = True
    stops = [s[0] for s in wing.stations]
    wing._strip(p, side, stops, [colour] * (len(stops) - 1), None)
    p.finish()


# ---- Spitfire ----
# Its shape lives from curves, so it is built from tables of stations instead of straight panels.
PALETTE.update({"Earth": "#8b7a52", "Duck": "#a9bcb4"})
UNDERSIDE["Earth"] = "Duck"


def eased(table, at):
    """Smooth curve through a table of rows (position, value, ...), without overshooting between them."""
    rows = sorted(table)
    if at <= rows[0][0]:
        return rows[0][1:]
    if at >= rows[-1][0]:
        return rows[-1][1:]
    i = next(i for i in range(len(rows) - 1) if rows[i + 1][0] >= at)

    def slope(k, column):
        if k in (0, len(rows) - 1):
            k = min(max(k, 1), len(rows) - 1)
            return (rows[k][column] - rows[k - 1][column]) / (rows[k][0] - rows[k - 1][0])
        before = (rows[k][column] - rows[k - 1][column]) / (rows[k][0] - rows[k - 1][0])
        after = (rows[k + 1][column] - rows[k][column]) / (rows[k + 1][0] - rows[k][0])
        return 0 if before * after <= 0 else 2 * before * after / (before + after)

    a, b = rows[i], rows[i + 1]
    step = b[0] - a[0]
    t = (at - a[0]) / step
    return tuple(
        a[c] * (1 + 2 * t) * (1 - t) ** 2 + slope(i, c) * step * t * (1 - t) ** 2 + b[c] * t * t * (3 - 2 * t) - slope(i + 1, c) * step * t * t * (1 - t)
        for c in range(1, len(a))
    )


def foil_height(t):
    """Half thickness of a real wing section along the chord, 1 at its thickest point."""
    return max(0.0, 9.9 * (0.2969 * math.sqrt(t) - 0.126 * t - 0.3516 * t**2 + 0.2843 * t**3 - 0.1036 * t**4)) / 0.99


def foil_points(station, ts, side):
    """Points of a section on one side (1 or -1). A station is (leading edge, trailing edge, thickness, normal)."""
    lead, trail, thick, normal = (Vector(station[0]), Vector(station[1]), station[2], Vector(station[3]).normalized())
    return [lead.lerp(trail, t) + normal * (thick / 2 * foil_height(t) * side) for t in ts]


FOIL_FRONT = (0.0, 0.008, 0.03, 0.075, 0.15, 0.27, 0.42, 0.58)


def curved_skin(p, stations, colour, cuts=None, edge=None):
    """Wing or fin through many stations. `cuts` says for each where its hinge is, 1 for a whole section."""
    rings = []
    for i, station in enumerate(stations):
        cut = cuts[i] if cuts else 1
        ts = [*(t * min(1, cut / 0.66) for t in FOIL_FRONT), *((cut,) if cut < 1 else (0.72, 0.86, 1.0))]
        rings.append([p.bm.verts.new(v) for v in (*foil_points(station, ts, 1), *reversed(foil_points(station, ts[1:], -1)))])
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        count = len(a)
        middle = count // 2
        for k in range(count):
            n = (k + 1) % count
            # Without a hinge both sides meet in a sharp edge, with one there is a wall behind it.
            wall = cuts and k == middle
            nose = edge and (k < 3 or k >= count - 3) and edge[0] <= i < edge[1]
            p._face((a[k], a[n], b[n], b[k]), "Dark" if wall else "Livery" if nose else colour[i] if isinstance(colour, list) else colour)
    for ring in (rings[0], rings[-1]):
        p._face(ring, colour[0] if isinstance(colour, list) else colour)


def curved_tail(p, stations, cuts, colour):
    """The fixed part behind the hinge line, where there is no control surface."""
    rings = []
    for station, cut in zip(stations, cuts):
        ts = (cut, (cut + 1) / 2, 1.0)
        rings.append([p.bm.verts.new(v) for v in (*foil_points(station, ts, 1), *reversed(foil_points(station, ts, -1)))])
    for a, b in zip(rings, rings[1:]):
        for k in range(len(a)):
            n = (k + 1) % len(a)
            p._face((a[k], a[n], b[n], b[k]), colour)
    for ring in (rings[0], rings[-1]):
        p._face(ring, colour)


def curved_surface(name, stations, cuts, colour):
    """Like control_surface(), with a rounded trailing edge behind a straight hinge."""
    hinges = [Vector(s[0]).lerp(Vector(s[1]), c) for s, c in zip(stations, cuts)]
    p = Part(name, (hinges[0] + hinges[-1]) / 2)
    p.painted = True
    along = (hinges[-1] - hinges[0]).normalized()
    if along.x < -0.5 or along.z < -0.5:
        along = -along
    middle = len(stations) // 2
    back = Vector(stations[middle][1]) - hinges[middle]
    back = (back - along * back.dot(along)).normalized()
    p.turn = Matrix((along, -back, along.cross(-back))).transposed()
    rings = []
    for station, cut in zip(stations, cuts):
        gap = cut + (1 - cut) * 0.05
        ts = (gap, (gap + 1) / 2, 1.0)
        rings.append([p.bm.verts.new(v) for v in (*foil_points(station, ts, 1), *reversed(foil_points(station, ts, -1)))])
    for a, b in zip(rings, rings[1:]):
        for k in range(len(a)):
            n = (k + 1) % len(a)
            p._face((a[k], a[n], b[n], b[k]), "Dark" if k in (2, 5) else colour)
    for ring in (rings[0], rings[-1]):
        p._face(ring, "Dark")
    p.finish()


def mirrored(stations):
    flip = lambda v: (-v[0], v[1], v[2])
    return [(flip(lead), flip(trail), thick, flip(normal)) for lead, trail, thick, normal in stations]


SPITFIRE_SPAN = 5.55
# Where the straight part of the wing starts, outside the fillets.
SPITFIRE_ROOT = 1.0


def spitfire_wing(x):
    """Section of the wing at x: an ellipse in plan, cut in front and behind of one straight line."""
    s = min(x / SPITFIRE_SPAN, 1)
    chord = max(2.52 * (1 - s**2.05) ** 0.53, 0.05)
    line = 1.02 - 0.03 * x
    rise = max(0, x - 0.75) * math.tan(math.radians(6))
    # The tips meet the air at a smaller angle than the roots.
    twist = math.radians(2.0 - 2.4 * s)
    z = -0.56 + rise
    front, back = 0.3 * chord, 0.7 * chord
    thick = chord * (0.132 - 0.05 * s)
    tilt = math.radians(6) if x > 0.75 else 0
    return ((x, line + front, z + front * twist), (x, line - back, z - back * twist), thick, (-math.sin(tilt), 0, math.cos(tilt)))


def spitfire_fillet(x):
    """The wing grows into the fuselage: far back along it, and up its side."""
    k = max(0.0, (SPITFIRE_ROOT - x) / (SPITFIRE_ROOT - 0.3))
    (_, front, z0), (_, back, z1), thick, _ = spitfire_wing(x)
    grow = k * k
    return ((x, front + 0.1 * grow, z0 + 0.02 * grow), (x, back - 1.15 * k**2.2, z1 + 0.34 * k**2.2), thick * (1 + 0.25 * grow), (0, 0, 1))


# (distance behind the tip of the spinner, top, bottom, half width, height of the widest point, squareness above and below)
SPITFIRE_BODY = (
    (0.80, 0.365, -0.375, 0.37, 0.0, 2.0, 2.0),
    (1.05, 0.42, -0.45, 0.395, 0.0, 2.15, 2.1),
    (1.60, 0.49, -0.57, 0.425, 0.0, 2.35, 2.2),
    (2.30, 0.55, -0.68, 0.45, 0.0, 2.35, 2.2),
    (3.00, 0.60, -0.76, 0.465, 0.0, 2.25, 2.2),
    (3.55, 0.64, -0.80, 0.47, 0.0, 2.15, 2.2),
    (3.80, 0.56, -0.81, 0.47, 0.02, 2.5, 2.2),
    (3.95, 0.51, -0.81, 0.47, 0.02, 2.9, 2.2),
    (4.70, 0.51, -0.79, 0.455, 0.03, 2.9, 2.2),
    (4.86, 0.80, -0.78, 0.45, 0.04, 1.9, 2.2),
    (5.10, 0.84, -0.76, 0.44, 0.05, 1.75, 2.2),
    (5.45, 0.865, -0.71, 0.42, 0.07, 1.7, 2.15),
    (6.00, 0.79, -0.61, 0.375, 0.09, 1.75, 2.1),
    (6.70, 0.67, -0.47, 0.30, 0.12, 1.85, 2.05),
    (7.40, 0.555, -0.335, 0.225, 0.14, 1.9, 2.0),
    (8.00, 0.47, -0.235, 0.16, 0.15, 2.0, 2.0),
    (8.60, 0.39, -0.155, 0.095, 0.14, 2.0, 2.0),
    (8.93, 0.34, -0.115, 0.055, 0.13, 2.0, 2.0),
)
SPITFIRE_NOSE = 4.3


def spitfire_side(d, z):
    """Half width of the fuselage at height z."""
    top, bottom, width, middle, above, below = eased(SPITFIRE_BODY, d)
    reach, power = (top - middle, above) if z > middle else (middle - bottom, below)
    return width * max(0.0, 1 - (abs(z - middle) / reach) ** power) ** (1 / power)


def spitfire_fuselage(p, sides=28):
    cuts = [0.8, 0.92, 1.05, 1.3, 1.6, 1.95, 2.3, 2.65, 3.0, 3.3, 3.55, 3.68, 3.8, 3.95, 4.3, 4.7, 4.78, 4.86, 5.0, 5.2, 5.45, 5.75, 6.1, 6.5, 6.85, 7.3, 7.65, 8.0, 8.35, 8.65, 8.93]
    rings = []
    for d in cuts:
        top, bottom, width, middle, above, below = eased(SPITFIRE_BODY, d)
        ring = []
        for i in range(sides):
            a = 2 * math.pi * (i + 0.5) / sides
            power, reach = (above, top - middle) if math.sin(a) > 0 else (below, middle - bottom)
            c, s = math.cos(a), math.sin(a)
            k = (abs(c) ** power + abs(s) ** power) ** (-1 / power)
            ring.append(p.bm.verts.new((c * k * width, SPITFIRE_NOSE - d, middle + s * k * reach)))
        rings.append(ring)
    for d, a, b in zip(cuts, rings, rings[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            # The pale underside ends in one clean line from nose to tail.
            low = sides * 0.6 < i + 0.5 < sides * 0.9
            p._face((a[i], a[j], b[j], b[i]), "Livery" if 6.85 <= d < 7.3 else "Duck" if low else "Earth")
    p._face(rings[0], "Dark")
    p._face(rings[-1], "Dark")


def paint_undersides(p, start):
    """What Part.finish() does for painted aircraft, but only for faces from number `start` on."""
    bmesh.ops.recalc_face_normals(p.bm, faces=p.bm.faces)
    p.bm.faces.ensure_lookup_table()
    for face in p.bm.faces[start:]:
        under = UNDERSIDE.get(p.materials[face.material_index])
        if under and face.normal.z < -0.3:
            face.material_index = p._slot(under)


def draped(p, at, rings, sides=20):
    """Round marking laid on a curved skin: rings (radius, colour) from the outside to the middle.

    `at` turns two coordinates around its middle into a point. The back is closed, so that it knows which side is out.
    """
    circle = lambda r: [p.bm.verts.new(at(math.cos(2 * math.pi * i / sides) * r, math.sin(2 * math.pi * i / sides) * r)) for i in range(sides)]
    a = circle(rings[0][0])
    p._face(a, rings[0][1])
    for (_, colour), (r, _) in zip(rings, [*rings[1:], (rings[-1][0] * 0.4, "")]):
        b = circle(r)
        for i in range(sides):
            j = (i + 1) % sides
            p._face((a[i], a[j], b[j], b[i]), colour)
        a = b
    p._face(a, rings[-1][1])


def draped_insignia(p, at, r):
    """The marking of insignia(), painted on a curved skin."""
    draped(p, at, [(r, "Navy"), (0.78 * r, "Livery"), (0.57 * r, "Livery"), (0.36 * r, "Ivory")])


def pointed_propeller(name, y, radius, hub, length, blades=4, tips="Amber", spiral=None):
    """Broad blades with painted tips around a pointed spinner, with a `spiral` in another colour if wanted."""
    prop = Part(name, (0, y, 0))
    if spiral:
        # One and a half turns from the back to the point.
        count, sides = 20, 32
        turned = lambda i, t: 2 * math.pi * i / sides + 3 * math.pi * t
        rings = [[prop.bm.verts.new((math.cos(turned(i, t)) * r, y - 0.2 + length * t, math.sin(turned(i, t)) * r)) for i in range(sides)] for t, r in ((n / count, max(hub * (1 - (n / count) ** 2.7), 0.004)) for n in range(count + 1))]
        for n, (a, b) in enumerate(zip(rings, rings[1:])):
            for i in range(sides):
                j = (i + 1) % sides
                prop._face((a[i], a[j], b[j], b[i]), spiral if i < sides * 0.17 else "Livery")
        # The muzzle of the cannon
        prop.cylinder((0, y - 0.24 + length, 0), (0, y - 0.19 + length, 0), 0.04, 0.036, "Dark", 12)
    else:
        prop.tube([(y - 0.2 + length * t, max(hub * (1 - t**1.75), 0.004)) for t in (0, 0.12, 0.25, 0.4, 0.55, 0.7, 0.83, 0.93, 1)], "Livery", sides=24)
    prop.cylinder((0, y - 0.21, 0), (0, y - 0.2, 0), hub, hub, "Dark", 24)
    shape = ((0.12, 0.14, 1.15, 0.14), (0.24, 0.19, 1.0, 0.1), (0.42, 0.29, 0.75, 0.07), (0.6, 0.32, 0.6, 0.055), (0.76, 0.29, 0.5, 0.042), (0.88, 0.235, 0.44, 0.033), (0.96, 0.15, 0.41, 0.026), (1.0, 0.05, 0.4, 0.015))
    for i in range(blades):
        around = Matrix.Rotation(2 * math.pi * i / blades, 3, "Y")
        rings = []
        for r, width, twist, thick in shape:
            turn = around @ Matrix.Rotation(twist, 3, "Z")
            up = around @ Vector((0, 0, r * radius))
            section = ((-0.5, 0), (-0.2, 0.5), (0.2, 0.42), (0.5, 0), (0.2, -0.42), (-0.2, -0.5))
            rings.append([prop.bm.verts.new(Vector((0, y, 0)) + up + turn @ Vector((a * width, b * thick, 0))) for a, b in section])
        for k, (a, b) in enumerate(zip(rings, rings[1:])):
            for n in range(6):
                m = (n + 1) % 6
                prop._face((a[n], a[m], b[m], b[n]), tips if k >= 5 else "Dark")
        prop._face(rings[-1], tips)
    prop.finish()


def spitfire_canopy(p):
    """Flat windscreen, a bulged sliding hood and a fixed window that ends in the spine. Frames go on the body `p`."""
    glass = Part("Canopy")
    y = lambda d: SPITFIRE_NOSE - d
    # Hoops (distance, top, half width, height of the sill)
    hoops = [(4.04, 0.95, 0.27, 0.45), (4.18, 1.02, 0.31, 0.45), (4.4, 1.055, 0.335, 0.45), (4.65, 1.045, 0.33, 0.45), (4.86, 1.005, 0.30, 0.45), (5.1, 0.95, 0.255, 0.5), (5.4, 0.885, 0.17, 0.6)]
    count = 14

    def hoop(d, top, width, sill, out=0.0):
        points = []
        for i in range(count + 1):
            a = math.pi * i / count
            c, s = math.cos(a), math.sin(a)
            k = (abs(c) ** 2.3 + abs(s) ** 2.3) ** (-1 / 2.3)
            points.append(Vector((c * k * (width + out), y(d), sill + s * k * (top + out - sill))))
        return points

    rings = [[glass.bm.verts.new(v) for v in hoop(*h)] for h in hoops]
    for a, b in zip(rings, rings[1:]):
        for i in range(count):
            glass._face((a[i], a[i + 1], b[i + 1], b[i]), "Glass")
    # Windscreen: one flat pane in the middle and a curved one on each side.
    first = hoop(*hoops[0])
    left, right = 5, count - 5
    foot = {left: Vector((0.13, y(3.58), 0.625)), right: Vector((-0.13, y(3.58), 0.625))}
    side = {left: Vector((0.33, y(3.78), 0.45)), right: Vector((-0.33, y(3.78), 0.45))}
    pane = [glass.bm.verts.new(v) for v in (foot[left], foot[right], *(first[i] for i in range(right, left - 1, -1)))]
    glass._face(pane, "Glass")
    for corner, points in ((left, first[: left + 1]), (right, first[right:][::-1])):
        glass._face([glass.bm.verts.new(v) for v in (foot[corner], side[corner], *points)], "Glass")
    glass.finish()

    def frame(points, r=0.017, colour="Earth"):
        for a, b in zip(points, points[1:]):
            p.cylinder(a, b, r, r, colour, 4)

    frame(hoop(*hoops[0], out=0.004), 0.024)
    frame(hoop(4.22, 1.03, 0.315, 0.45, out=0.004), 0.013)
    frame(hoop(*hoops[4], out=0.004), 0.022)
    for corner in (left, right):
        frame((side[corner], foot[corner], first[corner]), 0.02)
    frame((foot[left], foot[right]), 0.02)
    for sx in (-1, 1):
        frame([Vector((sx * (w + 0.004), y(d), 0.52)) for d, w in ((3.8, 0.33), (4.04, 0.285), (4.4, 0.34), (4.86, 0.305))], 0.018)
    # Mirror above the windscreen
    p.cylinder((0, y(4.04), 0.93), (0, y(4.02), 1.02), 0.012, 0.012, "Dark", 4)
    p.box((0, y(4.02), 1.03), (0.15, 0.05, 0.06), "Dark")


def spitfire():
    """Mk IX: thin elliptical wings, a long slim nose and a spine that starts behind the hood."""
    p = Part("Body")
    at = lambda d: SPITFIRE_NOSE - d
    spitfire_fuselage(p)
    done = len(p.bm.faces)
    spitfire_canopy(p)
    p.cockpit(at(4.38), 0.5, 0.3, 1.05)

    # Wings. The hinges are straight lines, although the edge behind them is curved.
    flap, aileron, outer = (1.02, 2.92), (3.02, 4.86), SPITFIRE_SPAN

    def hinge_cut(x):
        """Share of the chord in front of the hinge."""
        lead, trail, _, _ = spitfire_wing(x)
        a, b = flap if x < (flap[1] + aileron[0]) / 2 else aileron
        line = lambda e, k: spitfire_wing(e)[0][1] + (spitfire_wing(e)[1][1] - spitfire_wing(e)[0][1]) * k
        ya, yb = line(a, 0.80), line(b, 0.80 if b == flap[1] else 0.73)
        y = ya + (yb - ya) * (x - a) / (b - a)
        return min(0.92, max(0.5, (lead[1] - y) / (lead[1] - trail[1])))

    spread = lambda a, b, n: [a + (b - a) * i / n for i in range(n + 1)]
    flaps, ailerons = spread(*flap, 5), spread(*aileron, 7)
    # Closer and closer to each other, because the edge turns around there.
    tips = [aileron[1] + (outer - aileron[1]) * math.sin(math.pi / 2 * i / 9) for i in range(10)]
    xs = [*flaps, *ailerons, *tips[1:]]
    cuts = [hinge_cut(x) if x <= aileron[1] else hinge_cut(aileron[1]) for x in xs]
    stations = [spitfire_wing(x) for x in xs]
    first_tip = next(i for i, x in enumerate(xs) if x > 5.0)
    paint = ["Livery" if i >= first_tip else "Earth" for i in range(len(xs))]
    band = (next(i for i, x in enumerate(xs) if x > 3.2), first_tip)
    fillet = [spitfire_fillet(x) for x in (0.3, 0.38, 0.46, 0.55, 0.65, 0.76, 0.88, 1.02)]
    for flip, side in ((lambda s: s, "Right"), (mirrored, "Left")):
        curved_skin(p, flip(stations), paint, cuts, band)
        curved_skin(p, flip(fillet), "Earth")
        gap = (xs.index(flaps[-1]), xs.index(ailerons[0]) + 1)
        curved_tail(p, flip(stations[gap[0] : gap[1]]), cuts[gap[0] : gap[1]], "Earth")
        end = xs.index(ailerons[-1])
        curved_tail(p, flip(stations[end:first_tip]), cuts[end:first_tip], "Earth")
        curved_tail(p, flip(stations[first_tip - 1 :]), cuts[first_tip - 1 :], "Livery")
        for name, part in ((f"Flap{side}", flaps), (f"Aileron{side}", ailerons)):
            a, b = xs.index(part[0]), xs.index(part[-1]) + 1
            inset = [part[0] + 0.012, *part[1:-1], part[-1] - 0.012]
            curved_surface(name, flip([spitfire_wing(x) for x in inset]), cuts[a:b], "Earth")

    def on_wing(x0, y0, side, up):
        def place(dx, dy):
            lead, trail, thick, normal = spitfire_wing(x0 + dx)
            t = (lead[1] - y0 - dy) / (lead[1] - trail[1])
            v = Vector(lead).lerp(Vector(trail), t) + Vector(normal) * (up * (thick / 2 * foil_height(t) + 0.012))
            return (v.x * side, v.y, v.z)

        return place

    for side in (-1, 1):
        for up in (-1, 1):
            draped_insignia(p, on_wing(3.72, 0.7, side, up), 0.5)

        def on_side(dy, dz, side=side):
            d, z = 6.25 - dy, 0.12 + dz
            return (side * (spitfire_side(d, z) + 0.012), at(d), z)

        draped_insignia(p, on_side, 0.36)

    # Tail
    middle_line = 8.55
    tail_cut = []
    tail = []
    for x in (0.03, 0.2, 0.4, 0.6, 0.8, 1.0, 1.18, 1.33, 1.45, 1.54, 1.6):
        s = x / 1.62
        k = (1 - s**2.3) ** 0.5
        front, back = max(0.86 * k, 0.03), max(0.47 * k, 0.02)
        tail.append(((x, at(middle_line - front), 0.36), (x, at(middle_line + back), 0.36), 0.11 * k + 0.012, UP))
        tail_cut.append(front / (front + back))
    for flip, side in ((lambda s: s, "Right"), (mirrored, "Left")):
        curved_skin(p, flip(tail), "Earth", tail_cut)
        curved_tail(p, flip(tail[-3:]), tail_cut[-3:], "Earth")
        curved_surface(f"Elevator{side}", flip(tail[1:-2]), tail_cut[1:-2], "Earth")
    # Fin and rudder: height, front and back edge
    outline = ((-0.12, 8.7, 9.12), (0.1, 8.3, 9.33), (0.3, 7.55, 9.43), (0.45, 7.86, 9.47), (0.65, 8.06, 9.47), (0.85, 8.19, 9.43), (1.05, 8.32, 9.35), (1.22, 8.45, 9.24), (1.35, 8.58, 9.11), (1.44, 8.71, 8.98), (1.47, 8.8, 8.88))
    fin, fin_cut = [], []
    for z in (-0.12, 0.0, 0.12, 0.25, 0.36, 0.48, 0.62, 0.78, 0.94, 1.1, 1.22, 1.32, 1.4, 1.45, 1.47):
        front, back = eased(outline, z)
        fin.append(((0, at(front), z), (0, at(back), z), 0.02 + 0.09 * (back - front) / 1.9, (1, 0, 0)))
        fin_cut.append(min(0.96, max(0.04, (8.93 - front) / (back - front))))
    top = 11
    curved_skin(p, fin[3:], "Earth", fin_cut[3:])
    curved_tail(p, fin[top - 1 :], [min(c, 0.9) for c in fin_cut[top - 1 :]], "Livery")
    curved_surface("Rudder", fin[:top], fin_cut[:top], "Livery")

    # Six exhaust stubs on each side, flattened and bent back
    for sx in (-1, 1):
        p.box((sx * 0.416, at(2.05), 0.21), (0.05, 1.3, 0.1), "Dark", Matrix.Rotation(sx * 0.032, 3, "Z"))
        for k in range(6):
            d = 1.47 + k * 0.215
            x = spitfire_side(d, 0.21)
            p.cylinder((sx * (x - 0.02), at(d), 0.21), (sx * (x + 0.095), at(d + 0.15), 0.195), 0.05, 0.047, "Burnt", 8)
    # Air intake under the nose
    p.loft([(at(1.72), -0.68, 0.11, 0.07), (at(1.9), -0.69, 0.135, 0.095), (at(2.5), -0.71, 0.14, 0.1), (at(3.1), -0.74, 0.08, 0.06)], "Duck", sides=12)
    p.box((0, at(1.715), -0.68), (0.16, 0.02, 0.09), "Dark")

    for sx in (-1, 1):
        lean = Matrix.Rotation(sx * -math.radians(6), 3, "Y")
        height = lambda x: spitfire_wing(x)[0][2]
        # Radiators: long flat boxes, open in front
        x = 1.72
        z = height(x) - 0.235
        for y0, y1, h0, h1, z0, z1 in ((0.72, 0.5, 0.2, 0.25, 0.0, 0.0), (0.5, -0.2, 0.25, 0.25, 0.0, 0.0), (-0.2, -0.55, 0.25, 0.17, 0.0, 0.05)):
            ends = [[p.bm.verts.new(Vector((sx * x, y, z + dz)) + lean @ Vector((a * 0.37, 0, b * h))) for a, b in ((-1, 0.5), (-1, -0.28), (-0.86, -0.5), (0.86, -0.5), (1, -0.28), (1, 0.5))] for y, h, dz in ((y0, h0, z0), (y1, h1, z1))]
            for i in range(6):
                j = (i + 1) % 6
                p._face((ends[0][i], ends[0][j], ends[1][j], ends[1][i]), "Duck")
        p.box((sx * x, 0.66, z + 0.01), (0.66, 0.02, 0.19), "Dark", lean)
        p.box((sx * x, -0.52, z + 0.05), (0.66, 0.02, 0.15), "Dark", lean)
        # Cannon: a thin barrel from a thick fairing, and the stub of the second one
        z = height(2.55) - 0.035
        front = spitfire_wing(2.55)[0][1]
        p.cylinder((sx * 2.55, front - 0.15, z), (sx * 2.55, front + 0.22, z), 0.085, 0.055, "Earth", 10)
        p.cylinder((sx * 2.55, front + 0.2, z), (sx * 2.55, front + 0.8, z), 0.036, 0.03, "Dark", 8)
        p.cylinder((sx * 2.55, front + 0.76, z), (sx * 2.55, front + 0.86, z), 0.042, 0.042, "Dark", 8)
        p.cylinder((sx * 2.85, front - 0.15, z + 0.03), (sx * 2.85, front + 0.08, z + 0.03), 0.07, 0.05, "Dark", 8)
        # Bulge over the cannon's feed
        z = height(2.6) + 0.075
        p.loft([(0.95, z - 0.02, 0.03, 0.02), (0.7, z, 0.12, 0.055), (0.35, z - 0.01, 0.12, 0.055), (0.0, z - 0.05, 0.03, 0.02)], "Earth", sides=6)
        # Wheels, open to the air below
        draped(p, on_wing(1.72, 1.17, sx, -1), [(0.34, "Dark"), (0.25, "Metal"), (0.1, "Dark")], 16)
    # Tail wheel
    p.cylinder((0, at(8.2), -0.18), (0, at(8.3), -0.36), 0.025, 0.02, "Steel", 6)
    p.cylinder((-0.035, at(8.33), -0.38), (0.035, at(8.33), -0.38), 0.1, 0.1, "Dark", 12)
    p.fittings((0, at(5.5), 0.86, 0.5), (-4.3, 1.1, height(4.3) - 0.12), (5.5, 0.9, spitfire_wing(5.5)[0][2]))
    paint_undersides(p, done)
    p.finish()
    pointed_propeller("Prop", at(0.6), radius=1.62, hub=0.365, length=0.8)
    # Two rockets under each wing. The outer ones go first, and the left one of each pair.
    for i, (far, side) in enumerate((far, side) for far in (3.0, 3.5) for side in (1, -1)):
        single_rocket(f"Rocket{i + 1}", side * far, 0.65, spitfire_wing(far)[0][2] - 0.36)


def single_rocket(name, x, y, z):
    """The rocket of wing_rockets(), under one wing only."""
    r = Part(name, (x, y, z))
    r.tube([(y - 0.75, 0.05), (y - 0.72, 0.075), (y + 0.4, 0.075), (y + 0.5, 0.095), (y + 0.7, 0.075), (y + 0.86, 0.003)], "Metal", x, z, 10, ["Dark", "Metal", "Amber", "Dark", "Dark"])
    r.cylinder((x, y - 0.74, z), (x, y - 0.73, z), 0.07, 0.07, "Dark", 10)
    r.box((x, y, z + 0.15), (0.04, 0.5, 0.18), "Dark")
    for a in range(4):
        turn = Matrix.Rotation(a * math.pi / 2 + math.pi / 4, 3, "Y")
        r.box(Vector((x, y - 0.6, z)) + turn @ Vector((0, 0, 0.13)), (0.02, 0.22, 0.14), "Steel", turn, taper=0.7)
    r.finish()


# ---- End of the Spitfire ----


def f16():
    """Jet fighter in the proportions of the real F-16: strakes that blend into a cropped delta, intake under the cockpit."""
    p = Part("Body")
    p.painted = True
    p.skin(
        Hull(
            [
                (7.5, -0.04, 0.02, 0.03),
                (6.7, -0.2, 0.16, 0.18),
                (5.6, -0.38, 0.36, 0.38),
                (4.8, -0.46, 0.5, 0.47, 0.5, 2.1),
                (3.6, -0.52, 0.64, 0.53, 0.5, 2.3),
                (2.2, -0.56, 0.74, 0.58, 0.5, 2.3),
                (0.6, -0.6, 0.8, 0.68, 0.5, 2.2),
                (-1.6, -0.62, 0.78, 0.76, 0.5, 2.2),
                (-3.6, -0.58, 0.73, 0.72, 0.5, 2.2),
                (-5.0, -0.5, 0.68, 0.61, 0.5, 2.1),
                (-5.95, -0.44, 0.64, 0.54),
            ]
        ),
        "Viper",
        colours=["Radome", "Radome", *["Viper"] * 7, "Radome"],
    )
    p.cylinder((0, 7.4, -0.01), (0, 8.1, -0.01), 0.03, 0.012, "Steel", 6)
    # One-piece canopy, wider than the body below it
    glass = Hull([(5.0, 0.34, 0.48, 0.08), (4.6, 0.3, 0.76, 0.29), (4.1, 0.26, 1.05, 0.41), (3.4, 0.26, 1.22, 0.455), (2.7, 0.26, 1.18, 0.43), (2.1, 0.28, 1.02, 0.34), (1.5, 0.3, 0.84, 0.16), (1.2, 0.3, 0.77, 0.05)])
    canopy_over(p, glass, (2.3,), sills=((0.55, 4.7, 1.7),), radius=0.02)
    p.cockpit(3.3, 0.62, 0.4, 2.0, sink=0.02)
    # Intake: rounded lip, dark duct, and a gap to the body above it
    p.skin(
        Hull(
            [
                (-4.4, -0.56, -0.2, 0.3),
                (-3.0, -0.84, -0.2, 0.56, 0.5, 2.3),
                (-1.0, -1.04, -0.2, 0.68, 0.5, 2.5),
                (1.2, -1.14, -0.25, 0.69, 0.5, 2.6),
                (2.7, -1.15, -0.45, 0.64, 0.5, 2.5),
                (3.15, -1.1, -0.57, 0.58, 0.5, 2.4),
                (3.1, -1.05, -0.61, 0.53, 0.5, 2.4),
                (2.2, -1.02, -0.62, 0.49, 0.5, 2.4),
            ],
            steps=3,
        ),
        "Viper",
        26,
        [*["Viper"] * 5, "Radome", "Dark"],
    )
    # Shelves next to the engine that carry the tailplanes
    for x in (-0.68, 0.68):
        p.skin(Hull([(-1.9, -0.06, 0.2, 0.22, 0.5, 2.6), (-3.6, -0.1, 0.2, 0.28, 0.5, 2.8), (-5.4, -0.06, 0.16, 0.27, 0.5, 3), (-6.15, 0.0, 0.1, 0.2, 0.5, 3)], x, 3), "Viper", 14)
    wing = Wing([(0.5, 1.67, -2.95, 0.08, 0.2), (4.6, -1.77, -2.85, 0.08, 0.055)])
    wing.build(p, "Viper", [("Flap", 1.28, 2.3, (0.806, 0.758), "Viper"), ("Aileron", 2.33, 3.5, (0.757, 0.67), "Viper")])
    # Strakes, and the smooth change from body to wing
    Wing([(0.42, 4.5, -0.5, 0.12, 0.3), (0.52, 3.8, -0.5, 0.11, 0.18), (0.66, 3.0, -0.5, 0.1, 0.12), (0.83, 2.3, -0.5, 0.09, 0.09), (0.98, 1.75, -0.5, 0.08, 0.08), (1.1, 1.2, -0.5, 0.08, 0.08)]).build(p, "Viper")
    Wing([(0.45 + 0.8 * t, 1.05 + 2.6 * (1 - t) ** 1.6, -3.5 + 0.55 * t, 0.12 - 0.04 * t, 0.17 + 0.75 * (1 - t) ** 2.4) for t in (0, 0.15, 0.3, 0.45, 0.6, 0.8, 1)]).build(p, "Viper")
    # Fin on its long fairing
    p.skin(Hull([(-1.3, 0.6, 0.8, 0.04), (-2.4, 0.6, 0.98, 0.12), (-4.2, 0.55, 1.08, 0.16), (-5.6, 0.5, 1.04, 0.17), (-6.3, 0.62, 0.92, 0.12)]), "Viper", 14, belly=False)
    fin = Wing([(0.85, -2.95, -5.7, 0, 0.16), (3.15, -5.4, -6.4, 0, 0.06)], fin=0)
    fin.build(p, [(0, "Viper"), (2.62, "Livery")], [("Rudder", 1.12, 2.6, 0.74, "Viper")])
    s = (1, 0, 0)
    for x in (-1, 1):
        p.panel(((x * 0.45, -3.6, -0.4), (x * 0.45, -4.9, -0.36), 0.06, s), ((x * 0.8, -4.05, -1.05), (x * 0.8, -4.95, -1.05), 0.035, s), "Viper")
        # Rails at the tips and pylons below the wings
        p.box((x * 4.66, -1.95, 0.08), (0.1, 2.5, 0.09), "Livery")
        p.box((x * 3.0, -1.35, -0.1), (0.07, 1.6, 0.3), "Viper")
    # Nozzle with its petals
    n = 40
    rings = [
        [p.bm.verts.new((math.cos(2 * math.pi * i / n) * r * (1 - ribs * (i % 2)), y, 0.1 + math.sin(2 * math.pi * i / n) * r * (1 - ribs * (i % 2)))) for i in range(n)]
        for y, r, ribs in ((-5.9, 0.55, 0), (-6.15, 0.56, 0), (-6.17, 0.545, 0.045), (-6.55, 0.52, 0.05), (-6.9, 0.43, 0.06), (-6.9, 0.39, 0.0), (-6.4, 0.42, 0.0), (-6.1, 0.4, 0.0))
    ]
    for a, b, colour in zip(rings, rings[1:], ("Metal", "Metal", "Soot", "Soot", "Metal", "Dark", "Dark")):
        for i in range(n):
            j = (i + 1) % n
            p._face((a[i], a[j], b[j], b[i]), colour)
    p._face(rings[-1], "Dark")
    # Port of the gun on the left shoulder
    p.box((-0.72, 2.45, 0.24), (0.1, 0.7, 0.12), "Dark")
    wing.roundel(p, 2.75, -1.25, 0.46)
    p.fittings((0, 0.7, 0.78, 0.2), (-0.4, 5.0, -0.12), (4.72, -0.75, 0.08))
    p.finish()
    tail = Wing([(0.86, -4.2, -6.35, 0.04, 0.12), (2.45, -5.55, -6.6, -0.16, 0.05), (2.78, -5.83, -6.35, -0.2, 0.035)])
    for side, name in ((1, "ElevatorRight"), (-1, "ElevatorLeft")):
        moving_tail(name, tail, side, (0.86, -5.5, 0.04), "Viper")
    # The game hides them from the last to the first as they are fired.
    for i, (x, y, z) in enumerate(((3.0, -1.0, -0.38), (-3.0, -1.0, -0.38), (4.84, -1.8, 0.08), (-4.84, -1.8, 0.08))):
        r = Part(f"Rocket{i + 1}", (x, y, z))
        homing_rocket(r, x, y, z)
        r.finish()


# ---- KAAN ----
PALETTE.update({"Falcon": "#8a97a4", "FalconFront": "#66717b", "FalconEdge": "#2f3338", "FalconPale": "#a3adb7", "FalconBelly": "#434a51", "FalconSide": "#5b646d", "Duct": "#8d949b", "Amber": "#d79a2b", "Flag": "#d01c22", "FlagWhite": "#f4f2ec", "LampFire": "#ff8a1c"})
UNDERSIDE["Falcon"] = "FalconBelly"
UNDERSIDE["FalconFront"] = "FalconBelly"
# Leans outwards, but is no underside.
PALETTE["FalconFin"] = PALETTE["Falcon"]


def intake(p, side):
    """Four-cornered intake beside the cockpit, swept back outwards. Its upper corners carry the edge of the body."""
    # Corners: above outside, above inside, below inside, below outside, as (x, y, z).
    lip = ((1.99, 4.84, 0.02), (0.87, 5.96, 0.24), (0.6, 5.82, -0.76), (1.56, 4.74, -0.78))
    back = ((2.06, 3.2, 0.02), (0.87, 3.2, 0.3), (0.6, 3.2, -0.84), (1.56, 3.2, -0.86))
    end = ((2.2, 1.6, 0.04), (0.7, 1.6, 0.2), (0.6, 1.6, -0.86), (1.55, 1.6, -0.88))
    middle = [sum(c[k] for c in lip) / 4 for k in range(3)]
    inner = [tuple(c[k] + (middle[k] - c[k]) * (0.0 if k == 1 else 0.09) - (0.02 if k == 1 else 0) for k in range(3)) for c in lip]
    deep = [(1.25 + (x - 1.25) * 0.75, 3.7, -0.3 + (z + 0.3) * 0.75) for x, _, z in back]
    # Little radius above outside, more below.
    round_off = (0.03, 0.05, 0.09, 0.16)

    def ring(corners):
        points = []
        for i, c in enumerate(corners):
            c, before, after = Vector(c), Vector(corners[i - 1]), Vector(corners[(i + 1) % 4])
            a, b = c + (before - c).normalized() * round_off[i], c + (after - c).normalized() * round_off[i]
            points += [a.lerp(c, t).lerp(c.lerp(b, t), t) for t in (0, 0.33, 0.67, 1)]
        if side < 0:
            points = [Vector((-v.x, v.y, v.z)) for v in reversed(points)]
        return [p.bm.verts.new(v) for v in points]

    rings = [ring(c) for c in (end, back, lip, inner, deep)]
    n = len(rings[0])
    # Stretch between the first two corners
    above = {3, 4} if side > 0 else {n - 5, n - 4}
    for k, (a, b) in enumerate(zip(rings, rings[1:])):
        for i in range(n):
            j = (i + 1) % n
            colour = ("FalconFront" if i in above else "FalconBelly") if k < 2 else ("FalconPale", "Duct")[k - 2]
            p.settled.add(p._face((a[j], a[i], b[i], b[j]), colour))
    p._face(rings[-1], "Dark")


class Shell:
    """The broad flat body between the wings: a low hump in the middle, one over each engine, and a sharp edge at the sides.

    Rows are (y, half width, height of the edge, of the shoulders, of the spine, engine humps, bottom, half width of the bottom).
    """

    ENGINE = 1.09

    def __init__(self, rows, steps=4):
        self.rows = [row for _, row in ease(rows, steps)]

    def at(self, y):
        for a, b in zip(self.rows, self.rows[1:]):
            if min(a[0], b[0]) <= y <= max(a[0], b[0]) and a[0] != b[0]:
                t = (y - a[0]) / (b[0] - a[0])
                return tuple(p + (q - p) * t for p, q in zip(a, b))
        return min(self.rows, key=lambda row: abs(row[0] - y))

    def top(self, x, row, lift=0.0):
        y, wide, edge, shoulder, spine, engines, _, _ = row
        far = min(1.0, abs(x) / wide)
        fade = 1 - far**6
        z = edge + (shoulder - edge) * (1 - far**2.6) + fade * ((spine - shoulder) * math.exp(-((x / 0.62) ** 2)) + engines * math.exp(-(((abs(x) - self.ENGINE) / 0.5) ** 2)))
        return Vector((x, y, z + lift))

    def below(self, side, z, y, lift=0.01):
        """On the leaning wall under the edge."""
        _, wide, edge, _, _, _, bottom, narrow = self.at(y)
        down = min(1.0, max(0.0, (edge - z) / (edge - bottom)))
        reach = math.sqrt(1 - down**4.5) ** (2 / 4.5)
        return Vector((side * (reach * (wide + (narrow - wide) * min(1.0, down * 1.6)) + lift), y, z))

    def build(self, p, upper, front, change, lower, across=30, below=18):
        rings = []
        for row in self.rows:
            y, wide, edge, _, _, _, bottom, narrow = row
            ring = [self.top(wide * math.sin(math.pi / 2 * (1 - 2 * i / across)), row) for i in range(across + 1)]
            for i in range(1, below):
                a = math.pi * i / below
                c, down = math.cos(a), math.sin(a) ** (2 / 4.5)
                x = math.copysign(abs(c) ** (2 / 4.5), c) * (wide + (narrow - wide) * min(1.0, down * 1.6))
                ring.append(Vector((-x, y, edge + (bottom - edge) * down)))
            rings.append([p.bm.verts.new(v) for v in ring])
        for a, b in zip(rings, rings[1:]):
            paint = front if b[0].co.y >= change else upper
            for i in range(len(a)):
                j = (i + 1) % len(a)
                p.settled.add(p._face((a[i], a[j], b[j], b[i]), paint if i < across else lower))
        p._face(list(reversed(rings[0])), lower)
        p._face(rings[-1], "FalconEdge")


def trim(p, wing, side, rows, colour, ups=(1, -1), lift=0.009):
    """Painted band on a wing, tailplane or fin. `rows` are (distance, y of its front, y of its back)."""
    shares = (0, 0.03, 0.12, 0.35, 0.7, 1)
    for up in ups:
        lines = [[p.bm.verts.new(wing.skin(side, far, front + (back - front) * k, up, lift)) for k in shares] for far, front, back in rows]
        for a, b in zip(lines, lines[1:]):
            for i in range(len(shares) - 1):
                p.faces_to((a[i], a[i + 1], b[i + 1], b[i]), colour, (0, 0, up) if wing.fin is None else (up, 0, 0))


def crescent_and_star(p, at, direction, r=1.0, shift=(0, 0)):
    """White, through `at`(along, across) for points around the middle, as on the flag."""
    # Crescent: between a circle and a smaller one that is moved direction the star
    r0, r1, move = 0.25, 0.2, 0.0625
    meet = math.acos((r0 * r0 - r1 * r1 + move * move) / (2 * r0 * move))
    steps = 14
    outer = [meet + (2 * math.pi - 2 * meet) * i / steps for i in range(steps + 1)]
    inner_meet = math.atan2(r0 * math.sin(meet), r0 * math.cos(meet) - move)
    inner = [inner_meet + (2 * math.pi - 2 * inner_meet) * i / steps for i in range(steps + 1)]
    ring = [((-0.25 + r0 * math.cos(o), r0 * math.sin(o)), (-0.25 + move + r1 * math.cos(q), r1 * math.sin(q))) for o, q in zip(outer, inner)]
    for i, ((o0, q0), (o1, q1)) in enumerate(zip(ring, ring[1:])):
        corners = [o0, o1, q1] if i == 0 else [o0, o1, q0] if i == steps - 1 else [o0, o1, q1, q0]
        p.faces_to([at(c[0] * r + shift[0], c[1] * r + shift[1]) for c in corners], "FlagWhite", direction)
    star = [(0.085 + math.cos(math.pi + math.pi * k / 5) * r, math.sin(math.pi + math.pi * k / 5) * r) for k in range(10) for r in ((0.125 if k % 2 == 0 else 0.048),)]
    for k in range(0, 10, 2):
        p.faces_to([at(c[0] * r + shift[0], c[1] * r + shift[1]) for c in ((0.085, 0), star[k - 1], star[k], star[(k + 1) % 10])], "FlagWhite", direction)


def turkish_flag(p, fin, z, y, height, up):
    """On one face of a fin. `z`, `y` is the middle."""
    towards = (up, 0, 0)
    # The hoist is always in front, as on every aircraft.
    at = lambda a, b, lift: p.bm.verts.new(fin.skin(1, z + b * height, y - a * height, up, lift))
    n = 5
    for i in range(n):
        for j in range(3):
            a0, a1 = (-0.75 + 1.5 * k / n for k in (i, i + 1))
            b0, b1 = (-0.5 + k / 3 for k in (j, j + 1))
            p.faces_to([at(a0, b0, 0.014), at(a1, b0, 0.014), at(a1, b1, 0.014), at(a0, b1, 0.014)], "Flag", towards)
    crescent_and_star(p, lambda a, b: at(a, b, 0.024), towards)


def white_roundel(p, wing, side, up, far, y, r):
    """The crescent and star in a ring, as the prototypes wear it."""
    at = lambda a, b: p.bm.verts.new(wing.skin(side, far + side * b * 1.0, y - a, up, 0.012))
    n = 28
    rings = [[at(math.cos(2 * math.pi * i / n) * r * k, math.sin(2 * math.pi * i / n) * r * k) for i in range(n)] for k in (1, 0.86)]
    for i in range(n):
        j = (i + 1) % n
        p.faces_to((rings[0][i], rings[0][j], rings[1][j], rings[1][i]), "FlagWhite", (0, 0, up))
    crescent_and_star(p, at, (0, 0, up), r * 1.9, (0.12 * r, 0))


def kaan():
    """Twin-engined stealth fighter: 20.1 m long, 13.4 m wide. Measured from pictures of the prototype from above, ahead and beside."""
    p = Part("Body")
    p.painted = True
    # Nose with an edge along its sides. Behind the canopy it goes on as the spine.
    nose = Hull(
        [
            (10.2, -0.04, 0.05, 0.03, 0.55, 1.8),
            (9.7, -0.2, 0.17, 0.25, 0.56, 1.7),
            (9.1, -0.36, 0.29, 0.47, 0.57, 1.6),
            (8.0, -0.59, 0.46, 0.74, 0.58, 1.5),
            (7.2, -0.7, 0.6, 0.83, 0.58, 1.5),
            (6.1, -0.79, 0.9, 0.88, 0.54, 1.55),
            (5.3, -0.84, 1.15, 0.9, 0.48, 1.65),
            (4.7, -0.86, 1.5, 0.92, 0.42, 1.8),
            (3.4, -0.86, 1.4, 0.98, 0.42, 1.8),
            (1.4, -0.84, 1.16, 0.86, 0.44, 1.8),
            (-1.0, -0.8, 0.98, 0.5, 0.44, 1.8),
        ]
    )
    p.skin(nose, "FalconFront", 32, colours=[*["FalconFin"] * 3, *["FalconFront"] * 5, "FalconFront", "Falcon"])
    glass = Hull([(7.35, 0.42, 0.57, 0.05), (6.95, 0.42, 0.98, 0.36), (6.4, 0.46, 1.36, 0.53), (5.85, 0.55, 1.6, 0.62), (5.3, 0.65, 1.66, 0.64), (4.9, 0.75, 1.6, 0.58), (4.6, 0.85, 1.5, 0.36)])
    canopy_over(p, glass, (6.35,), radius=0.03)
    # Pale rim around the glass
    for side in (1, -1):
        rim = [(7.33, 0.03, 0.02), (6.95, 0.36, 0.0), (6.4, 0.55, 0.0), (5.85, 0.65, 0.0), (5.3, 0.67, 0.0), (4.85, 0.6, 0.0)]
        p.wire([Vector((side * x, y, nose.around(nose.at(y), math.acos(min(1.0, (x / nose.at(y)[3]) ** (nose.at(y)[5] / 2)))).z + 0.02)) for y, x, _ in rim], 0.045, "FalconPale")
    p.cockpit(6.05, 0.82, 0.46, 1.9)
    # Infrared sensor ahead of the canopy, and the one below the nose
    for z, up, y, wide in ((0.45, 1, 7.72, 0.19), (-0.6, -1, 7.5, 0.24)):
        base = [(-wide, y + 0.12), (0, y + 0.24), (wide, y + 0.12), (wide * 0.9, y - 0.35), (-wide * 0.9, y - 0.35)]
        low = [p.bm.verts.new((x, at, z - up * 0.12)) for x, at in base]
        high = [p.bm.verts.new((x * 0.62, at - (0.12 if at > y else 0), z + up * 0.17)) for x, at in base]
        for i, colour in enumerate(("Amber", "Amber", "FalconEdge", "FalconFront", "FalconEdge")):
            j = (i + 1) % 5
            middle = (base[i][0] + base[j][0], base[i][1] + base[j][1] - 2 * y, 0)
            p.faces_to((low[i], low[j], high[j], high[i]), colour, middle)
        p.faces_to(high, "FalconEdge", (0, 0, up))
    rows = [
        (5.75, 0.94, 0.22, 0.34, 0.4, 0, 0.1, 0.8),
        (4.84, 1.9, 0.05, 0.5, 0.8, 0, -0.05, 1.3),
        (3.9, 2.05, 0.05, 0.62, 1.05, 0, -0.1, 1.4),
        (3.3, 2.1, 0.06, 0.66, 1.12, 0, -0.86, 1.5),
        (1.0, 2.34, 0.1, 0.72, 1.08, 0.02, -0.92, 1.55),
        (-1.5, 2.4, 0.12, 0.64, 0.98, 0.14, -0.92, 1.58),
        (-3.5, 2.36, 0.12, 0.52, 0.84, 0.25, -0.88, 1.58),
        (-5.2, 2.2, 0.1, 0.44, 0.7, 0.3, -0.76, 1.55),
        (-6.4, 2.0, 0.06, 0.42, 0.56, 0.32, -0.66, 1.5),
        (-7.05, 1.86, 0.04, 0.46, 0.5, 0.3, -0.6, 1.45),
    ]
    shell = Shell(rows)
    change = 1.0
    shell.build(p, "Falcon", "FalconFront", change, "FalconBelly")

    def on_top(x, y):
        v, spine = shell.top(x, shell.at(y), 0.016), nose.at(y)
        if y > -1 and abs(x) < spine[3]:
            v.z = max(v.z, nose.around(spine, math.acos((abs(x) / spine[3]) ** (spine[5] / 2))).z + 0.016)
        return p.bm.verts.new(v)

    patch = lambda x, y0, y1, half, colour: [p.faces_to([on_top(x - half, a), on_top(x + half, a), on_top(x + half, b), on_top(x - half, b)], colour, (0, 0, 1)) for a, b in zip([y0 + (y1 - y0) * i / 2 for i in range(3)], [y0 + (y1 - y0) * i / 2 for i in range(1, 3)])]
    # The two greys run into each other in dashes.
    noise = random.Random(20)
    for k in range(-14, 15):
        x = k * 0.155
        for y, near, colour in ((change, 1, "Falcon"), (change, -1, "FalconFront")):
            long = noise.uniform(0.35, 0.95)
            patch(x if near > 0 else x + 0.078, y, y + near * long, 0.036, colour)
            if noise.random() < 0.75:
                start = y + near * (long + 0.14)
                patch(x if near > 0 else x + 0.078, start, start + near * noise.uniform(0.15, 0.5), 0.036, colour)
    for side in (1, -1):
        intake(p, side)
        for k in range(5):
            z = -0.1 - 0.13 * k
            y = 2.2 - noise.uniform(0, 0.4)
            while y > -1.3:
                long = noise.uniform(0.25, 0.8)
                wall = lambda y, z: p.bm.verts.new(shell.below(side, z, y))
                p.faces_to([wall(y, z), wall(y - long, z), wall(y - long, z - 0.06), wall(y, z - 0.06)], "FalconSide", (side, 0, -0.3))
                y -= long + noise.uniform(0.1, 0.45)
        # Boom beside the engine that carries the tail
        p.skin(Hull([(-4.6, -0.3, 0.2, 0.36, 0.55, 2.6), (-6.2, -0.34, 0.26, 0.36, 0.55, 2.8), (-7.6, -0.22, 0.2, 0.24, 0.55, 2.8), (-8.6, -0.06, 0.1, 0.04, 0.5, 2.4)], side * 1.86, 3), "Falcon", 16)
        # Fairings below the wing, over its joint and the drives of the flaps
        p.skin(Hull([(0.0, -0.05, 0.05, 0.05), (-0.9, -0.3, 0.08, 0.24, 0.5, 2.6), (-3.6, -0.34, 0.08, 0.28, 0.5, 2.6), (-5.6, -0.12, 0.08, 0.1)], side * 2.42, 3), "FalconBelly", 14)
        for x, y in ((3.5, -4.3), (5.3, -4.0)):
            p.skin(Hull([(y + 0.7, 0.0, 0.08, 0.02), (y + 0.2, -0.1, 0.08, 0.06), (y - 0.5, -0.1, 0.08, 0.06), (y - 1.0, 0.0, 0.06, 0.02)], side * x, 2), "FalconBelly", 8)
        n = 36
        rings = [
            [p.bm.verts.new((side * 1.09 + math.cos(2 * math.pi * i / n) * r * (1 - ribs * (i % 2)), y, 0.03 + math.sin(2 * math.pi * i / n) * r * (1 - ribs * (i % 2)))) for i in range(n)]
            for y, r, ribs in ((-6.9, 0.45, 0), (-7.04, 0.53, 0), (-7.12, 0.57, 0), (-7.14, 0.55, 0.05), (-7.55, 0.545, 0.05), (-7.98, 0.48, 0.06), (-7.98, 0.44, 0.0), (-7.65, 0.46, 0.0), (-7.56, 0.42, 0.0), (-7.54, 0.3, 0.0))
        ]
        for a, b, colour in zip(rings, rings[1:], ("Metal", "Metal", "Soot", "Dark", "Dark", "Soot", "Dark", "Dark", "LampFire")):
            for i in range(n):
                j = (i + 1) % n
                p._face((a[i], a[j], b[j], b[i]), colour)
        p._face(rings[-1], "Soot")
        # Vent beside the cockpit
        p.faces_to([on_top(side * x, y) for x, y in ((1.0, 4.62), (1.12, 4.5), (1.12, 4.2), (1.0, 4.32))], "Dark", (0, 0, 1))
    # The long tail cone between the engines
    p.skin(Hull([(-4.6, -0.5, 0.7, 0.44), (-6.2, -0.38, 0.58, 0.42), (-7.2, -0.2, 0.44, 0.34), (-8.3, -0.02, 0.28, 0.18), (-8.95, 0.1, 0.16, 0.02)], 0, 3), "Falcon", 16)
    # Lamps on the back
    for y in (-1.05, -1.6):
        p._blob([(y + 0.08, shell.top(0, shell.at(y)).z, 0.02, 0.01), (y + 0.04, shell.top(0, shell.at(y)).z, 0.07, 0.05), (y - 0.04, shell.top(0, shell.at(y)).z, 0.07, 0.05), (y - 0.08, shell.top(0, shell.at(y)).z, 0.02, 0.01)], "Dark", 8)
    wing = Wing([(1.9, 0.85, -5.97, 0.1, 0.3), (6.65, -3.13, -4.82, 0.1, 0.09), (6.7, -3.3, -4.81, 0.1, 0.05)])
    flap, aileron = (0.825, 0.73), (0.73, 0.66)
    wing.build(p, "Falcon", [("Flap", 2.8, 4.74, flap, "Falcon"), ("Aileron", 4.78, 6.3, aileron, "Falcon")])
    lead = lambda w, far: w.at(far)[1]
    share = lambda far, t: lead(wing, far) + (wing.at(far)[2] - lead(wing, far)) * t
    for side in (1, -1):
        # Joints of the slats, the flaps and the ailerons
        trim(p, wing, side, [(far, lead(wing, far) - 0.45, lead(wing, far) - 0.51) for far in (2.45, 3.4, 4.4, 5.4, 6.5)], "FalconEdge")
        for start, end, (t0, t1) in ((2.8, 4.74, flap), (4.78, 6.3, aileron)):
            ends = share(start, t0), share(end, t1)
            trim(p, wing, side, [(start + (end - start) * k, ends[0] + (ends[1] - ends[0]) * k + 0.085, ends[0] + (ends[1] - ends[0]) * k + 0.025) for k in (0, 0.5, 1)], "FalconEdge")
        for far, t in ((2.74, flap[0]), (6.31, aileron[1])):
            trim(p, wing, side, [(far, share(far, t) + 0.085, wing.at(far)[2] + 0.02), (far + 0.05, share(far, t) + 0.085, wing.at(far)[2] + 0.02)], "FalconEdge")
    # Upper right and lower left
    white_roundel(p, wing, 1, 1, 4.75, -2.95, 0.46)
    white_roundel(p, wing, -1, -1, 4.75, -2.95, 0.46)
    # Fins that lean outwards and back
    for side, name in ((1, "RudderRight"), (-1, "RudderLeft")):
        lean = lambda z: side * (z - 0.3) * 0.48
        fin = Wing([(0.3, -3.75, -6.35, lean(0.3), 0.2), (2.85, -5.7, -7.9, lean(2.85), 0.07)], fin=side * 1.34)
        fin.build(p, [(0, "FalconFin"), (2.6, "Livery")], [(name, 0.85, 2.56, (0.64, 0.64), "FalconFin")])
        hinge = lambda z: fin.at(z)[1] + (fin.at(z)[2] - fin.at(z)[1]) * 0.64
        trim(p, fin, 1, [(z, hinge(z) + 0.085, hinge(z) + 0.025) for z in (0.85, 1.7, 2.56)], "FalconEdge")
        for up in (1, -1):
            turkish_flag(p, fin, 1.75, -5.45, 0.5, up)
    # Doors of the weapon bays
    for x in (0.12, 1.0):
        for side in (1, -1):
            p.box((side * x, 0.4, -0.905), (0.018, 4.4, 0.05), "Dark")
    for y in (2.6, -1.8):
        for side in (1, -1):
            p.box((side * 0.56, y, -0.9), (0.88, 0.018, 0.06), "Dark")
    # Port of the gun on the right shoulder
    p.faces_to([on_top(x, y) for x, y in ((1.3, 3.15), (1.4, 3.0), (1.4, 2.4), (1.3, 2.55))], "Dark", (0, 0, 1))
    p.fittings((0, -2.2, 0.95, 0.14), (-0.5, 8.6, -0.4), (6.7, -3.5, 0.1))
    p.finish()
    tail = Wing([(2.0, -5.3, -9.97, 0.02, 0.15), (4.9, -7.3, -9.18, 0.02, 0.06), (4.95, -7.45, -9.16, 0.02, 0.03)])
    for side, name in ((1, "ElevatorRight"), (-1, "ElevatorLeft")):
        t = Part(name, (side * 2.0, -7.3, 0.02))
        t.painted = True
        tail._strip(t, side, [s[0] for s in tail.stations], ["Falcon", "Falcon"], None)
        t.finish()


# ---- Bf 109 ----
PALETTE.update({"Dusk": "#757c7f", "Frost": "#a9bcc6"})
UNDERSIDE["Dusk"] = "Frost"
BF109_NOSE = 4.1
# How far from the middle its launch tubes hang.
BF109_TUBES = (2.55, 3.05)


def bf109_canopy(p, at):
    """Flat panes in a heavy frame: windscreen, a hood that swings to the side, and a fixed rear end."""
    glass = Part("Canopy")
    # (distance, half width at the sill, at the bend and at the top, height of sill, bend and top)
    hoops = [(3.04, 0.31, 0.25, 0.175, 0.56, 0.66, 0.715), (3.34, 0.335, 0.3, 0.2, 0.5, 0.725, 0.905), (3.74, 0.34, 0.305, 0.205, 0.5, 0.735, 0.925), (4.14, 0.335, 0.3, 0.2, 0.5, 0.73, 0.925), (4.58, 0.27, 0.2, 0.12, 0.76, 0.85, 0.9)]
    rings = [[Vector((side * w, at(d), z)) for side, w, z in ((1, sill, low), (1, bend, middle), (1, top, high), (-1, top, high), (-1, bend, middle), (-1, sill, low))] for d, sill, bend, top, low, middle, high in hoops]
    for a, b in zip(rings, rings[1:]):
        for i in range(5):
            glass._face([glass.bm.verts.new(v) for v in (a[i], a[i + 1], b[i + 1], b[i])], "Glass")
    glass.finish()

    def bar(points, r):
        for a, b in zip(points, points[1:]):
            p.cylinder(a, b, r, r, "Dusk", 4)

    for k, r in ((0, 0.026), (1, 0.038), (2, 0.024), (3, 0.036)):
        bar(rings[k], r)
    for i in range(6):
        bar([ring[i] for ring in rings], 0.032 if i in (0, 5) else 0.027)
    # Armour behind the head
    p.box((0, at(4.12), 0.72), (0.3, 0.03, 0.28), "Metal")


def bf109():
    """G-6, measured from three-view drawings: a tall narrow fuselage whose spine goes on at the height of the angular
    canopy, small wings, exhausts low on the nose and bulges over the guns."""
    p = Part("Body")
    p.painted = True
    at = lambda d: BF109_NOSE - d
    body = Hull(
        [
            (at(0.61), -0.355, 0.375, 0.365),
            (at(1.1), -0.39, 0.525, 0.395, 0.46, 2.15),
            (at(1.7), -0.425, 0.605, 0.42, 0.45, 2.3),
            (at(2.4), -0.46, 0.68, 0.44, 0.45, 2.3),
            (at(3.05), -0.47, 0.71, 0.445, 0.45, 2.25),
            (at(3.32), -0.47, 0.53, 0.445, 0.5, 2.6),
            (at(4.12), -0.39, 0.52, 0.43, 0.5, 2.6),
            (at(4.6), -0.32, 0.9, 0.42, 0.34, 1.7),
            (at(5.5), -0.205, 0.857, 0.365, 0.36, 1.75),
            (at(6.5), -0.04, 0.815, 0.29, 0.4, 1.85),
            (at(7.05), 0.06, 0.78, 0.23, 0.44, 2.0),
            (at(7.5), 0.15, 0.75, 0.175, 0.45, 2.0),
            (at(8.0), 0.26, 0.72, 0.12, 0.45, 2.0),
            (at(8.4), 0.35, 0.67, 0.05),
        ]
    )
    p.skin(body, "Dusk", 28, colours=[*["Dusk"] * 9, "Livery", *["Dusk"] * 3])
    bf109_canopy(p, at)
    p.cockpit(at(3.72), 0.5, 0.31, 0.95, sink=0.13)

    # Small wings with rounded tips, thicker than those of a Spitfire. The inner flaps close the radiators.
    wing = Wing([(0.25, 1.95, -0.26, -0.41, 0.32), (0.59, 1.925, -0.22, -0.37, 0.3), (4.32, 1.7, 0.57, 0.055, 0.13)], tip=0.62, square=2.2)
    wing.build(
        p,
        [(0, "Dusk"), (4.2, "Livery")],
        [("FlapInner", 0.62, 1.45, (0.772, 0.786), "Dusk"), ("FlapOuter", 1.45, 2.84, (0.786, 0.81), "Dusk"), ("Aileron", 2.84, 4.32, (0.81, 0.83), "Dusk")],
    )
    wing.fillet(p, "Dusk", 0.36, 0.4, thicker=0.4, back=0.25)
    wing.roundel(p, 3.35, 1.17, 0.42)
    for side in (-1, 1):
        # Slats in the leading edge, which open by themselves at low speed
        edge = lambda far, share, up: wing.skin(side, far, wing.at(far)[1] - (wing.at(far)[1] - wing.at(far)[2]) * share, up, 0.007)
        for a, b in (((2.55, 0.12), (4.3, 0.15)), ((2.55, 0.01), (2.55, 0.12)), ((4.3, 0.01), (4.3, 0.15))):
            points = [edge(a[0] + (b[0] - a[0]) * i / 6, a[1] + (b[1] - a[1]) * i / 6, 1) for i in range(7)]
            p.wire(points, 0.006, "Dark")
        # The wheels fold outwards and are half open below
        well = lambda dx, dy, side=side: wing.skin(side, 1.52 + dx, 1.36 + dy, -1, 0.012)
        draped(p, well, [(0.37, "Dark"), (0.26, "Metal"), (0.1, "Dark")], 18)
        leg = [wing.skin(side, 0.55 + 0.62 * i / 5, 1.58 - 0.17 * i / 5, -1, -0.02) for i in range(6)]
        p.wire(leg, 0.05, "Metal")
        # Shallow radiators in front of the flaps
        lean = Matrix.Rotation(side * -math.radians(6.5), 3, "Y")
        x = 1.03
        z = wing.at(x)[3] - 0.16
        shapes = [(0.93, 0.05, 0.05), (0.87, 0.14, 0.0), (0.55, 0.2, 0.0), (0.26, 0.17, 0.02)]
        for (ya, ha, za), (yb, hb, zb) in zip(shapes, shapes[1:]):
            ends = [[p.bm.verts.new(Vector((side * x, y, z + dz)) + lean @ Vector((a * 0.4, 0, b * h))) for a, b in ((-1, 0.6), (-1, -0.25), (-0.88, -0.5), (0.88, -0.5), (1, -0.25), (1, 0.6))] for y, h, dz in ((ya, ha, za), (yb, hb, zb))]
            for i in range(6):
                j = (i + 1) % 6
                p._face((ends[0][i], ends[0][j], ends[1][j], ends[1][i]), "Frost")
        p.box((side * x, 0.895, z - 0.005), (0.7, 0.03, 0.1), "Dark", lean)
        p.box((side * x, 0.27, z + 0.02), (0.7, 0.02, 0.13), "Dark", lean)
        # Launch tubes, open at both ends
        for far in BF109_TUBES:
            tube = wing.under(far, 1.1) - 0.27
            p.tube([(1.6, 0.135), (1.6, 0.155), (0.3, 0.155), (0.3, 0.135), (1.6, 0.135)], "Dusk", side * far, tube, 18, ["Dark", "Dusk", "Dark", "Dark"])
            for y in (1.3, 0.7):
                p.box((side * far, y, tube + 0.21), (0.04, 0.08, 0.16), "Metal")

        # The bulges that gave it its nickname, and the guns in front of them
        p.skin(Hull([(at(2.36), 0.36, 0.48, 0.03), (at(2.45), 0.25, 0.605, 0.13), (at(2.62), 0.2, 0.66, 0.175), (at(2.78), 0.2, 0.665, 0.175), (at(2.94), 0.26, 0.63, 0.12), (at(3.02), 0.36, 0.5, 0.03)], x=side * 0.3, steps=3), "Dusk", 16)
        p.cylinder((side * 0.14, at(1.95), 0.6), (side * 0.14, at(1.05), 0.475), 0.045, 0.035, "Dark", 8)

        on_side = lambda dy, dz, side=side: (lambda v: Vector((v.x * side, v.y, v.z)))(body.side(at(5.72) + dy, 0.3 + dz, 0.012))
        draped_insignia(p, on_side, 0.33)
        # Exhausts low on the engine, which hangs upside down, below a strip that keeps the glare away
        p.box((side * 0.385, at(1.56), -0.1), (0.05, 1.22, 0.11), "Dark", Matrix.Rotation(side * 0.045, 3, "Z"))
    exhausts(p, body, at(1.05), -0.11, 6, 0.205)

    # Oil cooler under the chin
    p.skin(Hull([(at(2.17), -0.57, -0.35, 0.2, 0.5, 3.2), (at(2.05), -0.61, -0.35, 0.21, 0.5, 3.2), (at(1.6), -0.6, -0.33, 0.215, 0.5, 3.2), (at(1.36), -0.56, -0.33, 0.2, 0.5, 3), (at(1.38), -0.535, -0.34, 0.175, 0.5, 3), (at(1.5), -0.535, -0.34, 0.17, 0.5, 3)], steps=3), "Livery", 18, ["Livery", "Livery", "Livery", "Livery", "Dark"], belly=False)
    # Air for the supercharger comes in on the left side
    p.cylinder((-0.42, at(2.45), 0.12), (-0.58, at(2.08), 0.12), 0.085, 0.125, "Dusk", 14)
    p.cylinder((-0.58, at(2.08), 0.12), (-0.59, at(1.93), 0.12), 0.125, 0.12, "Dusk", 14)
    p.cylinder((-0.59, at(1.932), 0.12), (-0.59, at(1.922), 0.12), 0.103, 0.103, "Dark", 14)

    # The tailplane sits on the fin, above the fuselage.
    tail = Wing([(0.02, at(7.6), at(8.68), 0.89, 0.1), (1.22, at(7.88), at(8.57), 0.89, 0.065)], tip=0.26, square=2.8)
    tail.build(p, "Dusk", [("Elevator", 0.1, 1.2, (0.66, 0.64), "Dusk")])
    Wing([(0.36, at(7.9), at(8.4), 0, 0.08), (0.56, at(7.365), at(8.4), 0, 0.12)], fin=0).build(p, "Dusk")
    fin = Wing([(0.56, at(7.365), at(8.98), 0, 0.12), (1.3, at(7.86), at(8.77), 0, 0.085)], tip=0.42, square=2.2, fin=0)
    fin.build(p, [(0, "Dusk"), (1.3, "Livery")], [("Rudder", 0.56, 1.3, (0.635, 0.582), "Livery")])
    # The slanted lower corner of the rudder turns with it.
    control_surface("RudderFoot", ((0, at(7.9), 0.36), (0, at(8.46), 0.36), 0.08, (1, 0, 0)), ((0, at(7.365), 0.568), (0, at(8.98), 0.568), 0.12, (1, 0, 0)), "Livery", (0.875, 0.635))

    # Tail wheel, and the ring that finds the way home
    p.cylinder((0, at(7.7), 0.22), (0, at(7.86), -0.08), 0.032, 0.026, "Steel", 6)
    p.cylinder((-0.045, at(7.92), -0.12), (0.045, at(7.92), -0.12), 0.145, 0.145, "Dark", 14)
    p.wire([Vector((math.sin(2 * math.pi * i / 12) * 0.1, at(5.3), 0.98 - math.cos(2 * math.pi * i / 12) * 0.1)) for i in range(13)], 0.012, "Dark")
    p.fittings((0, at(4.72), 0.88, 0.42), (-4.3, 1.62, 0.05), (4.88, 1.2, 0.12))
    p.finish()
    pointed_propeller("Prop", at(0.41), radius=1.5, hub=0.362, length=0.61, blades=3, tips="Dark", spiral="Ivory")
    # One rocket in each tube. The outer ones go first, and the left one of each pair.
    for i, (far, side) in enumerate((far, side) for far in BF109_TUBES for side in (1, -1)):
        x, y, z = side * far, 0.92, wing.under(far, 1.1) - 0.27
        r = Part(f"Rocket{i + 1}", (x, y, z))
        r.tube([(y - 0.55, 0.06), (y - 0.5, 0.115), (y + 0.55, 0.115), (y + 0.72, 0.1), (y + 0.92, 0.055), (y + 1.0, 0.004)], "Metal", x, z, 14, ["Dark", "Metal", "Amber", "Metal", "Dark"])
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
    "kaan": kaan,
    "spitfire": spitfire,
    "bf109": bf109,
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
