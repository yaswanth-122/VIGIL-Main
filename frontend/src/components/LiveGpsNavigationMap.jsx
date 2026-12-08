import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Trash2,
  LocateFixed,
  Plus,
  Minus,
  AlertTriangle,
  Navigation,
  MapPin,
  CheckCircle2,
  Radio,
  Clock,
  Route
} from 'lucide-react';
import {
  CHECKPOINT_ARRIVAL_RADIUS_METERS,
  ROUTE_DEVIATION_THRESHOLD_METERS,
  isValidCoord,
  haversineMeters,
  haversineKm,
  computePathDistanceKm,
  distanceToPolylineMeters,
  fetchMultiWaypointRoadRoute,
  fetchRouteAreaNames,
  formatElapsedTime
} from '../utils/gpsNavigation';
import { api } from '../services/api';

const SATELLITE_TILE_LAYER = {
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  attribution: 'Tiles &copy; Esri',
  maxZoom: 19
};

function createBadgeIcon(label, bgColor, borderColor = '#FFFFFF', size = 28) {
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bgColor};border:2.5px solid ${borderColor};color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 0 14px ${bgColor};font-family:system-ui,sans-serif;">${label}</div>`
  });
}

function createAreaLabelIcon(name) {
  const safeName = String(name || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return L.divIcon({
    className: '',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div style="transform:translate(-50%,-50%);white-space:nowrap;padding:3px 8px;border-radius:9999px;background:rgba(15,23,42,0.9);border:1px solid rgba(59,130,246,0.55);color:#BAE6FD;font-size:10px;font-weight:700;letter-spacing:0.02em;box-shadow:0 2px 8px rgba(0,0,0,0.45);pointer-events:none;">${safeName}</div>`
  });
}

function createUserLocationIcon(isDeviated) {
  const color = isDeviated ? '#F97316' : '#06B6D4';
  return L.divIcon({
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
      <span style="position:absolute;inset:-6px;border-radius:9999px;border:2px solid ${color};opacity:0.75;animation:ping 1.5s cubic-bezier(0,0,0.2,1) infinite;"></span>
      <span style="width:16px;height:16px;border-radius:9999px;background:${color};border:3px solid #FFFFFF;box-shadow:0 0 16px ${color};"></span>
    </div>`
  });
}

export default function LiveGpsNavigationMap({
  journeyId = null,
  startLocation = { name: 'Origin', lat: 12.9716, lng: 77.5946 },
  destination = { name: 'Destination', lat: 12.9352, lng: 77.6245 },
  checkpoints: initialCheckpoints = [],
  initialPlannedRoute = [],
  initialRecordedPath = [],
  autoStartRecording = false,
  showControls = true,
  replayOnly = false,
  onSelectMapPoint = null,
  onStopJourney = null,
  onLocationRecorded = null,
  onCheckpointReached = null
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const plannedLayerRef = useRef(null);
  const recordedGlowLayerRef = useRef(null);
  const recordedCoreLayerRef = useRef(null);
  const deviationLayerGroupRef = useRef(null);
  const areaLabelsLayerGroupRef = useRef(null);
  const markersLayerGroupRef = useRef(null);
  const userMarkerRef = useRef(null);

  const watchIdRef = useRef(null);
  const replayTimerRef = useRef(null);
  const onSelectMapPointRef = useRef(onSelectMapPoint);

  useEffect(() => {
    onSelectMapPointRef.current = onSelectMapPoint;
  }, [onSelectMapPoint]);

  const [followGps, setFollowGps] = useState(false);
  const [plannedRoute, setPlannedRoute] = useState(initialPlannedRoute || []);
  const [plannedDistanceKm, setPlannedDistanceKm] = useState(0);
  const [areaLabels, setAreaLabels] = useState([]);
  const [recordedPath, setRecordedPath] = useState(initialRecordedPath || []);
  const [checkpoints, setCheckpoints] = useState(initialCheckpoints || []);

  const [recordingStatus, setRecordingStatus] = useState(
    replayOnly ? 'STOPPED' : autoStartRecording ? 'RECORDING' : 'READY'
  );
  const [gpsError, setGpsError] = useState('');
  const [currentPosition, setCurrentPosition] = useState(() => {
    if (Array.isArray(initialRecordedPath) && initialRecordedPath.length > 0) {
      return initialRecordedPath[initialRecordedPath.length - 1];
    }
    return null;
  });
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isDeviated, setIsDeviated] = useState(false);
  const [deviationMeters, setDeviationMeters] = useState(0);
  const [replayIndex, setReplayIndex] = useState(0);

  // Sync checkpoints when parent updates them (e.g. StartJourneyPage builder)
  useEffect(() => {
    setCheckpoints(initialCheckpoints || []);
  }, [JSON.stringify(initialCheckpoints)]);

  // Sync initial recorded path when switching history items or loading active journey
  useEffect(() => {
    if (Array.isArray(initialRecordedPath) && initialRecordedPath.length > 0) {
      setRecordedPath(initialRecordedPath);
      setCurrentPosition(initialRecordedPath[initialRecordedPath.length - 1]);
    }
  }, [journeyId]);

  // All ordered route waypoints: Start -> Checkpoints -> Final Destination
  const orderedWaypoints = useMemo(() => {
    const pts = [];
    if (isValidCoord(startLocation?.lat, startLocation?.lng)) {
      pts.push({ ...startLocation, role: 'START' });
    }
    (checkpoints || []).forEach((cp, idx) => {
      if (isValidCoord(cp?.lat, cp?.lng)) {
        pts.push({ ...cp, order: idx + 1, role: 'CHECKPOINT' });
      }
    });
    if (isValidCoord(destination?.lat, destination?.lng)) {
      pts.push({ ...destination, role: 'DESTINATION' });
    }
    return pts;
  }, [startLocation, checkpoints, destination]);

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const centerLat = isValidCoord(currentPosition?.lat, currentPosition?.lng)
      ? currentPosition.lat
      : isValidCoord(startLocation?.lat, startLocation?.lng)
      ? startLocation.lat
      : 12.9716;
    const centerLng = isValidCoord(currentPosition?.lat, currentPosition?.lng)
      ? currentPosition.lng
      : isValidCoord(startLocation?.lat, startLocation?.lng)
      ? startLocation.lng
      : 77.5946;

    const map = L.map(mapContainerRef.current, {
      center: [centerLat, centerLng],
      zoom: 14,
      zoomControl: false,
      attributionControl: false
    });

    const tileLayer = L.tileLayer(SATELLITE_TILE_LAYER.url, {
      attribution: SATELLITE_TILE_LAYER.attribution,
      maxZoom: SATELLITE_TILE_LAYER.maxZoom
    }).addTo(map);

    // 1. Planned Route (Blue line)
    const plannedLayer = L.polyline([], {
      color: '#3B82F6',
      weight: 5,
      opacity: 0.9
    }).addTo(map);

    // 2. Recorded Route (Bright glowing cyan line)
    const recordedGlow = L.polyline([], {
      color: '#06B6D4',
      weight: 10,
      opacity: 0.28
    }).addTo(map);

    const recordedCore = L.polyline([], {
      color: '#22D3EE',
      weight: 4,
      opacity: 1
    }).addTo(map);

    // 3. Deviated segments group (Orange / Red)
    const deviationGroup = L.layerGroup().addTo(map);

    // 4. Area labels along the planned route
    const areaLabelsGroup = L.layerGroup().addTo(map);

    // 5. Start, Numbered Checkpoints & Destination Markers group
    const markersGroup = L.layerGroup().addTo(map);

    map.on('click', (e) => {
      if (onSelectMapPointRef.current) {
        onSelectMapPointRef.current({
          name: `Map Point (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`,
          lat: e.latlng.lat,
          lng: e.latlng.lng
        });
      }
    });

    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    plannedLayerRef.current = plannedLayer;
    recordedGlowLayerRef.current = recordedGlow;
    recordedCoreLayerRef.current = recordedCore;
    deviationLayerGroupRef.current = deviationGroup;
    areaLabelsLayerGroupRef.current = areaLabelsGroup;
    markersLayerGroupRef.current = markersGroup;

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Fetch multi-waypoint Planned Road Route (never overwritten by recorded GPS!)
  useEffect(() => {
    if (orderedWaypoints.length < 2) return;
    const controller = new AbortController();

    fetchMultiWaypointRoadRoute(orderedWaypoints, controller.signal)
      .then((res) => {
        setPlannedRoute(res.coordinates);
        setPlannedDistanceKm(res.distanceKm);
        if (journeyId && res.coordinates.length >= 2) {
          api.updatePlannedRoute(journeyId, res.coordinates);
        }
        if (mapRef.current) {
          const allPts = [
            ...orderedWaypoints.map((w) => [w.lat, w.lng]),
            ...(res.coordinates || [])
          ];
          if (allPts.length >= 2) {
            mapRef.current.fitBounds(L.latLngBounds(allPts), { padding: [64, 64], maxZoom: 15 });
          }
        }
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          console.warn('Planned route fetch error:', err);
        }
      });

    return () => controller.abort();
  }, [JSON.stringify(orderedWaypoints), journeyId]);

  // Render Planned Route polyline & fetch area names along the route
  useEffect(() => {
    if (plannedLayerRef.current) {
      plannedLayerRef.current.setLatLngs(plannedRoute || []);
    }

    if (!Array.isArray(plannedRoute) || plannedRoute.length < 4) {
      setAreaLabels([]);
      return;
    }

    const controller = new AbortController();
    fetchRouteAreaNames(plannedRoute, controller.signal)
      .then((areas) => setAreaLabels(areas))
      .catch((err) => {
        if (err.name !== 'AbortError') setAreaLabels([]);
      });

    return () => controller.abort();
  }, [plannedRoute]);

  // Render area name labels on the map between destinations
  useEffect(() => {
    const group = areaLabelsLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    areaLabels.forEach((area) => {
      L.marker([area.lat, area.lng], {
        icon: createAreaLabelIcon(area.name),
        interactive: false
      }).addTo(group);
    });
  }, [areaLabels]);

  // Render Start, Numbered Checkpoints (1, 2, 3...), and Final Destination Markers
  useEffect(() => {
    const group = markersLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (isValidCoord(startLocation?.lat, startLocation?.lng)) {
      L.marker([startLocation.lat, startLocation.lng], {
        icon: createBadgeIcon('S', '#10B981', '#FFFFFF', 28)
      })
        .bindPopup(
          `<div style="font-size:12px;"><strong>START</strong><br/>${startLocation.name || 'Origin'}<br/>${startLocation.lat.toFixed(5)}, ${startLocation.lng.toFixed(5)}</div>`
        )
        .addTo(group);
    }

    (checkpoints || []).forEach((cp, idx) => {
      if (!isValidCoord(cp?.lat, cp?.lng)) return;
      const reached = Boolean(cp.reached);
      L.marker([cp.lat, cp.lng], {
        icon: createBadgeIcon(reached ? `✓${idx + 1}` : `${idx + 1}`, reached ? '#10B981' : '#F59E0B', '#FFFFFF', 28)
      })
        .bindPopup(
          `<div style="font-size:12px;"><strong>Checkpoint ${idx + 1}</strong> (${reached ? 'Reached' : 'Pending'})<br/>${cp.name || `Stop ${idx + 1}`}<br/>${cp.lat.toFixed(5)}, ${cp.lng.toFixed(5)}</div>`
        )
        .addTo(group);
    });

    if (isValidCoord(destination?.lat, destination?.lng)) {
      L.marker([destination.lat, destination.lng], {
        icon: createBadgeIcon('D', '#EF4444', '#FFFFFF', 30)
      })
        .bindPopup(
          `<div style="font-size:12px;"><strong>DESTINATION</strong><br/>${destination.name || 'Final Destination'}<br/>${destination.lat.toFixed(5)}, ${destination.lng.toFixed(5)}</div>`
        )
        .addTo(group);
    }
  }, [startLocation, checkpoints, destination]);

  // Render Recorded Route (cyan glow) & Deviated segments (orange/red)
  const displayedRecordedPoints = useMemo(() => {
    if (recordingStatus === 'REPLAYING') {
      return recordedPath.slice(0, replayIndex + 1);
    }
    return recordedPath;
  }, [recordedPath, recordingStatus, replayIndex]);

  useEffect(() => {
    const latLngs = displayedRecordedPoints.map((p) => [p.lat, p.lng]);
    recordedGlowLayerRef.current?.setLatLngs(latLngs);
    recordedCoreLayerRef.current?.setLatLngs(latLngs);

    const devGroup = deviationLayerGroupRef.current;
    if (devGroup) {
      devGroup.clearLayers();
      for (let i = 1; i < displayedRecordedPoints.length; i++) {
        const prev = displayedRecordedPoints[i - 1];
        const curr = displayedRecordedPoints[i];
        if (curr.isDeviated || prev.isDeviated) {
          L.polyline(
            [
              [prev.lat, prev.lng],
              [curr.lat, curr.lng]
            ],
            { color: '#F97316', weight: 6, opacity: 0.95, dashArray: '6 4' }
          ).addTo(devGroup);
        }
      }
    }
  }, [displayedRecordedPoints]);

  // Render / update live user GPS marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const pos =
      recordingStatus === 'REPLAYING' && displayedRecordedPoints.length > 0
        ? displayedRecordedPoints[displayedRecordedPoints.length - 1]
        : currentPosition;

    if (!pos || !isValidCoord(pos.lat, pos.lng)) {
      if (userMarkerRef.current) {
        map.removeLayer(userMarkerRef.current);
        userMarkerRef.current = null;
      }
      return;
    }

    if (!userMarkerRef.current) {
      userMarkerRef.current = L.marker([pos.lat, pos.lng], {
        icon: createUserLocationIcon(isDeviated),
        zIndexOffset: 1000
      })
        .bindPopup('<strong>Live GPS Location</strong>')
        .addTo(map);
    } else {
      userMarkerRef.current.setLatLng([pos.lat, pos.lng]);
      userMarkerRef.current.setIcon(createUserLocationIcon(isDeviated));
    }
  }, [currentPosition, displayedRecordedPoints, recordingStatus, isDeviated]);

  // Journey duration timer while RECORDING
  useEffect(() => {
    if (recordingStatus !== 'RECORDING') return;
    const timer = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recordingStatus]);

  // Real-Time GPS Tracking via navigator.geolocation.watchPosition()
  useEffect(() => {
    if (recordingStatus !== 'RECORDING') {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (!('geolocation' in navigator)) {
      setGpsError('Geolocation is not supported by this browser.');
      setRecordingStatus('GPS ERROR');
      return;
    }

    setGpsError('');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, speed, accuracy, heading } = position.coords;
        const speedKmh = speed !== null && Number.isFinite(speed) ? Number((speed * 3.6).toFixed(1)) : 0;
        const timestamp = new Date(position.timestamp || Date.now()).toISOString();

        // Check deviation from planned road route
        const distFromPlanned =
          plannedRoute.length >= 2 ? distanceToPolylineMeters({ lat: latitude, lng: longitude }, plannedRoute) : 0;
        const offRoute = plannedRoute.length >= 2 && distFromPlanned > ROUTE_DEVIATION_THRESHOLD_METERS;

        setIsDeviated(offRoute);
        setDeviationMeters(Math.round(distFromPlanned));

        const newPoint = {
          lat: latitude,
          lng: longitude,
          speed: speedKmh,
          accuracy: accuracy ? Math.round(accuracy) : null,
          isDeviated: offRoute,
          timestamp
        };

        setCurrentPosition(newPoint);
        setRecordedPath((prev) => {
          const last = prev[prev.length - 1];
          // Avoid duplicate points if user hasn't moved at all (< 2m)
          if (last && haversineMeters(last.lat, last.lng, latitude, longitude) < 2) {
            return prev;
          }
          const updated = [...prev, newPoint];
          const totalDistKm = computePathDistanceKm(updated);

          if (journeyId) {
            api.postLocation(journeyId, {
              latitude,
              longitude,
              speed: speedKmh,
              accuracy,
              heading,
              isDeviated: offRoute,
              totalDistanceKm: totalDistKm,
              timestamp
            });
          }

          onLocationRecorded?.(newPoint, updated);
          return updated;
        });

        // Check checkpoint arrivals
        setCheckpoints((prevCps) => {
          let changed = false;
          let newlyReachedName = null;
          const nextCps = prevCps.map((cp) => {
            if (!cp.reached && haversineMeters(latitude, longitude, cp.lat, cp.lng) <= CHECKPOINT_ARRIVAL_RADIUS_METERS) {
              changed = true;
              newlyReachedName = cp.name || `Checkpoint ${cp.order || ''}`;
              return { ...cp, reached: true, reached_at: timestamp };
            }
            return cp;
          });
          if (changed) {
            if (journeyId) api.updateCheckpoints(journeyId, nextCps, newlyReachedName);
            onCheckpointReached?.(newlyReachedName, nextCps);
          }
          return changed ? nextCps : prevCps;
        });

        if (followGps) {
          mapRef.current?.panTo([latitude, longitude], { animate: true });
        }
      },
      (err) => {
        let msg = 'Unable to retrieve GPS signal.';
        if (err.code === err.PERMISSION_DENIED) {
          msg = 'GPS permission denied. Please allow location access in your browser settings.';
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = 'GPS position unavailable. Check device location services.';
        } else if (err.code === err.TIMEOUT) {
          msg = 'GPS signal timed out. Waiting for satellite/network fix.';
        }
        setGpsError(msg);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 10000
      }
    );

    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [recordingStatus, plannedRoute, journeyId]);

  // Replay timer when REPLAYING
  useEffect(() => {
    if (recordingStatus !== 'REPLAYING') {
      if (replayTimerRef.current) clearInterval(replayTimerRef.current);
      return;
    }
    if (recordedPath.length === 0) {
      setRecordingStatus('STOPPED');
      return;
    }
    replayTimerRef.current = setInterval(() => {
      setReplayIndex((idx) => {
        if (idx + 1 >= recordedPath.length) {
          setRecordingStatus('STOPPED');
          return idx;
        }
        const pt = recordedPath[idx + 1];
        mapRef.current?.panTo([pt.lat, pt.lng], { animate: true });
        return idx + 1;
      });
    }, 600);

    return () => {
      if (replayTimerRef.current) clearInterval(replayTimerRef.current);
    };
  }, [recordingStatus, recordedPath]);

  // Journey Control Handlers
  const handleStartRecording = () => setRecordingStatus('RECORDING');
  const handlePauseRecording = () => setRecordingStatus('PAUSED');
  const handleResumeRecording = () => setRecordingStatus('RECORDING');
  const handleStopJourney = () => {
    setRecordingStatus('STOPPED');
    onStopJourney?.();
  };
  const handleReplayJourney = () => {
    if (recordedPath.length === 0) return;
    setReplayIndex(0);
    setRecordingStatus('REPLAYING');
  };
  const handleClearRecordedPath = async () => {
    setRecordedPath([]);
    setCurrentPosition(null);
    setIsDeviated(false);
    setDeviationMeters(0);
    setElapsedSeconds(0);
    if (journeyId) {
      await api.clearRecordedPath(journeyId);
    }
  };

  // Computed Journey Metrics
  const totalTravelledKm = useMemo(() => computePathDistanceKm(recordedPath), [recordedPath]);
  const nextCheckpoint = useMemo(() => checkpoints.find((c) => !c.reached) || destination, [checkpoints, destination]);
  const remainingKm = useMemo(() => {
    const refPos = currentPosition || startLocation;
    if (!isValidCoord(refPos?.lat, refPos?.lng) || !isValidCoord(destination?.lat, destination?.lng)) {
      return plannedDistanceKm;
    }
    return haversineKm(refPos.lat, refPos.lng, destination.lat, destination.lng);
  }, [currentPosition, startLocation, destination, plannedDistanceKm]);

  const handleFitAllDestinations = () => {
    if (!mapRef.current) return;
    const allPts = [
      ...orderedWaypoints.map((w) => [w.lat, w.lng]),
      ...(plannedRoute || []),
      ...(currentPosition && isValidCoord(currentPosition.lat, currentPosition.lng)
        ? [[currentPosition.lat, currentPosition.lng]]
        : [])
    ];
    if (allPts.length >= 2) {
      mapRef.current.fitBounds(L.latLngBounds(allPts), { padding: [64, 64], maxZoom: 15 });
    } else if (allPts.length === 1) {
      mapRef.current.setView(allPts[0], 14, { animate: true });
    }
  };

  const handleRecenter = () => {
    if (!mapRef.current) return;
    if (currentPosition && isValidCoord(currentPosition.lat, currentPosition.lng)) {
      setFollowGps((prev) => !prev);
      mapRef.current.setView([currentPosition.lat, currentPosition.lng], 15, { animate: true });
    } else {
      handleFitAllDestinations();
    }
  };

  return (
    <div className="w-full rounded-2xl overflow-hidden glass-panel border border-white/10 shadow-2xl flex flex-col bg-[#0B0F19]">
      {/* Map Canvas & Floating Controls */}
      <div className="relative w-full h-[360px] sm:h-[430px] bg-[#090E1A]">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Top-Left Status Pills */}
        <div className="absolute top-3 left-3 z-[400] flex flex-wrap items-center gap-2 pointer-events-none">
          <div className="glass-panel px-3 py-1.5 rounded-xl border border-white/10 text-xs font-bold flex items-center gap-2 text-white shadow-lg">
            <Radio
              className={`w-3.5 h-3.5 ${
                recordingStatus === 'RECORDING'
                  ? 'text-cyan-400 animate-pulse'
                  : recordingStatus === 'REPLAYING'
                  ? 'text-purple-400 animate-pulse'
                  : 'text-gray-400'
              }`}
            />
            <span>{recordingStatus}</span>
          </div>

          {isDeviated && (
            <div className="px-3 py-1.5 rounded-xl bg-orange-500/20 border border-orange-500/50 text-orange-300 text-xs font-bold flex items-center gap-1.5 shadow-lg animate-pulse">
              <AlertTriangle className="w-3.5 h-3.5 text-orange-400" />
              <span>OFF ROUTE ({deviationMeters}m from planned road)</span>
            </div>
          )}
        </div>

        {/* Top-Right Zoom & Recenter Controls */}
        <div className="absolute top-3 right-3 z-[400] flex flex-col gap-2">
          <div className="glass-panel p-1 rounded-xl border border-white/10 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn()}
              className="p-2 rounded-lg hover:bg-white/10 text-white"
              title="Zoom in"
            >
              <Plus className="w-4 h-4" />
            </button>
            <div className="w-full h-px bg-white/10" />
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut()}
              className="p-2 rounded-lg hover:bg-white/10 text-white"
              title="Zoom out"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleFitAllDestinations}
            className="glass-panel px-2.5 py-2 rounded-xl border border-white/10 text-blue-300 hover:bg-white/10 shadow-xl text-[10px] font-bold"
            title="Show entire map & all destinations"
          >
            Fit All
          </button>

          <button
            type="button"
            onClick={handleRecenter}
            className={`glass-panel p-2.5 rounded-xl border border-white/10 hover:bg-white/10 shadow-xl ${
              followGps ? 'text-emerald-400 border-emerald-500/40' : 'text-cyan-400'
            }`}
            title={followGps ? 'Following GPS (click to toggle)' : 'Center on current GPS'}
          >
            <LocateFixed className="w-4 h-4" />
          </button>
        </div>

        {/* GPS Permission / Signal Error Banner */}
        {gpsError && (
          <div className="absolute bottom-3 left-3 right-3 z-[400] bg-red-950/90 border border-red-500/50 text-red-200 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2 shadow-xl">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{gpsError}</span>
          </div>
        )}

        {/* Route Legend Pill */}
        {!gpsError && (
          <div className="absolute bottom-3 left-3 z-[400] bg-black/75 backdrop-blur-md px-3 py-1.5 rounded-xl border border-white/10 text-[10px] text-gray-200 flex flex-wrap items-center gap-3 pointer-events-none">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1 bg-blue-500 rounded inline-block" /> Planned Route
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1 bg-cyan-400 rounded inline-block" /> Recorded GPS Path
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1 bg-orange-500 rounded inline-block" /> Deviation
            </span>
          </div>
        )}
      </div>

      {/* Journey Controls Bar */}
      {showControls && (
        <div className="px-4 py-3 bg-slate-950/80 border-t border-white/10 flex flex-wrap items-center gap-2">
          {!replayOnly && (recordingStatus === 'READY' || recordingStatus === 'STOPPED' || recordingStatus === 'GPS ERROR') && (
            <button
              type="button"
              onClick={handleStartRecording}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow"
            >
              <Play className="w-3.5 h-3.5" />
              <span>START RECORDING</span>
            </button>
          )}

          {!replayOnly && recordingStatus === 'RECORDING' && (
            <button
              type="button"
              onClick={handlePauseRecording}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center gap-1.5 shadow"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>PAUSE RECORDING</span>
            </button>
          )}

          {!replayOnly && recordingStatus === 'PAUSED' && (
            <button
              type="button"
              onClick={handleResumeRecording}
              className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs flex items-center gap-1.5 shadow"
            >
              <Play className="w-3.5 h-3.5" />
              <span>RESUME RECORDING</span>
            </button>
          )}

          {!replayOnly && (
            <button
              type="button"
              onClick={handleStopJourney}
              className="px-3 py-1.5 rounded-xl bg-red-600/80 hover:bg-red-600 text-white font-bold text-xs flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5" />
              <span>STOP JOURNEY</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReplayJourney}
            disabled={recordedPath.length === 0}
            className="px-3 py-1.5 rounded-xl bg-purple-600/80 hover:bg-purple-600 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>REPLAY JOURNEY</span>
          </button>

          {!replayOnly && (
            <button
              type="button"
              onClick={handleClearRecordedPath}
              disabled={recordedPath.length === 0}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-gray-200 font-bold text-xs flex items-center gap-1.5 disabled:opacity-40 ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>CLEAR RECORDED PATH</span>
            </button>
          )}
        </div>
      )}

      {/* Journey Information Grid */}
      <div className="p-4 bg-[#080C16] border-t border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-black/40 p-2.5 rounded-xl border border-white/5">
          <div className="text-[10px] text-gray-400 uppercase flex items-center gap-1">
            <MapPin className="w-3 h-3 text-cyan-400" /> Current GPS
          </div>
          <div className="font-mono font-bold text-white mt-0.5 truncate">
            {currentPosition ? `${currentPosition.lat.toFixed(5)}, ${currentPosition.lng.toFixed(5)}` : 'Waiting for GPS...'}
          </div>
        </div>

        <div className="bg-black/40 p-2.5 rounded-xl border border-white/5">
          <div className="text-[10px] text-gray-400 uppercase flex items-center gap-1">
            <Navigation className="w-3 h-3 text-emerald-400" /> Speed
          </div>
          <div className="font-bold text-emerald-400 mt-0.5">
            {currentPosition?.speed !== undefined ? `${currentPosition.speed} km/h` : '0 km/h'}
          </div>
        </div>

        <div className="bg-black/40 p-2.5 rounded-xl border border-white/5">
          <div className="text-[10px] text-gray-400 uppercase flex items-center gap-1">
            <Route className="w-3 h-3 text-cyan-400" /> Travelled / Remaining
          </div>
          <div className="font-bold text-cyan-300 mt-0.5">
            {totalTravelledKm.toFixed(2)} km / {remainingKm.toFixed(2)} km
          </div>
        </div>

        <div className="bg-black/40 p-2.5 rounded-xl border border-white/5">
          <div className="text-[10px] text-gray-400 uppercase flex items-center gap-1">
            <Clock className="w-3 h-3 text-purple-400" /> Duration & Points
          </div>
          <div className="font-bold text-white mt-0.5">
            {formatElapsedTime(elapsedSeconds)} · <span className="text-cyan-400">{recordedPath.length} pts</span>
          </div>
        </div>
      </div>

      {/* Current Destination & Checkpoint Status Strip */}
      <div className="px-4 py-2.5 bg-black/50 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-300">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Current Destination: <strong className="text-white">{nextCheckpoint?.name || destination?.name || 'Destination'}</strong>
          </span>
          {areaLabels.length > 0 && (
            <span className="text-[11px] text-sky-300">
              Areas: <strong>{areaLabels.map((a) => a.name).join(' → ')}</strong>
            </span>
          )}
        </div>
        {checkpoints.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {checkpoints.map((cp, idx) => (
              <span
                key={cp.id || idx}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 border ${
                  cp.reached
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {cp.reached && <CheckCircle2 className="w-3 h-3" />}
                <span>
                  #{idx + 1} {cp.name}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
