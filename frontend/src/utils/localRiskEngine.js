/**
 * Client-side Explainable Risk Engine for VIGIL
 */

export function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return 0;
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) *
      Math.cos(lat2 * (Math.PI / 180)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function evaluateJourneyRisk(journey, locationUpdates = [], lastSafetyCheck = null, simulatedAnomalies = []) {
  let score = 0;
  const reasons = [];
  const now = new Date();

  if (journey.break_until && new Date(journey.break_until) > now) {
    return {
      riskScore: 5,
      riskLevel: 'GREEN',
      reasons: [{ code: 'BREAK_ACTIVE', text: 'Intentional Break Active (Alerts Suppressed)', score: 0 }],
      recommendedAction: 'Journey monitoring paused for break.',
      isBreakActive: true
    };
  }

  if (simulatedAnomalies && simulatedAnomalies.length > 0) {
    const anomalyWeights = {
      ROUTE_DEVIATION: [25, '+25 Route deviation detected'],
      PROLONGED_STOP: [20, '+20 Prolonged inactivity / stationary stop'],
      ETA_DELAY: [15, '+15 Significant ETA delay'],
      DIRECTION_CHANGE: [10, '+10 Sudden unexpected direction change'],
      MULTIPLE_ANOMALIES: [35, '+35 Concurrent risk anomalies detected']
    };
    simulatedAnomalies.forEach((code) => {
      if (anomalyWeights[code]) {
        const [pts, text] = anomalyWeights[code];
        score += pts;
        reasons.push({ code, text, score: pts });
      }
    });
  }

  if (locationUpdates.length >= 2 && simulatedAnomalies.length === 0) {
    const latest = locationUpdates[locationUpdates.length - 1];
    const prev = locationUpdates[locationUpdates.length - 2];

    if (latest.speed !== undefined && latest.speed < 0.5) {
      const stationaryTimeMs = now.getTime() - new Date(latest.timestamp).getTime();
      if (stationaryTimeMs > 300000) {
        score += 20;
        reasons.push({ code: 'PROLONGED_STOP', text: '+20 Prolonged inactivity stop (>5 mins)', score: 20 });
      }
    }

    if (journey.destination?.lat && journey.destination?.lng) {
      const currentDist = calculateDistanceKm(
        latest.latitude,
        latest.longitude,
        journey.destination.lat,
        journey.destination.lng
      );
      const prevDist = calculateDistanceKm(
        prev.latitude,
        prev.longitude,
        journey.destination.lat,
        journey.destination.lng
      );
      if (currentDist > prevDist + 0.3) {
        score += 15;
        reasons.push({ code: 'MOVING_AWAY', text: '+15 Path moving away from destination', score: 15 });
      }
    }
  }

  if (lastSafetyCheck && lastSafetyCheck.status === 'PENDING') {
    const checkAgeSec = (now.getTime() - new Date(lastSafetyCheck.timestamp).getTime()) / 1000;
    if (checkAgeSec > 20) {
      score += 20;
      reasons.push({ code: 'NO_SAFETY_RESPONSE', text: '+20 Unanswered safety check prompt', score: 20 });
    }
  }

  const latestLoc = locationUpdates[locationUpdates.length - 1];
  if (latestLoc && latestLoc.battery !== undefined && latestLoc.battery <= 15) {
    score += 10;
    reasons.push({ code: 'LOW_BATTERY', text: '+10 Critical device battery (<=15%)', score: 10 });
  }

  score = Math.min(100, Math.max(0, score));

  let riskLevel = 'GREEN';
  let recommendedAction = 'Journey proceeding normally. Routine safety monitoring active.';
  if (score >= 70) {
    riskLevel = 'RED';
    recommendedAction = 'HIGH RISK ALERT: Immediate Safety Check dispatched. Guardian notification triggered.';
  } else if (score >= 40) {
    riskLevel = 'AMBER';
    recommendedAction = 'UNUSUAL BEHAVIOUR: Dispatching automated safety status request to user.';
  }

  return {
    riskScore: score,
    riskLevel,
    reasons: reasons.length > 0 ? reasons : [{ code: 'NORMAL', text: 'All journey signals normal', score: 0 }],
    recommendedAction,
    evaluatedAt: now.toISOString()
  };
}
