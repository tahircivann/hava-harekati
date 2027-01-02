"""Turns what render.mjs took into the small pictures of the menu: src/presentation/menu/art."""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SOURCE = Path(sys.argv[1])
TARGET = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).parents[2] / "src/presentation/menu/art"
WORLD = 8000  # metres from edge to edge
SIZE = 1000  # pixels of a map
LAND = ["#5f8a4a", "#7f9a55", "#b39a6a", "#9a8474", "#f4f4f2"]
TUFF = ["#b3a06c", "#cbab7c", "#d2a780", "#c48d6c", "#b98468", "#b3826a", "#c9b5a6", "#f4f4f2", "#ffffff"]  # Cappadocia
SHALLOW, DEEP, RUNWAY, HOUSE = "#1d5f86", "#123f63", "#0c2230", (217, 138, 98, 170)
SPIRE, BALLOONS = (74, 52, 40, 235), ["#ff6a4d", "#ffc53d", "#fbf7ee"]


def colour(code: str) -> np.ndarray:
    return np.array([int(code[i : i + 2], 16) for i in (1, 3, 5)], "f4")


def save(picture: Image.Image, name: str, width: int, quality: int) -> None:
    if picture.width > width:
        picture = picture.resize((width, round(picture.height * width / picture.width)), Image.LANCZOS)
    picture.save(TARGET / f"{name}.webp", quality=quality, method=6)


def aircraft(path: Path) -> None:
    picture = Image.open(path)
    picture = picture.crop(picture.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox())
    save(picture, path.stem, 1500 if path.stem.startswith("hero") else 320, 84)


def relief(name: str, place: dict) -> None:
    """A map from above, lit from the north-west as on paper."""
    points = place["points"]
    ground = np.array(place["heights"], "f4").reshape(points, points)
    height = np.asarray(Image.fromarray(ground).resize((SIZE, SIZE), Image.BICUBIC))
    metres = WORLD / SIZE
    steep = 0.8 if name == "kackar" else 1.6
    south, east = np.gradient(height, metres)
    up = 1 / np.sqrt((east * steep) ** 2 + (south * steep) ** 2 + 1)
    light = np.clip(((east + south) * steep * 0.55 * up + up * 0.63) / 0.63, 0.25, 1.6)[..., None]

    shades = np.array([colour(code) for code in (TUFF if name == "kapadokya" else LAND)])
    step = np.clip(height / max(120, 640 if name == "kapadokya" else np.percentile(height, 99.5)), 0, 1)[..., None] * (len(shades) - 1)
    lower = np.clip(step.astype(int), 0, len(shades) - 2)
    land = shades[lower[..., 0]] * (1 - step + lower) + shades[lower[..., 0] + 1] * (step - lower)
    land = land * (0.2 + 0.8 * light)
    depth = np.clip(-height / 40, 0, 1)[..., None]
    water = colour(SHALLOW) * (1 - depth) + colour(DEEP) * depth
    shore = np.clip(height / 2 + 0.5, 0, 1)[..., None]

    picture = Image.fromarray(np.clip(water * (1 - shore) + land * shore, 0, 255).astype("u1"))
    draw = ImageDraw.Draw(picture, "RGBA")
    at = lambda metre: (metre / WORLD + 0.5) * SIZE
    for x, z, width in place["buildings"]:
        half = max(1.2, width / metres / 2)
        draw.rectangle([at(x) - half, at(z) - half, at(x) + half, at(z) + half], fill=HOUSE)
    for x, z, radius in place["spires"]:
        half = max(1.6, radius / metres)
        draw.ellipse([at(x) - half, at(z) - half, at(x) + half, at(z) + half], fill=SPIRE)
    for i, (x, z) in enumerate(place["balloons"]):
        draw.ellipse([at(x) - 5, at(z) - 5, at(x) + 5, at(z) + 5], fill=BALLOONS[i % 3], outline=RUNWAY)
    x, z, yaw = place["runway"]
    along, across = np.cos(yaw) * 300, np.sin(yaw) * 300
    draw.line([at(x + across), at(z + along), at(x - across), at(z - along)], fill=RUNWAY, width=7)
    save(picture, f"map-{name}", SIZE, 80)
    save(picture, f"thumb-{name}", 168, 80)


TARGET.mkdir(parents=True, exist_ok=True)
for path in sorted(SOURCE.glob("*.png")):
    aircraft(path)
for name, place in json.loads((SOURCE / "maps.json").read_text()).items():
    relief(name, place)
