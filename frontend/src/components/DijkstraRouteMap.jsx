import React, { useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  Navigation,
  Play,
  Pause,
  RotateCcw,
  SkipForward,
  Radio,
  ShieldAlert,
  AlertTriangle,
  Route,
  CheckCircle2,
  GitBranch,
  BellRing
} from 'lucide-react';
import {
  GRID_ROWS,
  GRID_COLS,
  buildRoadGrid,
  runDijkstra,
  projectCoordToGridNode,
  nodeId
} from '../utils/dijkstraMap';
import { api } from '../services/api';

const SVG_W = 800;
const SVG_H = 420;
const PAD_X = 64;
const PAD_Y = 56;

function gridToSvg(id) {
  const [r, c] = id.split(',').map(Number);
  const x = PAD_X + (c / (GRID_COLS - 1)) * (SVG_W - PAD_X * 2);
  const y = PAD_Y + (r / (GRID_ROWS - 1)) * (SVG_H - PAD_Y * 2);
  return { x, y, r, c };
}

function pathToPoints(pathIds) {
  return pathIds
    .map((id) => {
      const { x, y } = gridToSvg(id);
      return `${x},${y}`;
    })
    .join(' ');
}

function interpolateCoord(id, startLocation, destination) {
  const [r, c] = id.split(',').map(Number);
  const sLat = startLocation?.lat ?? 12.9716;
  const sLng = startLocation?.lng ?? 77.5946;
  const dLat = destination?.lat ?? 12.9352;
  const dLng = destination?.lng ?? 77.6245;
  const t = c / (GRID_COLS - 1);
  const s = 1 - r / (GRID_ROWS - 1);
  return {
    lat: Number((sLat + (dLat - sLat) * ((t + s) / 2)).toFixed(5)),
    lng: Number((sLng + (dLng - sLng) * t).toFixed(5))
  };
}

export default function DijkstraRouteMap({
  journeyId = null,
  startLocation = { name: 'Origin', lat: 12.9716, lng: 77.5946 },
  destination = { name: 'Destination', lat: 12.9352, lng: 77.6245 },
  currentLocation = { lat: 12.9716, lng: 77.5946, name: 'Last Known Location' },
  locationHistory = [],
  isDeviated = false,
  isOffline = false,
  riskLevel = 'GREEN',
  speed = '28 km/h',
  interactive = true
}) {
  const graph = useMemo(() => buildRoadGrid(GRID_ROWS, GRID_COLS), []);

  const startId = useMemo(() => {
    const projected = projectCoordToGridNode(startLocation, startLocation, destination);
    return projected || nodeId(5, 1);
  }, [startLocation?.lat, startLocation?.lng, destination?.lat, destination?.lng]);

  const destId = useMemo(() => {
    const projected = projectCoordToGridNode(destination, startLocation, destination);
    if (projected === startId) return nodeId(1, GRID_COLS - 2);
    return projected || nodeId(1, GRID_COLS - 2);
  }, [startLocation?.lat, startLocation?.lng, destination?.lat, destination?.lng, startId]);

  // Original Dijkstra shortest path from Start -> Destination
  const originalDijkstra = useMemo(() => runDijkstra(graph, startId, destId), [graph, startId, destId]);

  // Active target path (updates when user confirms a new off-Dijkstra path)
  const [activePath, setActivePath] = useState(originalDijkstra.path);
  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(interactive && !isOffline);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(() => new Date().toLocaleTimeString());

  // Recorded path nodes & off-Dijkstra confirmation notification state
  const [recordedNodes, setRecordedNodes] = useState([startId]);
  const [pendingOffPathNode, setPendingOffPathNode] = useState(null);
  const [confirmedNewPathsCount, setConfirmedNewPathsCount] = useState(0);
  const [confirmationToast, setConfirmationToast] = useState('');

  // Reset when start/destination changes
  useEffect(() => {
    setActivePath(originalDijkstra.path);
    setStepIdx(0);
    setRecordedNodes([startId]);
    setPendingOffPathNode(null);
    setConfirmedNewPathsCount(0);
    setConfirmationToast('');
  }, [originalDijkstra.path, startId]);

  // Persist recorded path in localStorage
  useEffect(() => {
    const storageKey = `vigil_recorded_path_${journeyId || 'preview'}`;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          startId,
          destId,
          recordedNodes,
          confirmedNewPathsCount,
          updatedAt: new Date().toISOString()
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [recordedNodes, confirmedNewPathsCount, journeyId, startId, destId]);

  // Pause automatic movement when offline or waiting for confirmation
  useEffect(() => {
    if (isOffline || pendingOffPathNode) setIsPlaying(false);
  }, [isOffline, pendingOffPathNode]);

  // Animate person moving step-by-step along the active path and record each node
  useEffect(() => {
    if (!isPlaying || isOffline || pendingOffPathNode || activePath.length <= 1) return;
    const timer = setInterval(() => {
      setStepIdx((prev) => {
        const next = prev + 1 < activePath.length ? prev + 1 : 0;
        const nextNode = activePath[next];
        setRecordedNodes((rec) => (rec[rec.length - 1] === nextNode ? rec : [...rec, nextNode]));
        setLastUpdatedAt(new Date().toLocaleTimeString());
        return next;
      });
    }, 1500);
    return () => clearInterval(timer);
  }, [isPlaying, isOffline, pendingOffPathNode, activePath]);

  // Current / Last Known Node
  const currentNodeId = useMemo(() => {
    if (pendingOffPathNode) return pendingOffPathNode;
    const baseId = activePath[Math.min(stepIdx, activePath.length - 1)] || startId;
    if (!isDeviated) return baseId;
    const [r, c] = baseId.split(',').map(Number);
    const devR = r + 1 < GRID_ROWS ? r + 1 : Math.max(0, r - 1);
    return nodeId(devR, c);
  }, [pendingOffPathNode, activePath, stepIdx, startId, isDeviated]);

  // Live Dijkstra path from current node -> Destination
  const reroute = useMemo(
    () => runDijkstra(graph, currentNodeId, destId),
    [graph, currentNodeId, destId]
  );

  const sendOffPathNotification = (targetNodeId) => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification('VIGIL Path Change Confirmation', {
        body: `You moved to node (${targetNodeId}), off the Dijkstra route. Please confirm the new path.`
      });
    }
  };

  // Handle user clicking any intersection node on the map to change path
  const handleNodeClick = (clickedId) => {
    if (!interactive || isOffline) return;

    const isOnOriginalDijkstra = originalDijkstra.path.includes(clickedId);
    const isOnActivePath = activePath.includes(clickedId);

    setLastUpdatedAt(new Date().toLocaleTimeString());

    if (!isOnOriginalDijkstra && !isOnActivePath) {
      // User chose a path NOT selected by Dijkstra -> trigger confirmation notification
      setIsPlaying(false);
      setPendingOffPathNode(clickedId);
      setConfirmationToast('');
      sendOffPathNotification(clickedId);
    } else {
      const idx = activePath.indexOf(clickedId);
      if (idx !== -1) {
        setStepIdx(idx);
        setRecordedNodes((rec) => (rec[rec.length - 1] === clickedId ? rec : [...rec, clickedId]));
      }
    }
  };

  // Quick button to simulate taking an off-Dijkstra turn
  const handleSimulateOffDijkstraTurn = () => {
    if (!interactive || isOffline) return;
    const curr = activePath[Math.min(stepIdx, activePath.length - 1)] || startId;
    const [r, c] = curr.split(',').map(Number);
    const candidates = [
      nodeId(Math.min(GRID_ROWS - 1, r + 1), c),
      nodeId(Math.max(0, r - 1), c),
      nodeId(r, Math.min(GRID_COLS - 1, c + 1))
    ];
    const offNode = candidates.find((id) => !originalDijkstra.path.includes(id)) || candidates[0];
    handleNodeClick(offNode);
  };

  // Confirm new off-Dijkstra path, reroute from it, and record it
  const handleConfirmNewPath = async () => {
    if (!pendingOffPathNode) return;
    const chosenNode = pendingOffPathNode;
    const continuation = runDijkstra(graph, chosenNode, destId);
    const prefix = activePath.slice(0, Math.min(stepIdx + 1, activePath.length));
    const newFullPath = [...prefix, ...continuation.path];

    setActivePath(newFullPath);
    setStepIdx(prefix.length);
    setRecordedNodes((rec) => [...rec, chosenNode]);
    setConfirmedNewPathsCount((c) => c + 1);
    setPendingOffPathNode(null);
    setConfirmationToast(`Confirmed & recorded new path via (${chosenNode})`);

    const coords = interpolateCoord(chosenNode, startLocation, destination);
    await api.recordPathChange(journeyId, {
      nodeId: chosenNode,
      lat: coords.lat,
      lng: coords.lng,
      newPath: newFullPath
    });
  };

  // Reject off-Dijkstra turn and stay on Dijkstra path
  const handleReturnToDijkstra = () => {
    setPendingOffPathNode(null);
    setConfirmationToast('Returned to Dijkstra shortest path');
  };

  const liveCoords = useMemo(() => {
    if (currentLocation?.lat && locationHistory?.length > 1 && !pendingOffPathNode) {
      return { lat: currentLocation.lat, lng: currentLocation.lng };
    }
    return interpolateCoord(currentNodeId, startLocation, destination);
  }, [currentLocation, locationHistory?.length, pendingOffPathNode, currentNodeId, startLocation, destination]);

  const startPt = gridToSvg(startId);
  const destPt = gridToSvg(destId);
  const currPt = gridToSvg(currentNodeId);

  const liveColor = pendingOffPathNode
    ? '#F59E0B'
    : isOffline
    ? '#9CA3AF'
    : riskLevel === 'RED'
    ? '#EF4444'
    : riskLevel === 'AMBER' || isDeviated
    ? '#F59E0B'
    : '#3B82F6';

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-2xl overflow-hidden glass-panel border border-white/10 shadow-2xl flex flex-col bg-[#0B1120]">
      {/* Top HUD */}
      <div className="px-4 py-3 bg-black/40 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[11px] font-bold flex items-center gap-1.5">
            <Route className="w-3.5 h-3.5" />
            <span>DIJKSTRA SHORTEST PATH</span>
          </span>

          <span className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-semibold flex items-center gap-1.5 text-white">
            <Radio className={`w-3.5 h-3.5 ${isOffline ? 'text-amber-400' : 'text-emerald-400 animate-pulse'}`} />
            <span>{isOffline ? 'LAST KNOWN LOCATION (OFFLINE)' : 'RECORDING PATH'}</span>
          </span>

          <span
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 ${
              riskLevel === 'RED'
                ? 'bg-red-500/20 text-red-400 border-red-500/40'
                : riskLevel === 'AMBER' || isDeviated || pendingOffPathNode
                ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{riskLevel}</span>
          </span>
        </div>

        {/* Playback & Off-Route Controls */}
        <div className="flex items-center gap-2 text-xs">
          {interactive && (
            <button
              type="button"
              onClick={handleSimulateOffDijkstraTurn}
              disabled={isOffline || Boolean(pendingOffPathNode)}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-semibold flex items-center gap-1 disabled:opacity-40"
              title="Simulate taking a path not selected by Dijkstra"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Change Path</span>
            </button>
          )}

          {interactive && (
            <div className="flex items-center gap-1 bg-white/5 p-1 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                disabled={isOffline || Boolean(pendingOffPathNode)}
                className="p-1.5 rounded hover:bg-white/10 text-cyan-400 disabled:opacity-40"
                title={isPlaying ? 'Pause movement' : 'Play movement'}
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = stepIdx + 1 < activePath.length ? stepIdx + 1 : 0;
                  setStepIdx(next);
                  const nextNode = activePath[next];
                  setRecordedNodes((rec) => (rec[rec.length - 1] === nextNode ? rec : [...rec, nextNode]));
                  setLastUpdatedAt(new Date().toLocaleTimeString());
                }}
                disabled={isOffline || Boolean(pendingOffPathNode)}
                className="p-1.5 rounded hover:bg-white/10 text-gray-200 disabled:opacity-40"
                title="Step forward"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePath(originalDijkstra.path);
                  setStepIdx(0);
                  setRecordedNodes([startId]);
                  setPendingOffPathNode(null);
                  setConfirmationToast('');
                  setLastUpdatedAt(new Date().toLocaleTimeString());
                }}
                className="p-1.5 rounded hover:bg-white/10 text-gray-200"
                title="Reset to Dijkstra start"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* SVG Dijkstra Road Network Canvas */}
      <div className="relative flex-1 w-full bg-[#090E1A] overflow-hidden">
        <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="w-full h-full min-h-[260px]" preserveAspectRatio="xMidYMid meet">
          <defs>
            <linearGradient id="traveledGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#3B82F6" />
            </linearGradient>
          </defs>

          {/* Road Grid Edges */}
          {Array.from(graph.nodes.values()).map((n) => {
            const p1 = gridToSvg(n.id);
            const neighbors = graph.adj.get(n.id) || [];
            return neighbors.map((edge) => {
              if (n.id > edge.to) return null;
              const p2 = gridToSvg(edge.to);
              return (
                <line
                  key={`${n.id}-${edge.to}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="rgba(148, 163, 184, 0.16)"
                  strokeWidth="2.5"
                />
              );
            });
          })}

          {/* Original Dijkstra Optimal Path (Start -> Destination) */}
          <polyline
            points={pathToPoints(originalDijkstra.path)}
            fill="none"
            stroke="rgba(6, 182, 212, 0.35)"
            strokeWidth="6"
            strokeDasharray="8 6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Live Dijkstra Remaining / Rerouted Path (Last Known Location -> Destination) */}
          <polyline
            points={pathToPoints(reroute.path)}
            fill="none"
            stroke={pendingOffPathNode || isDeviated ? '#F59E0B' : '#06B6D4'}
            strokeWidth="4"
            strokeDasharray="6 4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Recorded Moving Way Path */}
          {recordedNodes.length >= 2 && (
            <polyline
              points={pathToPoints(recordedNodes)}
              fill="none"
              stroke="url(#traveledGrad)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Clickable Road Intersection Nodes */}
          {Array.from(graph.nodes.values()).map((n) => {
            const p = gridToSvg(n.id);
            const isDijkstraNode = originalDijkstra.path.includes(n.id);
            return (
              <circle
                key={n.id}
                cx={p.x}
                cy={p.y}
                r={interactive ? 5.5 : 3}
                fill={isDijkstraNode ? 'rgba(6, 182, 212, 0.45)' : 'rgba(148, 163, 184, 0.3)'}
                className={interactive ? 'cursor-pointer hover:fill-amber-400 transition-colors' : ''}
                onClick={() => handleNodeClick(n.id)}
              >
                <title>{`Node (${n.id})${isDijkstraNode ? ' - Dijkstra Path' : ' - Off-Dijkstra Node (Click to change path)'}`}</title>
              </circle>
            );
          })}

          {/* Start Origin Pin */}
          <g transform={`translate(${startPt.x}, ${startPt.y})`}>
            <circle r="9" fill="#10B981" stroke="#FFFFFF" strokeWidth="2.5" />
            <text y="22" textAnchor="middle" fill="#10B981" fontSize="10" fontWeight="bold">
              START
            </text>
          </g>

          {/* Destination Pin */}
          <g transform={`translate(${destPt.x}, ${destPt.y})`}>
            <circle r="9" fill="#EF4444" stroke="#FFFFFF" strokeWidth="2.5" />
            <text y="-15" textAnchor="middle" fill="#EF4444" fontSize="10" fontWeight="bold">
              DESTINATION
            </text>
          </g>

          {/* Person's Current / Last Known Location Marker */}
          <g
            transform={`translate(${currPt.x}, ${currPt.y})`}
            style={{ transition: 'transform 0.5s ease-in-out' }}
          >
            {!isOffline && (
              <circle
                r="22"
                fill="none"
                stroke={liveColor}
                strokeWidth="2"
                opacity="0.6"
                className="animate-ping"
              />
            )}
            <circle r="11" fill={liveColor} stroke="#FFFFFF" strokeWidth="3" />
            <text y="-18" textAnchor="middle" fill="#E2E8F0" fontSize="10" fontWeight="bold">
              {pendingOffPathNode ? 'NEW PATH?' : isOffline ? 'LAST KNOWN LOC' : 'PERSON'}
            </text>
          </g>
        </svg>

        {/* Off-Dijkstra Path Change Confirmation Notification */}
        {pendingOffPathNode && (
          <div className="absolute top-3 left-3 right-3 z-20 bg-slate-950/95 border border-amber-500/60 backdrop-blur-xl p-4 rounded-2xl shadow-2xl flex flex-wrap items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 shrink-0">
                <BellRing className="w-5 h-5 animate-bounce" />
              </div>
              <div className="text-xs space-y-0.5">
                <div className="font-extrabold text-amber-300 uppercase tracking-wider">
                  Path Change Confirmation Required
                </div>
                <p className="text-gray-200">
                  You selected intersection <strong className="text-white">({pendingOffPathNode})</strong>, which is{' '}
                  <strong className="text-amber-300">not on the Dijkstra shortest path</strong>. Confirm to record this new path?
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmNewPath}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Confirm & Record New Path</span>
              </button>
              <button
                type="button"
                onClick={handleReturnToDijkstra}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-gray-200 font-semibold text-xs"
              >
                Return to Dijkstra
              </button>
            </div>
          </div>
        )}

        {/* Confirmation Toast */}
        {!pendingOffPathNode && confirmationToast && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-emerald-500/20 border border-emerald-500/50 backdrop-blur-md px-3.5 py-1.5 rounded-xl text-emerald-300 font-semibold text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{confirmationToast}</span>
          </div>
        )}

        {isDeviated && !pendingOffPathNode && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-amber-500/20 border border-amber-500/50 backdrop-blur-md px-3 py-1.5 rounded-xl text-amber-300 font-semibold text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span>Deviation Detected — Dijkstra Rerouting Active</span>
          </div>
        )}
      </div>

      {/* Bottom Legend, Recorded Path Count & Last Known Location */}
      <div className="bg-[#080C16] border-t border-white/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-gray-300">
        <div className="flex flex-wrap items-center gap-2">
          <MapPin className="w-4 h-4 text-cyan-400" />
          <span className="font-semibold text-white">Last Known Location:</span>
          <span className="font-mono text-cyan-300">
            ({liveCoords.lat.toFixed(4)}, {liveCoords.lng.toFixed(4)})
          </span>
          <span className="text-gray-500 text-[11px]">@ {lastUpdatedAt}</span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-gray-400">
          <span>
            Recorded Nodes: <strong className="text-emerald-400">{recordedNodes.length}</strong>
          </span>
          <span>
            New Paths Confirmed: <strong className="text-amber-400">{confirmedNewPathsCount}</strong>
          </span>
          <span className="flex items-center gap-1">
            <Navigation className="w-3 h-3 text-blue-400" />
            <span>{speed}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
