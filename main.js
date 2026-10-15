import { getJSON } from "https://cdn.jsdelivr.net/gh/jscroot/lib@0.2.8/api.min.js";
import { onClick, getValue, setValue, setInner } from "https://cdn.jsdelivr.net/gh/jscroot/lib@0.2.8/element.min.js";

// ==========================================
// 1. INISIALISASI PETA LEAFLET
// ==========================================
const map = L.map('map', {
  zoomControl: false
}).setView([-6.8732, 107.5758], 18);

// Pindahkan kontrol zoom ke pojok kanan atas agar tidak tertutup panel
L.control.zoom({ position: 'topright' }).addTo(map);

// Layer Peta Dasar: Standard OpenStreetMap & CartoDB Voyager
const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 20,
  attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors'
}).addTo(map);

const voyagerLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
  maxZoom: 20,
  attribution: '© <a href="https://carto.com/">CARTO</a>'
});

L.control.layers({
  "Peta Standar (OSM)": osmLayer,
  "Peta Terang (Voyager)": voyagerLayer
}, null, { position: 'topright' }).addTo(map);

// ==========================================
// 2. STATE DATA APLIKASI
// ==========================================
const dataGedung = {};
const roadNodes = [];
const roadEdges = [];
const buildingNearestNode = {};

let layerRuteAktif = null;
let markerAwal = null;
let markerTujuan = null;
let layerGeoJSONUtama = null;

// ==========================================
// 3. FUNGSI GEOMETRI & PENGHITUNGAN JARAK
// ==========================================

// Menghitung jarak haversine dalam meter antara dua titik [lat, lng]
function hitungJarakMeter(p1, p2) {
  const R = 6371000; // Radius bumi dalam meter
  const rad = Math.PI / 180;
  const dLat = (p2[0] - p1[0]) * rad;
  const dLng = (p2[1] - p1[1]) * rad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(p1[0] * rad) * Math.cos(p2[0] * rad) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Menghitung Centroid Polygon Gedung
function hitungCentroid(coordinates) {
  const ring = coordinates[0];
  let latSum = 0, lngSum = 0;
  const count = (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1])
    ? ring.length - 1
    : ring.length;

  for (let i = 0; i < count; i++) {
    lngSum += ring[i][0]; // Longitude
    latSum += ring[i][1]; // Latitude
  }
  return [latSum / count, lngSum / count];
}

// ==========================================
// 4. MEMBANGUN GRAPH JARINGAN JALAN KAMPUS
// ==========================================

// Cluster / Snap titik koordinat jalan yang berdekatan (toleransi 14 meter)
function cariAtauBuatNodeJalan(latLng) {
  for (let i = 0; i < roadNodes.length; i++) {
    if (hitungJarakMeter(roadNodes[i], latLng) <= 14) {
      return i;
    }
  }
  roadNodes.push(latLng);
  roadEdges.push([]);
  return roadNodes.length - 1;
}

// Menambahkan edge dua arah (undirected) pada graph jalan
function tambahEdgeJalan(u, v, weight) {
  if (u === v) return;
  // Cek apakah edge sudah ada
  const sudahAdaU = roadEdges[u].some(edge => edge.to === v);
  if (!sudahAdaU) {
    roadEdges[u].push({ to: v, weight: weight });
  }
  const sudahAdaV = roadEdges[v].some(edge => edge.to === u);
  if (!sudahAdaV) {
    roadEdges[v].push({ to: u, weight: weight });
  }
}

// Algoritma Dijkstra untuk Mencari Rute Terpendek di Polyline Jalan
function cariRuteDijkstra(startNode, targetNode) {
  const totalNodes = roadNodes.length;
  const dist = new Array(totalNodes).fill(Infinity);
  const prev = new Array(totalNodes).fill(null);
  const visited = new Array(totalNodes).fill(false);

  dist[startNode] = 0;

  for (let i = 0; i < totalNodes; i++) {
    let u = -1;
    let minDist = Infinity;
    for (let j = 0; j < totalNodes; j++) {
      if (!visited[j] && dist[j] < minDist) {
        minDist = dist[j];
        u = j;
      }
    }

    if (u === -1 || dist[u] === Infinity || u === targetNode) break;
    visited[u] = true;

    for (const edge of roadEdges[u]) {
      const alt = dist[u] + edge.weight;
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt;
        prev[edge.to] = u;
      }
    }
  }

  if (dist[targetNode] === Infinity) {
    return null; // Rute tidak terhubung
  }

  // Rekonstruksi urutan node jalur
  const pathNodes = [];
  let curr = targetNode;
  while (curr !== null) {
    pathNodes.unshift(curr);
    curr = prev[curr];
  }

  return {
    pathNodes: pathNodes,
    totalDistance: dist[targetNode]
  };
}

// ==========================================
// 5. MEMUAT DATA GEOJSON DENGAN CROOTJS
// ==========================================
const namaFileGeoJSONUtama = "./geo.json";
const namaFileGeoJSONCadangan = "./geo.json";

function prosesDataGeoJSON(geoData) {
  if (!geoData || !geoData.features || geoData.features.length === 0) {
    setInner("info-box", "❌ Gagal memuat GeoJSON! Data tidak valid atau kosong.");
    return;
  }

  // 1. Ekstrak Semua Fitur LineString (Jaringan Jalan) ke Graph
  geoData.features.forEach(feature => {
    if (feature.geometry && feature.geometry.type === "LineString") {
      const coords = feature.geometry.coordinates;
      for (let i = 0; i < coords.length - 1; i++) {
        const p1 = [coords[i][1], coords[i][0]];       // [lat, lng]
        const p2 = [coords[i + 1][1], coords[i + 1][0]]; // [lat, lng]
        const nodeA = cariAtauBuatNodeJalan(p1);
        const nodeB = cariAtauBuatNodeJalan(p2);
        const distance = hitungJarakMeter(roadNodes[nodeA], roadNodes[nodeB]);
        tambahEdgeJalan(nodeA, nodeB, distance);
      }
    }
  });

  // 2. Render Poligon & Garis Jalan ke Peta Leaflet
  layerGeoJSONUtama = L.geoJSON(geoData, {
    style: (feature) => {
      if (feature.geometry.type === "LineString") {
        return {
          color: '#64748b',
          weight: 4,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round'
        };
      }
      return {
        fillColor: (feature.properties && feature.properties.fill) ? feature.properties.fill : '#3b82f6',
        weight: 1.5,
        opacity: 0.9,
        color: '#0f172a',
        fillOpacity: 0.65
      };
    },
    onEachFeature: (feature, layer) => {
      // Penanganan LineString (Jalan Kampus)
      if (feature.geometry.type === "LineString") {
        const namaJalan = feature.properties ? (feature.properties.nama || "Jalur Kampus") : "Jalur Kampus";
        layer.bindTooltip(`🛣️ ${namaJalan}`, { sticky: true, className: 'leaflet-custom-tooltip' });
        return;
      }

      // Penanganan Polygon (Gedung & Fasilitas)
      if (feature.geometry.type === "Polygon") {
        const props = feature.properties || {};
        const namaGedung = props.Gedung || props.nama;

        if (namaGedung) {
          const centroid = hitungCentroid(feature.geometry.coordinates);
          dataGedung[namaGedung] = {
            centroid: centroid,
            properties: props,
            layer: layer
          };

          // Popup Interaktif dengan Tombol Pilih
          const kategori = props.kategori || "Fasilitas Kampus";
          const deskripsi = props.deskripsi || "Gedung dan sarana lingkungan kampus.";

          const popupContent = `
            <div class="popup-card">
              <div class="popup-title">${namaGedung}</div>
              <span class="popup-badge">${kategori}</span>
              <div class="popup-desc">${deskripsi}</div>
              <div class="popup-actions">
                <button onclick="window.pilihDariPeta('awal', '${namaGedung}')" class="btn-popup btn-set-start">
                  🚩 Titik Berangkat
                </button>
                <button onclick="window.pilihDariPeta('tujuan', '${namaGedung}')" class="btn-popup btn-set-target">
                  🏁 Titik Tujuan
                </button>
              </div>
            </div>
          `;
          layer.bindPopup(popupContent);

          // Efek visual saat kursor hover di atas gedung
          layer.on({
            mouseover: () => {
              layer.setStyle({ fillOpacity: 0.85, weight: 2.5, color: '#38bdf8' });
            },
            mouseout: () => {
              layer.setStyle({ fillOpacity: 0.65, weight: 1.5, color: '#0f172a' });
            }
          });
        }
      }
    }
  }).addTo(map);

  // 3. Hubungkan Setiap Gedung ke Node Jalan Terdekat
  Object.keys(dataGedung).forEach(nama => {
    const centroid = dataGedung[nama].centroid;
    let minJarak = Infinity;
    let bestNode = -1;

    for (let i = 0; i < roadNodes.length; i++) {
      const d = hitungJarakMeter(centroid, roadNodes[i]);
      if (d < minJarak) {
        minJarak = d;
        bestNode = i;
      }
    }

    if (bestNode !== -1) {
      buildingNearestNode[nama] = {
        nodeIndex: bestNode,
        connectorDistance: minJarak
      };
    }
  });

  // 4. Populasi Dropdown Titik Berangkat & Titik Tujuan
  const daftarGedung = Object.keys(dataGedung).sort();
  if (daftarGedung.length > 0) {
    populasiDropdown(daftarGedung);
    setInner("info-box", `
      <div style="font-size: 0.82rem; color: #f8fafc;">
        ✅ Siap menavigasi <b>${daftarGedung.length} gedung</b> via polyline jalan.
        <div style="font-size: 0.75rem; color: #94a3b8; margin-top: 4px;">
          Pilih lokasi dari dropdown atau klik langsung bangunan di peta.
        </div>
      </div>
    `);

    // Auto fit peta ke seluruh area fitur kampus
    if (layerGeoJSONUtama.getBounds().isValid()) {
      map.fitBounds(layerGeoJSONUtama.getBounds(), { padding: [30, 30] });
    }
  } else {
    setInner("info-box", "⚠️ Tidak ada data gedung yang dapat dimuat.");
  }
}

// Muat GeoJSON menggunakan CrootJS getJSON
getJSON(namaFileGeoJSONUtama, (resUtama) => {
  const geoDataUtama = (resUtama && resUtama.data) ? resUtama.data : resUtama;
  if (geoDataUtama && geoDataUtama.features && geoDataUtama.features.length > 0) {
    prosesDataGeoJSON(geoDataUtama);
  } else {
    console.warn("Mencoba fallback ke", namaFileGeoJSONCadangan);
    getJSON(namaFileGeoJSONCadangan, (resCadangan) => {
      const geoDataCadangan = (resCadangan && resCadangan.data) ? resCadangan.data : resCadangan;
      prosesDataGeoJSON(geoDataCadangan);
    });
  }
});

// ==========================================
// 6. POPULASI OPSI DROPDOWN
// ==========================================
function populasiDropdown(daftarGedung) {
  const selectAwal = document.getElementById("titikAwal");
  const selectTujuan = document.getElementById("titikTujuan");

  selectAwal.innerHTML = '<option value="">-- Pilih Titik Berangkat --</option>';
  selectTujuan.innerHTML = '<option value="">-- Pilih Titik Tujuan --</option>';

  daftarGedung.forEach(gedung => {
    const optAwal = document.createElement("option");
    optAwal.value = gedung;
    optAwal.textContent = gedung;
    selectAwal.appendChild(optAwal);

    const optTujuan = document.createElement("option");
    optTujuan.value = gedung;
    optTujuan.textContent = gedung;
    selectTujuan.appendChild(optTujuan);
  });
}

// Global handler saat tombol popup di peta diklik
window.pilihDariPeta = function(jenis, namaGedung) {
  if (jenis === 'awal') {
    setValue("titikAwal", namaGedung);
    setInner("info-box", `🚩 Titik berangkat dipilih: <b>${namaGedung}</b>. Pilih titik tujuan.`);
  } else if (jenis === 'tujuan') {
    setValue("titikTujuan", namaGedung);
    setInner("info-box", `🏁 Titik tujuan dipilih: <b>${namaGedung}</b>. Tekan "Tampilkan Rute".`);
  }
  map.closePopup();
};

// ==========================================
// 7. HANDLING TOMBOL & AKSI DENGAN CROOTJS
// ==========================================

// Tombol Tampilkan Rute
onClick("btnCariRute", () => {
  const awal = getValue("titikAwal");
  const tujuan = getValue("titikTujuan");

  if (!awal || !tujuan) {
    setInner("info-box", `<span style="color: #f87171;">⚠️ Silakan pilih titik berangkat dan titik tujuan terlebih dahulu!</span>`);
    return;
  }

  if (awal === tujuan) {
    setInner("info-box", `<span style="color: #f87171;">⚠️ Titik berangkat dan tujuan tidak boleh sama!</span>`);
    return;
  }

  const gedungAwal = dataGedung[awal];
  const gedungTujuan = dataGedung[tujuan];
  const roadConnAwal = buildingNearestNode[awal];
  const roadConnTujuan = buildingNearestNode[tujuan];

  if (!gedungAwal || !gedungTujuan || !roadConnAwal || !roadConnTujuan) {
    setInner("info-box", `<span style="color: #f87171;">⚠️ Koordinat atau jalur jalan untuk lokasi tidak ditemukan.</span>`);
    return;
  }

  // Jalankan Algoritma Dijkstra di Jaringan Polyline Jalan
  const hasilRute = cariRuteDijkstra(roadConnAwal.nodeIndex, roadConnTujuan.nodeIndex);

  // Bersihkan Rute & Marker yang sedang aktif sebelumnya
  if (layerRuteAktif) map.removeLayer(layerRuteAktif);
  if (markerAwal) map.removeLayer(markerAwal);
  if (markerTujuan) map.removeLayer(markerTujuan);

  let latLngsRute = [];
  let totalJarakMeter = 0;

  if (hasilRute && hasilRute.pathNodes.length > 0) {
    // 1. Dari Titik Berangkat -> Node Jalan Terdekat
    latLngsRute.push(gedungAwal.centroid);

    // 2. Jalur Sepanjang Polyline Jalan Kampus
    hasilRute.pathNodes.forEach(nodeId => {
      latLngsRute.push(roadNodes[nodeId]);
    });

    // 3. Dari Node Jalan Terakhir -> Titik Tujuan
    latLngsRute.push(gedungTujuan.centroid);

    totalJarakMeter = roadConnAwal.connectorDistance + hasilRute.totalDistance + roadConnTujuan.connectorDistance;
  } else {
    // Fallback rute langsung jika segmen jalan terisolir
    latLngsRute = [gedungAwal.centroid, gedungTujuan.centroid];
    totalJarakMeter = hitungJarakMeter(gedungAwal.centroid, gedungTujuan.centroid);
  }

  // Visualisasi Rute Polyline dengan Efek Glow & Casing
  const polylineCasing = L.polyline(latLngsRute, {
    color: '#1e3a8a',
    weight: 8,
    opacity: 0.5,
    lineCap: 'round',
    lineJoin: 'round'
  });

  const polylineInti = L.polyline(latLngsRute, {
    color: '#2563eb',
    weight: 5,
    opacity: 0.95,
    lineCap: 'round',
    lineJoin: 'round'
  });

  const polylineDashed = L.polyline(latLngsRute, {
    color: '#93c5fd',
    weight: 2,
    dashArray: '6, 8',
    opacity: 1
  });

  layerRuteAktif = L.layerGroup([polylineCasing, polylineInti, polylineDashed]).addTo(map);

  // Marker Titik Berangkat (Hijau)
  markerAwal = L.circleMarker(gedungAwal.centroid, {
    radius: 9,
    fillColor: '#10b981',
    color: '#ffffff',
    weight: 3,
    fillOpacity: 1
  }).addTo(map).bindPopup(`<b>🚩 Berangkat:</b><br>${awal}`).openPopup();

  // Marker Titik Tujuan (Merah)
  markerTujuan = L.circleMarker(gedungTujuan.centroid, {
    radius: 9,
    fillColor: '#ef4444',
    color: '#ffffff',
    weight: 3,
    fillOpacity: 1
  }).addTo(map).bindPopup(`<b>🏁 Tujuan:</b><br>${tujuan}`);

  // Auto zoom dan fokus menampilkan rute secara utuh
  map.fitBounds(polylineInti.getBounds(), {
    padding: [80, 80],
    maxZoom: 19
  });

  // Format Jarak dan Estimasi Waktu Berjalan Kaki (~75 m/menit atau 4.5 km/jam)
  const jarakFormat = (totalJarakMeter >= 1000)
    ? `${(totalJarakMeter / 1000).toFixed(2)} km`
    : `${Math.round(totalJarakMeter)} meter`;
  const estimasiMenit = Math.max(1, Math.round(totalJarakMeter / 75));

  setInner("info-box", `
    <div style="color: #ffffff; font-weight: 600; margin-bottom: 6px;">
      📍 Rute: <b>${awal}</b> ➔ <b>${tujuan}</b>
    </div>
    <div class="route-metrics">
      <div class="metric-card">
        <div class="metric-title">Jarak Tempuh</div>
        <div class="metric-value">${jarakFormat}</div>
      </div>
      <div class="metric-card">
        <div class="metric-title">Waktu Jalan Kaki</div>
        <div class="metric-value">~${estimasiMenit} Menit</div>
      </div>
    </div>
    <div style="margin-top: 8px; font-size: 0.72rem; color: #94a3b8; display: flex; align-items: center; gap: 4px;">
      <span>✓</span> Rute berhasil dihitung melalui polyline jaringan jalan kampus.
    </div>
  `);
});

// Tombol Tukar Titik Berangkat dan Tujuan (Swap)
onClick("btnSwap", () => {
  const awal = getValue("titikAwal");
  const tujuan = getValue("titikTujuan");

  if (!awal && !tujuan) return;

  setValue("titikAwal", tujuan);
  setValue("titikTujuan", awal);

  // Jika kedua titik sudah terisi, otomatis perbarui rute
  if (awal && tujuan && awal !== tujuan) {
    document.getElementById("btnCariRute").click();
  }
});

// Tombol Reset Rute
onClick("btnReset", () => {
  if (layerRuteAktif) map.removeLayer(layerRuteAktif);
  if (markerAwal) map.removeLayer(markerAwal);
  if (markerTujuan) map.removeLayer(markerTujuan);
  layerRuteAktif = null;
  markerAwal = null;
  markerTujuan = null;

  setValue("titikAwal", "");
  setValue("titikTujuan", "");

  setInner("info-box", `
    <span style="color: #94a3b8;">
      Rute telah direset. Silakan pilih kembali titik berangkat dan titik tujuan.
    </span>
  `);

  if (layerGeoJSONUtama && layerGeoJSONUtama.getBounds().isValid()) {
    map.fitBounds(layerGeoJSONUtama.getBounds(), { padding: [30, 30] });
  }
});