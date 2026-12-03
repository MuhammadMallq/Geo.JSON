"""Generator Vector Map Tile (MVT/.pbf) statis dari GeoJSON -> piramida tiles/{z}/{x}/{y}.pbf
Pakai: python3 generate_tiles.py [zmin] [zmax]
Dependensi: pip install mapbox-vector-tile mercantile shapely
"""
import json, math, os, sys, shutil
import mercantile
from shapely.geometry import shape, box
from shapely.ops import transform
import mapbox_vector_tile

SRC = "NavigasiPedia.geojson"      # sumber data kampus
OUT = "tiles"                      # folder piramida tile
ZMIN = int(sys.argv[1]) if len(sys.argv) > 1 else 0
ZMAX = int(sys.argv[2]) if len(sys.argv) > 2 else 20
EXTENT = 4096
BUFFER = 64                        # buffer clip (unit tile)

R = 6378137.0
def to_merc(x, y, z=None):
    xm = x * math.pi / 180 * R
    ym = math.log(math.tan(math.pi / 4 + math.radians(y) / 2)) * R
    return xm, ym

LAYER = {"Polygon": "bangunan", "LineString": "jalan", "Point": "poi"}

data = json.load(open(SRC))
feats = []
for f in data["features"]:
    g = shape(f["geometry"])
    if g.is_empty:
        continue
    layer = LAYER.get(f["geometry"]["type"])
    if not layer:
        continue
    props = {k: v for k, v in (f.get("properties") or {}).items()
             if isinstance(v, (str, int, float, bool))}
    gm = transform(to_merc, g)
    feats.append((layer, gm, props, g.bounds))

# minx.. dalam derajat lng/lat (untuk mercantile.tiles)
minx = min(b[0] for *_, b in feats); miny = min(b[1] for *_, b in feats)
maxx = max(b[2] for *_, b in feats); maxy = max(b[3] for *_, b in feats)

if os.path.exists(OUT):
    shutil.rmtree(OUT)

total = 0
for z in range(ZMIN, ZMAX + 1):
    n = 0
    for t in mercantile.tiles(minx, miny, maxx, maxy, [z]):
        xy = mercantile.xy_bounds(t)
        pad = (xy.right - xy.left) * BUFFER / EXTENT
        clip = box(xy.left - pad, xy.bottom - pad, xy.right + pad, xy.top + pad)
        layers = {}
        for layer, gm, props, _ in feats:
            if not gm.intersects(clip):
                continue
            c = gm.intersection(clip)
            if c.is_empty:
                continue
            layers.setdefault(layer, {"name": layer, "features": []})["features"].append(
                {"geometry": c, "properties": props})
        if not layers:
            continue
        pbf = mapbox_vector_tile.encode(
            list(layers.values()),
            quantize_bounds=(xy.left, xy.bottom, xy.right, xy.top),
            extents=EXTENT, y_coord_down=False)
        d = os.path.join(OUT, str(z), str(t.x))
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, f"{t.y}.pbf"), "wb") as fh:
            fh.write(pbf)
        n += 1
    total += n
    print(f"z={z:2d}  tile={n}")
print("TOTAL", total, "tile")

bounds = [minx, miny, maxx, maxy]  # derajat lng/lat (sama dengan bounds data)
center = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2, 17]
tilejson = {
    "tilejson": "2.2.0",
    "name": "VMT Kampus ULBI - 714240062",
    "scheme": "xyz",
    "format": "pbf",
    "minzoom": ZMIN, "maxzoom": ZMAX,
    "bounds": bounds, "center": center,
    "tiles": ["https://muhammadmallq.github.io/Geo.JSON/tiles/{z}/{x}/{y}.pbf"],
    "vector_layers": [
        {"id": "bangunan", "fields": {"Gedung": "String", "nama": "String", "kategori": "String", "fill": "String", "deskripsi": "String"}},
        {"id": "jalan", "fields": {"nama": "String", "tipe": "String", "kategori": "String"}},
        {"id": "poi", "fields": {"Gedung": "String"}},
    ],
}
json.dump(tilejson, open("tiles.json", "w"), indent=2, ensure_ascii=False)
print("bounds", bounds)
