// ═══════════════════════════════════════════════════════════════════════════
//  SafeRoute — app.js
//  Complete frontend logic:
//  Leaflet map, A* pathfinding, Nominatim geocoding,
//  OpenWeather API, Gemini AI, danger reports, route drawing
// ═══════════════════════════════════════════════════════════════════════════

// ── API KEYS (replace with your own) ───────────────────────────────────────
const GEMINI_API_KEY     = "Your_API_KEY";       // https://aistudio.google.com
const OPENWEATHER_API_KEY = "YOUR_OPENWEATHER_API_KEY"; // https://openweathermap.org/api

// ── GRID CONFIG ─────────────────────────────────────────────────────────────
const GRID_COLS = 40;
const GRID_ROWS = 40;
const GRID_DEG  = 0.005; // ~500m per cell

// ── STATE ────────────────────────────────────────────────────────────────────
let map, routeLayer, markerLayer, heatLayer, gridLayer;
let dangerReports  = [];
let startLatLng    = null;
let endLatLng      = null;
let pickMode       = null; // 'start' | 'end' | 'danger'
let cityCenter     = null;
let weatherData    = null;
let weatherRisk    = 0;
let currentRoute   = null;
let userName       = '';
let cityName       = '';

// ── INIT ─────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  initCanvas();
  startClock();
  document.getElementById('inp-city').addEventListener('keydown', e => {
    if (e.key === 'Enter') launchApp();
  });
  document.getElementById('inp-name').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('inp-city').focus();
  });
});

// ── ANIMATED CANVAS BACKGROUND ───────────────────────────────────────────────
function initCanvas() {
  const canvas = document.getElementById('bg-canvas');
  const ctx    = canvas.getContext('2d');
  let particles = [];

  function resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  // Generate particles
  for (let i = 0; i < 120; i++) {
    particles.push({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      vx: (Math.random() - 0.5) * 0.4,
      vy: (Math.random() - 0.5) * 0.4,
      r: Math.random() * 1.5 + 0.3,
      alpha: Math.random() * 0.5 + 0.1,
    });
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw connections
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < 120) {
          ctx.beginPath();
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.strokeStyle = `rgba(0,180,255,${0.06 * (1 - dist/120)})`;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }
    }

    // Draw particles
    particles.forEach(p => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(0,212,255,${p.alpha})`;
      ctx.fill();

      // Move
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0 || p.x > canvas.width)  p.vx *= -1;
      if (p.y < 0 || p.y > canvas.height) p.vy *= -1;
    });

    requestAnimationFrame(draw);
  }
  draw();
}

// ── CLOCK ────────────────────────────────────────────────────────────────────
function startClock() {
  function tick() {
    const now = new Date();
    const t = now.toUTCString().slice(17, 25) + ' UTC';
    const el = document.getElementById('hdr-time');
    if (el) el.innerHTML = `<span style="color:var(--dim)">TIME:</span> <span style="color:var(--primary)">${t}</span>`;
  }
  tick();
  setInterval(tick, 1000);
}

// ── LAUNCH APP ────────────────────────────────────────────────────────────────
async function launchApp() {
  userName = document.getElementById('inp-name').value.trim();
  cityName = document.getElementById('inp-city').value.trim();

  if (!userName) { showToast('⚠ Enter your name'); return; }
  if (!cityName)  { showToast('⚠ Enter a city name'); return; }

  showLoading('GEOCODING LOCATION...');

  try {
    // Geocode the city
    const coords = await geocodeCity(cityName);
    if (!coords) { hideLoading(); showToast('❌ City not found. Try again.'); return; }

    cityCenter = coords;

    // Hide landing, show app
    document.getElementById('landing').classList.add('hide');
    setTimeout(() => {
      document.getElementById('landing').style.display = 'none';
      document.getElementById('app').classList.add('visible');
      initMap(coords);
    }, 800);

    // Update header
    document.getElementById('user-badge').textContent = `OPERATOR: ${userName.toUpperCase()}`;
    document.getElementById('city-badge').textContent  = `LOC: ${cityName.toUpperCase()}`;

    // Fetch weather
    fetchWeather(cityName, coords);

    hideLoading();
    showToast(`✅ Location locked: ${cityName}`);

  } catch(err) {
    hideLoading();
    showToast('❌ Error: ' + err.message);
  }
}

// ── GEOCODING (Nominatim) ─────────────────────────────────────────────────────
async function geocodeCity(city) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&limit=1`;
  const res  = await fetch(url, { headers: { 'Accept-Language': 'en', 'User-Agent': 'SafeRoute-App/1.0' } });
  const data = await res.json();
  if (!data || data.length === 0) return null;
  return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon), name: data[0].display_name };
}

// ── MAP INIT ──────────────────────────────────────────────────────────────────
function initMap(coords) {
  map = L.map('map', {
    center: [coords.lat, coords.lng],
    zoom: 13,
    zoomControl: true,
    attributionControl: false,
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
  }).addTo(map);

  // Fly-to animation
  map.flyTo([coords.lat, coords.lng], 13, { duration: 2.5 });

  // Layer groups
  gridLayer   = L.layerGroup().addTo(map);
  heatLayer   = L.layerGroup().addTo(map);
  markerLayer = L.layerGroup().addTo(map);
  routeLayer  = L.layerGroup().addTo(map);

  // Map events
  map.on('click', onMapClick);
  map.on('mousemove', e => {
    document.getElementById('c-lat').textContent  = e.latlng.lat.toFixed(5);
    document.getElementById('c-lng').textContent  = e.latlng.lng.toFixed(5);
    document.getElementById('c-zoom').textContent = map.getZoom();
    const g = latLngToGrid(e.latlng.lat, e.latlng.lng);
    document.getElementById('c-grid').textContent = `${g.col},${g.row}`;
  });

  // Add some random demo shelters
  addShelters(coords);
}

// ── WEATHER (OpenWeather) ─────────────────────────────────────────────────────
async function fetchWeather(city, coords) {
  try {
    let url, data;

    if (OPENWEATHER_API_KEY && OPENWEATHER_API_KEY !== 'YOUR_OPENWEATHER_API_KEY') {
      url  = `https://api.openweathermap.org/data/2.5/weather?lat=${coords.lat}&lon=${coords.lng}&appid=${OPENWEATHER_API_KEY}&units=metric`;
      const res = await fetch(url);
      data = await res.json();
      weatherData = {
        temp:        Math.round(data.main?.temp ?? 20),
        feels:       Math.round(data.main?.feels_like ?? 20),
        humidity:    data.main?.humidity ?? 50,
        wind:        (data.wind?.speed ?? 3).toFixed(1),
        visibility:  ((data.visibility ?? 10000) / 1000).toFixed(1),
        rain:        data.rain?.['1h'] ?? 0,
        desc:        data.weather?.[0]?.description ?? 'clear sky',
        icon:        getWeatherIcon(data.weather?.[0]?.main ?? 'Clear'),
        condition:   data.weather?.[0]?.main ?? 'Clear',
      };
    } else {
      // Demo weather data when no API key
      weatherData = {
        temp: 24, feels: 22, humidity: 58, wind: '3.2',
        visibility: '8.5', rain: 0, desc: 'partly cloudy',
        icon: '⛅', condition: 'Clouds',
      };
    }

    weatherRisk = calcWeatherRisk(weatherData);
    renderWeather();

  } catch(err) {
    console.warn('Weather fetch failed:', err);
    weatherData = { temp: '?', wind: '?', visibility: '?', rain: 0, desc: 'unavailable', icon: '❓', condition: 'Unknown' };
    renderWeather();
  }
}

function getWeatherIcon(condition) {
  const map = {
    'Clear': '☀️', 'Clouds': '⛅', 'Rain': '🌧️', 'Drizzle': '🌦️',
    'Thunderstorm': '⛈️', 'Snow': '❄️', 'Mist': '🌫️', 'Fog': '🌫️',
    'Haze': '🌫️', 'Smoke': '💨', 'Dust': '💨', 'Tornado': '🌪️',
  };
  return map[condition] || '🌡️';
}

function calcWeatherRisk(w) {
  let risk = 0;
  if (w.rain > 5)           risk += 3;
  else if (w.rain > 1)      risk += 1.5;
  if (parseFloat(w.wind) > 15)        risk += 2;
  else if (parseFloat(w.wind) > 8)    risk += 1;
  if (parseFloat(w.visibility) < 2)   risk += 3;
  else if (parseFloat(w.visibility) < 5) risk += 1.5;
  return Math.min(risk, 8);
}

function renderWeather() {
  if (!weatherData) return;
  const level = weatherRisk >= 4 ? 'high' : weatherRisk >= 2 ? 'medium' : 'low';
  const riskText = { low: '✓ WEATHER CLEAR — MINIMAL RISK', medium: '⚠ MODERATE WEATHER RISK', high: '⛔ HIGH WEATHER RISK — ROUTE AFFECTED' };

  document.getElementById('weather-content').innerHTML = `
    <div class="weather-main">
      <div class="weather-icon">${weatherData.icon}</div>
      <div>
        <div class="weather-temp">${weatherData.temp}°C</div>
        <div class="weather-desc">${weatherData.desc}</div>
      </div>
    </div>
    <div class="weather-grid">
      <div class="weather-item"><div class="wi-label">WIND</div><div class="wi-val">${weatherData.wind} m/s</div></div>
      <div class="weather-item"><div class="wi-label">HUMIDITY</div><div class="wi-val">${weatherData.humidity}%</div></div>
      <div class="weather-item"><div class="wi-label">VISIBILITY</div><div class="wi-val">${weatherData.visibility} km</div></div>
      <div class="weather-item"><div class="wi-label">RAIN</div><div class="wi-val">${weatherData.rain} mm/h</div></div>
    </div>
    <div class="weather-risk ${level}">${riskText[level]}</div>
    <div style="font-family:'Share Tech Mono',monospace;font-size:9px;color:var(--dim);margin-top:6px">
      WEATHER RISK FACTOR: +${weatherRisk.toFixed(1)} applied to route
    </div>
  `;
}

// ── MAP CLICK ─────────────────────────────────────────────────────────────────
function onMapClick(e) {
  const lat = e.latlng.lat, lng = e.latlng.lng;

  if (pickMode === 'start') {
    startLatLng = { lat, lng };
    document.getElementById('s-lat').value = lat.toFixed(5);
    document.getElementById('s-lng').value = lng.toFixed(5);
    placeMarker('start', lat, lng);
    showToast(`📍 Start: ${lat.toFixed(4)}, ${lng.toFixed(4)}`);
    clearPickMode();
  } else if (pickMode === 'end') {
    endLatLng = { lat, lng };
    document.getElementById('e-lat').value = lat.toFixed(5);
    document.getElementById('e-lng').value = lng.toFixed(5);
    placeMarker('end', lat, lng);
    showToast(`🎯 End: ${lat.toFixed(4)}, ${lng.toFixed(4)}`);
    clearPickMode();
  } else if (pickMode === 'danger') {
    document.getElementById('d-lat').value = lat.toFixed(5);
    document.getElementById('d-lng').value = lng.toFixed(5);
    showToast(`🔴 Danger location set`);
    clearPickMode();
  }
}

// ── MARKERS ───────────────────────────────────────────────────────────────────
let startMarker = null, endMarker = null;

function placeMarker(type, lat, lng) {
  if (type === 'start') {
    if (startMarker) markerLayer.removeLayer(startMarker);
    startMarker = L.circleMarker([lat, lng], {
      radius: 10, color: '#00ff88', fillColor: '#00ff88',
      fillOpacity: 0.9, weight: 3,
    }).addTo(markerLayer)
      .bindPopup('<b style="color:#00ff88">START POINT</b><br>Begin evacuation here')
      .openPopup();

    // Pulse ring
    addPulseRing(lat, lng, '#00ff88');
  } else if (type === 'end') {
    if (endMarker) markerLayer.removeLayer(endMarker);
    endMarker = L.circleMarker([lat, lng], {
      radius: 10, color: '#00aaff', fillColor: '#00aaff',
      fillOpacity: 0.9, weight: 3,
    }).addTo(markerLayer)
      .bindPopup('<b style="color:#00aaff">DESTINATION</b><br>Target safe zone');
    addPulseRing(lat, lng, '#00aaff');
  }
}

function addPulseRing(lat, lng, color) {
  // Animated expanding ring using SVG overlay
  const ring = L.circleMarker([lat, lng], {
    radius: 10, color, fillColor: 'transparent',
    fillOpacity: 0, weight: 2, opacity: 0.6,
    className: 'pulse-ring',
  }).addTo(markerLayer);

  let r = 10, opacity = 0.6;
  const interval = setInterval(() => {
    r += 1.5; opacity -= 0.03;
    if (opacity <= 0) { clearInterval(interval); markerLayer.removeLayer(ring); return; }
    ring.setRadius(r);
    ring.setStyle({ opacity });
  }, 50);
}

function addShelters(coords) {
  const offsets = [[0.015, 0.01], [-0.012, 0.018], [0.008, -0.015], [-0.02, -0.008]];
  offsets.forEach(([dlat, dlng], i) => {
    L.circleMarker([coords.lat + dlat, coords.lng + dlng], {
      radius: 8, color: '#00ffff', fillColor: '#00ffff',
      fillOpacity: 0.7, weight: 2,
    }).addTo(markerLayer)
      .bindPopup(`<b style="color:#00ffff">SAFE SHELTER ${i+1}</b><br>Capacity: ${Math.floor(Math.random()*200+50)} people`);
  });
}

// ── PICK MODE ─────────────────────────────────────────────────────────────────
function setPickMode(mode) {
  pickMode = mode;
  const hints = {
    start:  '📍 Click map to place START point',
    end:    '🎯 Click map to place END / destination',
    danger: '🔴 Click map to mark DANGER zone',
  };
  const hint = document.getElementById('pick-hint');
  hint.style.display = 'block';
  hint.textContent   = hints[mode];
  document.body.style.cursor = 'crosshair';
}

function clearPickMode() {
  pickMode = null;
  document.getElementById('pick-hint').style.display = 'none';
  document.body.style.cursor = '';
}

// ── DANGER REPORTS ────────────────────────────────────────────────────────────
function addDangerReport() {
  const lat  = parseFloat(document.getElementById('d-lat').value);
  const lng  = parseFloat(document.getElementById('d-lng').value);
  const type = document.getElementById('d-type').value;
  const sev  = parseInt(document.getElementById('d-sev').value);

  if (isNaN(lat) || isNaN(lng)) { showToast('❌ Set danger coordinates first'); return; }

  const report = { lat, lng, type, severity: sev, timestamp: Date.now(), id: Date.now() };
  dangerReports.push(report);

  // Draw on map
  const icons = { shelling:'💥', fire:'🔥', blocked:'🚧', conflict:'⚔', sniper:'🎯', mine:'💣' };
  const color = sev >= 8 ? '#ff0033' : sev >= 5 ? '#ff3366' : '#ff6699';

  L.circleMarker([lat, lng], {
    radius: 6 + sev * 0.6, color, fillColor: color,
    fillOpacity: 0.75, weight: 2,
    className: 'danger-marker',
  }).addTo(markerLayer)
    .bindPopup(`<b style="color:${color}">${icons[type]} ${type.toUpperCase()}</b><br>Severity: ${sev}/10<br>${new Date(report.timestamp).toLocaleTimeString()}`);

  // Danger pulse
  addDangerPulse(lat, lng, color);

  updateReportList();
  updateHeaderRisk();
  showToast(`⚠ Danger reported: ${type} (${sev}/10)`);
}

function addDangerPulse(lat, lng, color) {
  let r = 8, op = 0.8;
  const ring = L.circleMarker([lat, lng], { radius: r, color, fillColor: 'transparent', fillOpacity: 0, weight: 2, opacity: op }).addTo(markerLayer);
  const iv = setInterval(() => {
    r += 2; op -= 0.04;
    if (op <= 0) { clearInterval(iv); markerLayer.removeLayer(ring); return; }
    ring.setRadius(r); ring.setStyle({ opacity: op });
  }, 60);
}

function updateReportList() {
  const el  = document.getElementById('report-list');
  const icons = { shelling:'💥', fire:'🔥', blocked:'🚧', conflict:'⚔', sniper:'🎯', mine:'💣' };
  el.innerHTML = dangerReports.slice(-6).reverse().map(r => `
    <div class="report-item">
      <span>${icons[r.type]} ${r.type} — ${r.severity}/10</span>
      <span class="ri-del" onclick="removeReport(${r.id})">✕</span>
    </div>
  `).join('');
  document.getElementById('hdr-reports').textContent = dangerReports.length;
}

function removeReport(id) {
  dangerReports = dangerReports.filter(r => r.id !== id);
  updateReportList();
  updateHeaderRisk();
}

function updateHeaderRisk() {
  const maxSev = dangerReports.length ? Math.max(...dangerReports.map(r => r.severity)) : 0;
  const el = document.getElementById('hdr-risk');
  if (maxSev >= 8)      { el.textContent = 'CRITICAL'; el.style.color = '#ff0033'; }
  else if (maxSev >= 5) { el.textContent = 'HIGH';     el.style.color = 'var(--accent)'; }
  else if (maxSev >= 2) { el.textContent = 'MEDIUM';   el.style.color = 'var(--warn)'; }
  else                  { el.textContent = 'LOW';       el.style.color = 'var(--success)'; }
}

function useMyLocation() {
  if (!navigator.geolocation) { showToast('❌ Geolocation not supported'); return; }
  navigator.geolocation.getCurrentPosition(pos => {
    const lat = pos.coords.latitude, lng = pos.coords.longitude;
    startLatLng = { lat, lng };
    document.getElementById('s-lat').value = lat.toFixed(5);
    document.getElementById('s-lng').value = lng.toFixed(5);
    placeMarker('start', lat, lng);
    map.flyTo([lat, lng], 14, { duration: 1.5 });
    showToast('📍 Location acquired');
  }, () => showToast('❌ Location access denied'));
}

// ── A* PATHFINDING ────────────────────────────────────────────────────────────
// Uses geographic coordinates mapped to a virtual grid
// f(n) = g(n) + h(n) + risk(n) + weather_factor

function latLngToGrid(lat, lng) {
  if (!cityCenter) return { col: 0, row: 0 };
  const col = Math.round((lng - (cityCenter.lng - GRID_COLS * GRID_DEG / 2)) / GRID_DEG);
  const row = Math.round((lat - (cityCenter.lat - GRID_ROWS * GRID_DEG / 2)) / GRID_DEG);
  return { col: Math.max(0, Math.min(GRID_COLS-1, col)), row: Math.max(0, Math.min(GRID_ROWS-1, row)) };
}

function gridToLatLng(col, row) {
  return {
    lat: cityCenter.lat - GRID_ROWS * GRID_DEG / 2 + row * GRID_DEG,
    lng: cityCenter.lng - GRID_COLS * GRID_DEG / 2 + col * GRID_DEG,
  };
}

function getCellRisk(col, row) {
  const cellLatLng = gridToLatLng(col, row);
  let totalRisk = 0, totalWeight = 0;
  const now = Date.now();

  for (const r of dangerReports) {
    // Distance in grid cells (approx)
    const dLat = (cellLatLng.lat - r.lat) / GRID_DEG;
    const dLng = (cellLatLng.lng - r.lng) / GRID_DEG;
    const dist = Math.sqrt(dLat*dLat + dLng*dLng);
    if (dist > 4) continue;

    // Time decay: 50% every 30 minutes
    const ageMins  = (now - r.timestamp) / 60000;
    const ageFactor = Math.exp(-0.693 * ageMins / 30);

    const proxFactor = 1 / (1 + dist);
    const weight     = ageFactor * proxFactor;
    totalRisk   += r.severity * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;
  return Math.min(totalRisk / totalWeight, 10);
}

function heuristic(col1, row1, col2, row2) {
  return Math.sqrt((col1-col2)**2 + (row1-row2)**2);
}

function astar(startCol, startRow, endCol, endRow, riskWeight) {
  const INF = 1e9;
  const gCost  = Array.from({ length: GRID_COLS }, () => new Array(GRID_ROWS).fill(INF));
  const parent = Array.from({ length: GRID_COLS }, () => new Array(GRID_ROWS).fill(null));
  const closed = Array.from({ length: GRID_COLS }, () => new Array(GRID_ROWS).fill(false));

  gCost[startCol][startRow] = 0;

  // Priority queue (open set)
  const open = [{ col: startCol, row: startRow, f: 0 }];

  const dx8 = [-1,-1,-1, 0, 0, 1, 1, 1];
  const dy8 = [-1, 0, 1,-1, 1,-1, 0, 1];

  let iterations = 0;
  const MAX_ITER = 3000;

  while (open.length > 0 && iterations++ < MAX_ITER) {
    // Pop lowest f
    open.sort((a, b) => a.f - b.f);
    const curr = open.shift();
    const { col: cc, row: cr } = curr;

    if (closed[cc][cr]) continue;
    closed[cc][cr] = true;

    if (cc === endCol && cr === endRow) break;

    for (let d = 0; d < 8; d++) {
      const nc = cc + dx8[d];
      const nr = cr + dy8[d];
      if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue;
      if (closed[nc][nr]) continue;

      const moveCost = (dx8[d] !== 0 && dy8[d] !== 0) ? 1.414 : 1.0;
      const cellRisk  = getCellRisk(nc, nr);
      const wFactor   = weatherRisk * 0.15; // Weather adds to cost

      const newG = gCost[cc][cr] + moveCost;
      const newF = newG + heuristic(nc, nr, endCol, endRow)
                       + riskWeight * cellRisk
                       + wFactor;

      if (newG < gCost[nc][nr]) {
        gCost[nc][nr]  = newG;
        parent[nc][nr] = { col: cc, row: cr };
        open.push({ col: nc, row: nr, f: newF });
      }
    }
  }

  // Reconstruct path
  if (!parent[endCol][endRow]) return null;

  const path = [];
  let cc = endCol, cr = endRow;
  while (cc !== null && cr !== null) {
    path.unshift({ col: cc, row: cr });
    const p = parent[cc][cr];
    if (!p) break;
    cc = p.col; cr = p.row;
  }

  // Compute stats
  let totalRisk = 0, totalDist = 0;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i].col - path[i-1].col;
    const dy = path[i].row - path[i-1].row;
    totalDist += Math.sqrt(dx*dx + dy*dy) * GRID_DEG * 111; // ~km
    totalRisk += getCellRisk(path[i].col, path[i].row);
  }

  return { path, totalDist, totalRisk, fuelEst: totalDist * 0.08 + totalRisk * 0.05 };
}

// ── COMPUTE ROUTE ─────────────────────────────────────────────────────────────
function computeRoute() {
  // Read coordinates
  const sLat = parseFloat(document.getElementById('s-lat').value);
  const sLng = parseFloat(document.getElementById('s-lng').value);
  const eLat = parseFloat(document.getElementById('e-lat').value);
  const eLng = parseFloat(document.getElementById('e-lng').value);
  const rw   = parseFloat(document.getElementById('risk-weight').value);

  if (isNaN(sLat) || isNaN(sLng)) { showToast('❌ Set start point first'); return; }
  if (isNaN(eLat) || isNaN(eLng)) { showToast('❌ Set end point first'); return; }

  startLatLng = { lat: sLat, lng: sLng };
  endLatLng   = { lat: eLat, lng: eLng };

  showLoading('COMPUTING SAFEST ROUTE...');

  setTimeout(() => {
    const sg = latLngToGrid(sLat, sLng);
    const eg = latLngToGrid(eLat, eLng);

    const result = astar(sg.col, sg.row, eg.col, eg.row, rw);
    hideLoading();

    if (!result || result.path.length < 2) {
      setRouteStatus('❌ No path found. Try different points.', 'err');
      showToast('❌ Route computation failed');
      return;
    }

    currentRoute = result;
    drawRoute(result);
    updateStats(result);
    setRouteStatus('✅ SAFE ROUTE COMPUTED — ' + result.path.length + ' WAYPOINTS', 'ok');
    showToast(`✅ Route found — ${result.path.length} steps, ${result.totalDist.toFixed(1)} km`);
  }, 200);
}

// ── DRAW ROUTE ────────────────────────────────────────────────────────────────
function drawRoute(result) {
  routeLayer.clearLayers();

  const latlngs = result.path.map(p => {
    const ll = gridToLatLng(p.col, p.row);
    return [ll.lat, ll.lng];
  });

  // Main route line
  L.polyline(latlngs, {
    color: '#ffaa00', weight: 5, opacity: 0.92,
    lineJoin: 'round', lineCap: 'round',
  }).addTo(routeLayer);

  // Glow effect (wider, more transparent)
  L.polyline(latlngs, {
    color: '#ffcc44', weight: 12, opacity: 0.15,
    lineJoin: 'round', lineCap: 'round',
  }).addTo(routeLayer);

  // Waypoint dots every 5 steps
  result.path.forEach((p, i) => {
    if (i === 0 || i === result.path.length - 1 || i % 5 !== 0) return;
    const ll = gridToLatLng(p.col, p.row);
    L.circleMarker([ll.lat, ll.lng], {
      radius: 3, color: '#ffaa00', fillColor: '#ffaa00',
      fillOpacity: 1, weight: 0,
    }).addTo(routeLayer);
  });

  // Fit map to route
  const bounds = L.latLngBounds(latlngs);
  map.fitBounds(bounds, { padding: [60, 60] });
}

// ── STATS ─────────────────────────────────────────────────────────────────────
function updateStats(result) {
  document.getElementById('st-steps').textContent = result.path.length;
  document.getElementById('st-dist').textContent  = result.totalDist.toFixed(1);
  document.getElementById('st-risk').textContent  = result.totalRisk.toFixed(1);
  document.getElementById('st-fuel').textContent  = result.fuelEst.toFixed(1);

  // Sustainability score
  const maxDist = 20, maxRisk = 150;
  const dScore  = Math.max(0, 1 - result.totalDist / maxDist);
  const rScore  = Math.max(0, 1 - result.totalRisk / maxRisk);
  const wScore  = Math.max(0, 1 - weatherRisk / 8);
  const score   = Math.round((dScore * 0.35 + rScore * 0.45 + wScore * 0.2) * 100);

  document.getElementById('meter-fill').style.width = score + '%';
  document.getElementById('sustain-score').textContent = score + '%';
}

function setRouteStatus(msg, type) {
  const el = document.getElementById('route-status');
  el.textContent  = msg;
  el.className    = `route-status ${type}`;
}

// ── CLEAR ALL ─────────────────────────────────────────────────────────────────
function clearAll() {
  routeLayer.clearLayers();
  markerLayer.clearLayers();
  dangerReports = [];
  startLatLng   = null;
  endLatLng     = null;
  startMarker   = null;
  endMarker     = null;
  currentRoute  = null;

  ['s-lat','s-lng','e-lat','e-lng','d-lat','d-lng'].forEach(id => {
    document.getElementById(id).value = '';
  });

  document.getElementById('report-list').innerHTML = '';
  document.getElementById('hdr-reports').textContent = '0';
  ['st-steps','st-dist','st-risk','st-fuel','sustain-score'].forEach(id => {
    document.getElementById(id).textContent = '—';
  });
  document.getElementById('meter-fill').style.width = '0%';
  setRouteStatus('No route computed', 'info');
  document.getElementById('ai-output').textContent = 'Click "Analyze Route" after computing a safe path...';

  addShelters(cityCenter);
  updateHeaderRisk();
  showToast('🗑 Map cleared');
}

// ── GEMINI AI EXPLANATION ─────────────────────────────────────────────────────
async function explainRoute() {
  if (!currentRoute) { showToast('❌ Compute a route first'); return; }

  const output = document.getElementById('ai-output');
  output.innerHTML = '<span class="typing-cursor"></span>';

  // Build context for Gemini
  const routeSummary = {
    steps:       currentRoute.path.length,
    distanceKm:  currentRoute.totalDist.toFixed(2),
    riskScore:   currentRoute.totalRisk.toFixed(1),
    fuelEst:     currentRoute.fuelEst.toFixed(2),
    dangerZones: dangerReports.map(r => `${r.type} (severity ${r.severity}/10) at (${r.lat.toFixed(3)},${r.lng.toFixed(3)})`),
    weather: weatherData ? {
      condition:   weatherData.desc,
      temp:        weatherData.temp + '°C',
      wind:        weatherData.wind + ' m/s',
      visibility:  weatherData.visibility + ' km',
      rain:        weatherData.rain + ' mm/h',
      riskFactor:  weatherRisk.toFixed(1),
    } : 'unavailable',
    city:        cityName,
    riskWeight:  document.getElementById('risk-weight').value,
  };

  const prompt = `You are SafeRoute AI, a tactical navigation assistant for conflict zones.

Analyze this route and provide a detailed tactical briefing in 4-5 sentences:

ROUTE DATA:
- Location: ${routeSummary.city}
- Path: ${routeSummary.steps} waypoints, ${routeSummary.distanceKm} km
- Risk Score: ${routeSummary.riskScore}/10
- Fuel Estimate: ${routeSummary.fuelEst} units
- Risk Avoidance Setting: ${routeSummary.riskWeight}x

DANGER ZONES DETECTED:
${routeSummary.dangerZones.length > 0 ? routeSummary.dangerZones.join('\n') : 'None reported'}

WEATHER CONDITIONS:
${JSON.stringify(routeSummary.weather, null, 2)}

Explain:
1. Why this route is the safest available
2. Which specific dangers were avoided
3. How weather conditions affect travel risk
4. Sustainability benefits (fuel, time, emissions)
5. Any tactical recommendations

Keep it concise, professional, and data-driven. Reference actual numbers from the route data.`;

  try {
    let aiText = '';

    if (GEMINI_API_KEY && GEMINI_API_KEY !== 'YOUR_GEMINI_API_KEY') {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 400, temperature: 0.7 },
          }),
        }
      );
      const data = await response.json();
      aiText = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response from Gemini.';
    } else {
      // Demo response when no API key
      aiText = `TACTICAL ASSESSMENT — ${cityName.toUpperCase()}

Route computed with ${routeSummary.steps} waypoints across ${routeSummary.distanceKm} km, achieving a risk score of ${routeSummary.riskScore}. The modified A* algorithm successfully navigated around ${routeSummary.dangerZones.length} reported threat zone(s)${routeSummary.dangerZones.length > 0 ? ', including ' + dangerReports.map(r=>r.type).join(', ') : ''}.

Weather analysis indicates ${weatherData?.desc || 'clear'} conditions with visibility at ${weatherData?.visibility || 'N/A'} km and wind speed ${weatherData?.wind || 'N/A'} m/s — contributing a weather risk factor of +${weatherRisk.toFixed(1)} to route scoring.

Sustainability metrics: estimated fuel consumption ${routeSummary.fuelEst} units, representing optimized resource usage compared to a direct shortest-path route. The safety-first routing reduces unnecessary exposure time in high-risk corridors.

RECOMMENDATION: Proceed along computed route. Maintain awareness of reported ${dangerReports.length > 0 ? dangerReports[0].type : 'threat'} zones. Re-compute if new threats emerge.

[Connect Gemini API key for live AI analysis]`;
    }

    // Typewriter effect
    output.innerHTML = '';
    let i = 0;
    const cursor = document.createElement('span');
    cursor.className = 'typing-cursor';

    function typeNext() {
      if (i < aiText.length) {
        output.textContent = aiText.slice(0, ++i);
        output.appendChild(cursor);
        setTimeout(typeNext, i < 50 ? 20 : 12);
      } else {
        cursor.remove();
      }
    }
    typeNext();

  } catch(err) {
    output.textContent = '❌ Gemini API error: ' + err.message + '\n\nCheck your API key in app.js';
  }
}

// ── PANEL TOGGLE ──────────────────────────────────────────────────────────────
function togglePanel(id) {
  const body = document.getElementById('body-' + id);
  const tog  = document.getElementById('tog-' + id);
  body.classList.toggle('collapsed');
  tog.textContent = body.classList.contains('collapsed') ? '▶' : '▼';
}

// ── UTILITIES ─────────────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

function showLoading(msg = 'PROCESSING...') {
  document.getElementById('loading-text').textContent = msg;
  document.getElementById('loading').classList.add('show');
}

function hideLoading() {
  document.getElementById('loading').classList.remove('show');
}

// Write C++ input file content (for display/copy)
function generateCppInput() {
  if (!startLatLng || !endLatLng) return null;
  const sg = latLngToGrid(startLatLng.lat, startLatLng.lng);
  const eg = latLngToGrid(endLatLng.lat, endLatLng.lng);
  const rw = document.getElementById('risk-weight').value;
  let txt  = `${sg.col} ${sg.row} ${eg.col} ${eg.row} ${rw}\n`;
  dangerReports.forEach(r => {
    const g = latLngToGrid(r.lat, r.lng);
    txt += `${g.col} ${g.row} ${r.severity} 1\n`;
  });
  return txt;
}