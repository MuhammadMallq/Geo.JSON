# Sistem-Informasi-Geografis: Navigasi Rute Kampus


## Vector Map Tile (VMT)

Server VMT statis di GitHub Pages, piramida `tiles/{z}/{x}/{y}.pbf` (z = 0–20) dari `NavigasiPedia.geojson`.

- TileJSON : https://muhammadmallq.github.io/Geo.JSON/tiles.json
- Tile     : https://muhammadmallq.github.io/Geo.JSON/tiles/{z}/{x}/{y}.pbf
- Viewer   : https://muhammadmallq.github.io/Geo.JSON/vmt.html
- Generate : `pip install mapbox-vector-tile mercantile shapely && python3 generate_vector_tiles.py 0 20`
- Uji curl : `./test_curl.sh https://muhammadmallq.github.io/Geo.JSON`
