/**
 * Real-time GPS geometry, multi-waypoint OSRM road routing,
 * route-deviation detection, and checkpoint proximity utilities.
 */

export const CHECKPOINT_ARRIVAL_RADIUS_METERS = 60;
export const ROUTE_DEVIATION_THRESHOLD_METERS = 75;

export function isValidCoord(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/**
 * Great-circle distance in meters between two coordinates.
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  if (!isValidCoord(lat1, lng1) || !isValidCoord(lat2, lng2)) return 0;
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  return haversineMeters(lat1, lng1, lat2, lng2) / 1000;
}

/**
 * Compute total distance in kilometers along an array of { lat, lng } or [lat, lng] points.
 */
export function computePathDistanceKm(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let totalMeters = 0;
  for (let i = 1; i < points.length; i++) {
    const p1 = Array.isArray(points[i - 1]) ? { lat: points[i - 1][0], lng: points[i - 1][1] } : points[i - 1];
    const p2 = Array.isArray(points[i]) ? { lat: points[i][0], lng: points[i][1] } : points[i];
    totalMeters += haversineMeters(p1.lat, p1.lng, p2.lat, p2.lng);
  }
  return totalMeters / 1000;
}

/**
 * Minimum distance in meters from a point { lat, lng } to a polyline [[lat, lng], ...].
 * Uses local equirectangular projection for fast, accurate segment projection.
 */
export function distanceToPolylineMeters(point, polylineCoords) {
  if (!isValidCoord(point?.lat, point?.lng) || !Array.isArray(polylineCoords) || polylineCoords.length === 0) {
    return 0;
  }
  if (polylineCoords.length === 1) {
    return haversineMeters(point.lat, point.lng, polylineCoords[0][0], polylineCoords[0][1]);
  }

  const refLatRad = (point.lat * Math.PI) / 180;
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = 111412.84 * Math.cos(refLatRad);

  const toXY = (lat, lng) => ({
    x: (lng - point.lng) * metersPerDegLng,
    y: (lat - point.lat) * metersPerDegLat
  });

  let minDist = Infinity;

  for (let i = 1; i < polylineCoords.length; i++) {
    const a = toXY(polylineCoords[i - 1][0], polylineCoords[i - 1][1]);
    const b = toXY(polylineCoords[i][0], polylineCoords[i][1]);

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lenSq));
    }

    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    const dist = Math.hypot(projX, projY);
    if (dist < minDist) minDist = dist;
  }

  return Number.isFinite(minDist) ? minDist : 0;
}

/**
 * Fetch a multi-waypoint road route from OSRM.
 * waypoints: Array of { lat, lng, name? }
 * Returns { coordinates: [lat, lng][], distanceKm: number, durationMins: number, isRoadRoute: boolean }.
 */
export async function fetchMultiWaypointRoadRoute(waypoints, signal) {
  const valid = (waypoints || []).filter((w) => isValidCoord(w?.lat, w?.lng));
  if (valid.length < 2) {
    return { coordinates: valid.map((w) => [w.lat, w.lng]), distanceKm: 0, durationMins: 0, isRoadRoute: false };
  }

  const fallbackCoords = valid.map((w) => [w.lat, w.lng]);
  const fallbackDistKm = Number(computePathDistanceKm(fallbackCoords).toFixed(2));
  const fallbackResult = {
    coordinates: fallbackCoords,
    distanceKm: fallbackDistKm,
    durationMins: Math.max(1, Math.round((fallbackDistKm / 28) * 60)),
    isRoadRoute: false
  };

  if (fallbackDistKm < 0.02) {
    return fallbackResult;
  }

  try {
    const coordParam = valid.map((w) => `${w.lng},${w.lat}`).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordParam}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal });
    if (!res.ok) return fallbackResult;

    const data = await res.json();
    const route = data?.routes?.[0];
    const coords = route?.geometry?.coordinates;

    if (!Array.isArray(coords) || coords.length === 0) {
      return fallbackResult;
    }

    return {
      coordinates: coords.map(([lng, lat]) => [lat, lng]),
      distanceKm: Number((route.distance / 1000).toFixed(2)),
      durationMins: Math.max(1, Math.round(route.duration / 60)),
      isRoadRoute: true
    };
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    return fallbackResult;
  }
}

export function formatElapsedTime(totalSeconds) {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

/**
 * Sample intermediate points along a planned route and reverse-geocode their area/locality names
 * using OpenStreetMap Nominatim. Returns [{ lat, lng, name }].
 */
export async function fetchRouteAreaNames(plannedCoords, signal) {
  if (!Array.isArray(plannedCoords) || plannedCoords.length < 4) return [];

  const maxSamples = 4;
  const sampleIndices = [];
  for (let i = 1; i <= maxSamples; i++) {
    const idx = Math.floor((i / (maxSamples + 1)) * (plannedCoords.length - 1));
    if (idx > 0 && idx < plannedCoords.length - 1 && !sampleIndices.includes(idx)) {
      sampleIndices.push(idx);
    }
  }

  const results = [];
  for (const idx of sampleIndices) {
    if (signal?.aborted) break;
    const [lat, lng] = plannedCoords[idx];
    if (!isValidCoord(lat, lng)) continue;

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`;
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const data = await res.json();
      const addr = data?.address || {};
      const areaName =
        addr.suburb ||
        addr.neighbourhood ||
        addr.city_district ||
        addr.town ||
        addr.village ||
        addr.road ||
        addr.city;

      if (areaName && !results.some((r) => r.name.toLowerCase() === areaName.toLowerCase())) {
        results.push({ lat, lng, name: areaName });
      }
    } catch (err) {
      if (err.name === 'AbortError') throw err;
    }
  }

  return results;
}
