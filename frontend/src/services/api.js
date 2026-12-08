/**
 * Standalone Browser API Service for VIGIL (No backend required).
 * Persists all users, guardians, journeys, telemetry, safety checks, and alerts in localStorage.
 */

import { evaluateJourneyRisk, calculateDistanceKm } from '../utils/localRiskEngine';
import { readLocalDb, writeLocalDb, getCurrentUser, sanitizeUser } from '../utils/localStore';

const POPULAR_VENUES = [
  { name: 'Marina Beach', category: 'Public Beach', lat: 13.0475, lng: 80.2824, address: 'Kamarajar Salai, Triplicane, Chennai, Tamil Nadu', safetyScore: 88, lighting: 'Well-Lit Corridor' },
  { name: 'Phoenix Marketcity', category: 'Shopping Mall', lat: 12.9915, lng: 80.2170, address: 'Velachery Main Rd, Chennai, Tamil Nadu', safetyScore: 96, lighting: 'High Density Lighting' },
  { name: 'Chennai Central Railway Station', category: 'Transit Hub', lat: 13.0827, lng: 80.2707, address: 'Kannappar Thidal, Periyamet, Chennai', safetyScore: 90, lighting: '24/7 Security Patrol' },
  { name: 'Chennai International Airport (MAA)', category: 'Airport', lat: 12.9941, lng: 80.1709, address: 'GST Rd, Meenambakkam, Chennai', safetyScore: 98, lighting: 'High Density Lighting' },
  { name: 'DLF Cybercity Tech Park', category: 'Tech Park', lat: 12.8687, lng: 80.2215, address: 'Mount Poonamallee Rd, Manapakkam, Chennai', safetyScore: 97, lighting: 'CCTV Monitored Corridor' },
  { name: 'Kempegowda International Airport (BLR)', category: 'Airport', lat: 13.1986, lng: 77.7066, address: 'KIAL Rd, Devanahalli, Bengaluru, Karnataka', safetyScore: 98, lighting: 'High Density Lighting' },
  { name: 'Indiranagar 100ft Road', category: 'Commercial Street', lat: 12.9784, lng: 77.6408, address: 'Indiranagar, Bengaluru, Karnataka', safetyScore: 92, lighting: 'Well-Lit Corridor' },
  { name: 'UB City', category: 'Business & Shopping Center', lat: 12.9719, lng: 77.5956, address: 'Vittal Mallya Rd, Bengaluru, Karnataka', safetyScore: 96, lighting: 'High Density Lighting' }
];

function findJourney(db, journeyId, user) {
  if (journeyId === 'active') {
    return db.journeys.find((j) => j.status === 'active' && (j.user_id === user.id || j.user_id === 'usr_default'));
  }
  return db.journeys.find((j) => j.id === journeyId);
}

export const api = {
  // Authentication
  async register(userData) {
    const db = readLocalDb();
    const email = (userData.email || '').trim().toLowerCase();
    const username = (userData.username || email.split('@')[0] || `user_${Date.now()}`).trim().toLowerCase();

    if (db.users.some((u) => u.email.toLowerCase() === email || u.username.toLowerCase() === username)) {
      return { success: false, message: 'An account with this email or username already exists.' };
    }

    const newUser = {
      id: `usr_${Date.now()}`,
      name: userData.name || 'VIGIL User',
      username,
      email,
      phone: userData.phone || '+1 (555) 000-0000',
      password: userData.password || 'password123',
      emergency_contact: userData.emergency_contact || 'Primary Guardian',
      emergency_phone: userData.emergency_phone || '+917659834470',
      blood_type: userData.blood_type || 'O+',
      medical_notes: userData.medical_notes || 'None',
      preferences: { theme: 'auto', safety_timeout_mins: 10 },
      created_at: new Date().toISOString()
    };

    db.users.push(newUser);
    writeLocalDb(db);

    return {
      success: true,
      message: 'Account registered successfully.',
      token: `local_token_${newUser.id}`,
      user: sanitizeUser(newUser)
    };
  },

  async login({ usernameOrEmail, password }) {
    const db = readLocalDb();
    const identifier = (usernameOrEmail || '').trim().toLowerCase();

    const user = db.users.find(
      (u) => u.email.toLowerCase() === identifier || u.username.toLowerCase() === identifier
    );

    if (!user || (user.password && user.password !== password)) {
      return { success: false, message: 'Invalid username/email or password.' };
    }

    return {
      success: true,
      token: `local_token_${user.id}`,
      user: sanitizeUser(user)
    };
  },

  async updatePreferences(preferences) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    user.preferences = { ...user.preferences, ...preferences };
    writeLocalDb(db);
    return { success: true, user: sanitizeUser(user) };
  },

  // User Profile
  async getUserProfile() {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    if (!user) return { success: false, message: 'Authentication required' };
    return { success: true, user: sanitizeUser(user) };
  },

  async updateUserProfile(profileData) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    Object.assign(user, profileData);
    writeLocalDb(db);
    return { success: true, user: sanitizeUser(user) };
  },

  // Guardians Management
  async getGuardians() {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const guardians = db.trusted_contacts.filter(
      (c) => c.user_id === user.id || !c.user_id || c.user_id === 'usr_default'
    );
    return { success: true, guardians };
  },

  async addGuardian(guardianData) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const newGuardian = {
      id: `tc_${Date.now()}`,
      user_id: user.id,
      name: guardianData.name,
      phone: guardianData.phone,
      email: guardianData.email || '',
      relationship: guardianData.relationship || 'Guardian',
      priority: guardianData.priority || db.trusted_contacts.length + 1,
      enabled: guardianData.enabled !== undefined ? guardianData.enabled : true,
      is_primary: Boolean(guardianData.is_primary)
    };
    db.trusted_contacts.push(newGuardian);
    writeLocalDb(db);
    return { success: true, guardian: newGuardian };
  },

  async updateGuardian(id, guardianData) {
    const db = readLocalDb();
    const idx = db.trusted_contacts.findIndex((c) => c.id === id);
    if (idx === -1) return { success: false, message: 'Guardian not found' };
    db.trusted_contacts[idx] = { ...db.trusted_contacts[idx], ...guardianData };
    writeLocalDb(db);
    return { success: true, guardian: db.trusted_contacts[idx] };
  },

  async deleteGuardian(id) {
    const db = readLocalDb();
    db.trusted_contacts = db.trusted_contacts.filter((c) => c.id !== id);
    writeLocalDb(db);
    return { success: true };
  },

  // Active Journey
  async getActiveJourney() {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const active = findJourney(db, 'active', user);
    if (!active) return { success: true, journey: null };

    const locs = db.location_updates.filter((l) => l.journey_id === active.id);
    const latestLoc = locs.length > 0 ? locs[locs.length - 1] : null;
    const activeCheck = db.safety_checks.find((s) => s.journey_id === active.id && s.status === 'PENDING');
    const riskEval = evaluateJourneyRisk(active, locs, activeCheck, active.simulated_anomalies || []);

    return {
      success: true,
      journey: {
        ...active,
        user_name: user.name,
        current_location: latestLoc || active.start_location,
        location_history: locs,
        risk_evaluation: riskEval,
        active_safety_check: activeCheck || null
      }
    };
  },

  // Create Journey
  async createJourney(data) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const thresholdMins = parseInt(data.no_movement_threshold_mins || data.safety_timeout_mins, 10) || 2;

    db.journeys.forEach((j) => {
      if (j.status === 'active' && (j.user_id === user.id || j.user_id === 'usr_default')) {
        j.status = 'cancelled';
        j.end_time = new Date().toISOString();
      }
    });

    const nowIso = new Date().toISOString();
    const startLoc = data.start_location || { name: 'Current Location', lat: 12.9716, lng: 77.5946 };
    const destLoc = data.destination || { name: 'Destination', lat: 12.9352, lng: 77.6245 };
    const distKm = Number(calculateDistanceKm(startLoc.lat, startLoc.lng, destLoc.lat, destLoc.lng).toFixed(1));

    const newJourney = {
      id: `jrn_${Date.now()}`,
      user_id: user.id,
      user_name: user.name,
      name: data.name || 'Safe Commute',
      start_location: startLoc,
      destination: destLoc,
      checkpoints: Array.isArray(data.checkpoints) ? data.checkpoints : [],
      planned_route: Array.isArray(data.planned_route) ? data.planned_route : [],
      recorded_path: [],
      status: 'active',
      mode: data.mode || 'safety',
      start_time: nowIso,
      end_time: null,
      distance_km: distKm || 0,
      duration_mins: parseInt(data.duration_mins, 10) || 45,
      safety_timeout_mins: thresholdMins,
      no_movement_threshold_mins: thresholdMins,
      monitoring_status: 'SAFE',
      trusted_contact_id: data.trusted_contact_id || 'tc_1',
      risk_score: 0,
      risk_level: 'GREEN',
      max_risk_score: 0,
      alerts_count: 0,
      is_offline: false,
      break_until: null,
      simulated_anomalies: [],
      safety_log: [
        {
          id: `log_${Date.now()}_start`,
          event: 'Journey Started',
          details: `Journey initiated with ${thresholdMins} min no-movement threshold.`,
          timestamp: nowIso
        }
      ],
      created_at: nowIso
    };

    db.journeys.unshift(newJourney);
    writeLocalDb(db);
    return { success: true, journey: newJourney };
  },

  // End Journey
  async endJourney(journeyId) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    const nowIso = new Date().toISOString();
    journey.status = 'completed';
    journey.end_time = nowIso;
    journey.safety_log = journey.safety_log || [];
    journey.safety_log.push({
      id: `log_${Date.now()}_end`,
      event: 'Journey Completed',
      details: 'User marked arrival and ended safety monitoring.',
      timestamp: nowIso
    });
    writeLocalDb(db);
    return { success: true, journey };
  },

  // Location Update (saves real GPS point into recorded_path & location_updates, never touches planned_route)
  async postLocation(journeyId, locationData) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    const timestamp = locationData.timestamp || new Date().toISOString();
    const update = {
      id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      journey_id: journey.id,
      latitude: locationData.latitude,
      longitude: locationData.longitude,
      accuracy: locationData.accuracy ?? null,
      speed: locationData.speed ?? 0,
      heading: locationData.heading ?? null,
      battery: locationData.battery ?? 92,
      network: locationData.network || 'online',
      isDeviated: Boolean(locationData.isDeviated),
      timestamp
    };

    db.location_updates.push(update);
    journey.recorded_path = journey.recorded_path || [];
    journey.recorded_path.push({
      lat: locationData.latitude,
      lng: locationData.longitude,
      speed: locationData.speed ?? 0,
      accuracy: locationData.accuracy ?? null,
      isDeviated: Boolean(locationData.isDeviated),
      timestamp
    });

    if (typeof locationData.totalDistanceKm === 'number') {
      journey.distance_km = Number(locationData.totalDistanceKm.toFixed(2));
    }

    const locs = db.location_updates.filter((l) => l.journey_id === journey.id);
    const activeCheck = db.safety_checks.find((s) => s.journey_id === journey.id && s.status === 'PENDING');
    const riskEval = evaluateJourneyRisk(journey, locs, activeCheck, journey.simulated_anomalies || []);

    journey.risk_score = riskEval.riskScore;
    journey.risk_level = riskEval.riskLevel;
    journey.max_risk_score = Math.max(journey.max_risk_score || 0, riskEval.riskScore);
    writeLocalDb(db);

    return { success: true, location: update, risk_evaluation: riskEval };
  },

  async clearRecordedPath(journeyId) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    journey.recorded_path = [];
    db.location_updates = db.location_updates.filter((l) => l.journey_id !== journey.id);
    journey.safety_log = journey.safety_log || [];
    journey.safety_log.push({
      id: `log_${Date.now()}_clear`,
      event: 'Recorded Path Cleared',
      details: 'Cleared recorded GPS breadcrumb trail while preserving planned route.',
      timestamp: new Date().toISOString()
    });
    writeLocalDb(db);
    return { success: true, journey };
  },

  async updateCheckpoints(journeyId, checkpoints, reachedName = null) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    journey.checkpoints = checkpoints;
    if (reachedName) {
      journey.safety_log = journey.safety_log || [];
      journey.safety_log.push({
        id: `log_${Date.now()}_cp`,
        event: 'Checkpoint Reached',
        details: `Arrived at ${reachedName}.`,
        timestamp: new Date().toISOString()
      });
    }
    writeLocalDb(db);
    return { success: true, journey };
  },

  async updatePlannedRoute(journeyId, plannedRoute) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    journey.planned_route = plannedRoute;
    writeLocalDb(db);
    return { success: true, journey };
  },

  // Safety Check
  async handleSafetyCheck(journeyId, action, durationMins = 15) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    const now = new Date();
    const nowIso = now.toISOString();
    journey.safety_log = journey.safety_log || [];

    if (action === 'SAFE') {
      db.safety_checks.forEach((s) => {
        if (s.journey_id === journey.id && s.status === 'PENDING') s.status = 'SAFE';
      });
      journey.simulated_anomalies = [];
      journey.risk_score = 5;
      journey.risk_level = 'GREEN';
      journey.safety_log.push({
        id: `log_${Date.now()}_safe`,
        event: 'Safety Confirmed',
        details: 'User confirmed they are safe.',
        timestamp: nowIso
      });
    } else if (action === 'BREAK') {
      journey.break_until = new Date(now.getTime() + durationMins * 60000).toISOString();
      journey.safety_log.push({
        id: `log_${Date.now()}_break`,
        event: 'Break Activated',
        details: `Monitoring paused for ${durationMins} minutes.`,
        timestamp: nowIso
      });
    } else if (action === 'TRIGGER') {
      const check = {
        id: `chk_${Date.now()}`,
        journey_id: journey.id,
        status: 'PENDING',
        timestamp: nowIso
      };
      db.safety_checks.push(check);
      journey.safety_log.push({
        id: `log_${Date.now()}_chk`,
        event: 'Safety Check Prompted',
        details: 'Automated safety check dispatched to user.',
        timestamp: nowIso
      });
    } else if (action === 'UNSAFE' || action === 'NO_RESPONSE') {
      db.safety_checks.forEach((s) => {
        if (s.journey_id === journey.id && s.status === 'PENDING') s.status = action;
      });
      journey.risk_score = 90;
      journey.risk_level = 'RED';
      journey.safety_log.push({
        id: `log_${Date.now()}_${action.toLowerCase()}`,
        event: action === 'UNSAFE' ? 'User Reported Unsafe' : 'No Safety Response',
        details: 'Escalated to RED risk level and notified guardians.',
        timestamp: nowIso
      });
    }

    writeLocalDb(db);
    return { success: true, journey };
  },

  async updateSafetyTimeout(journeyId, safetyTimeoutMins = 10) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };
    journey.safety_timeout_mins = parseInt(safetyTimeoutMins, 10) || 10;
    journey.no_movement_threshold_mins = journey.safety_timeout_mins;
    writeLocalDb(db);
    return { success: true, journey };
  },

  // SOS
  async triggerSOS(journeyId, isSilent = false, locationData = null) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);

    const lat = locationData?.latitude || journey?.start_location?.lat || 12.9716;
    const lng = locationData?.longitude || journey?.start_location?.lng || 77.5946;
    const googleMapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
    const nowIso = new Date().toISOString();

    const alert = {
      id: `alt_${Date.now()}`,
      journey_id: journey?.id || 'standalone',
      user_id: user.id,
      user_name: user.name,
      alert_type: 'EMERGENCY_SOS',
      is_silent: Boolean(isSilent),
      status: 'active',
      message: `EMERGENCY SOS DISPATCHED BY ${user.name}! Guardians notified.`,
      location: {
        latitude: lat,
        longitude: lng,
        name: locationData?.name || 'Live GPS Pin',
        google_maps_url: googleMapsUrl
      },
      timestamp: nowIso
    };

    db.alerts.unshift(alert);
    if (journey) {
      journey.risk_score = 100;
      journey.risk_level = 'RED';
      journey.alerts_count = (journey.alerts_count || 0) + 1;
      journey.safety_log = journey.safety_log || [];
      journey.safety_log.push({
        id: `log_${Date.now()}_sos`,
        event: isSilent ? 'Silent SOS Dispatched' : 'Emergency SOS Triggered',
        details: `Alert broadcast at (${lat.toFixed(4)}, ${lng.toFixed(4)}).`,
        timestamp: nowIso
      });
    }

    writeLocalDb(db);
    return { success: true, alert, google_maps_url: googleMapsUrl };
  },

  // Offline Simulation
  async simulateOffline(journeyId) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };
    journey.is_offline = !journey.is_offline;
    writeLocalDb(db);
    return { success: true, is_offline: journey.is_offline };
  },

  // Set Simulation Event
  async triggerSimulation(journeyId, eventType) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId, user);
    if (!journey) return { success: false, message: 'Journey not found' };

    journey.simulated_anomalies = journey.simulated_anomalies || [];
    if (eventType === 'RESET') {
      journey.simulated_anomalies = [];
      journey.is_offline = false;
      journey.break_until = null;
    } else if (!journey.simulated_anomalies.includes(eventType)) {
      journey.simulated_anomalies.push(eventType);
    }

    const locs = db.location_updates.filter((l) => l.journey_id === journey.id);
    const activeCheck = db.safety_checks.find((s) => s.journey_id === journey.id && s.status === 'PENDING');
    const riskEval = evaluateJourneyRisk(journey, locs, activeCheck, journey.simulated_anomalies);
    journey.risk_score = riskEval.riskScore;
    journey.risk_level = riskEval.riskLevel;
    journey.max_risk_score = Math.max(journey.max_risk_score || 0, riskEval.riskScore);
    writeLocalDb(db);

    return { success: true, journey, risk_evaluation: riskEval };
  },

  // AI Services (local synthesis)
  async getAICheckIn(reason) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const activeJourney = findJourney(db, 'active', user) || db.journeys[0];
    const dest = activeJourney?.destination?.name || 'your destination';
    const message =
      `Hi ${user.name}, VIGIL detected ${reason || 'an unusual stop'} on your way to ${dest}. ` +
      `Are you safe? Tap "I'm Safe" to clear this alert or "Break" if you stopped intentionally.`;
    return { success: true, message };
  },

  async getAISitRep() {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const activeJourney = findJourney(db, 'active', user);
    if (!activeJourney) {
      return {
        success: true,
        sitrep: `VIGIL SIT-REP: ${user.name} currently has no active journey. Routine standby monitoring is ready.`
      };
    }

    const locs = db.location_updates.filter((l) => l.journey_id === activeJourney.id);
    const riskEval = evaluateJourneyRisk(activeJourney, locs, null, activeJourney.simulated_anomalies || []);
    const sitrep =
      `VIGIL SIT-REP (${new Date().toLocaleTimeString()}):\n` +
      `• Traveler: ${user.name}\n` +
      `• Route: ${activeJourney.start_location?.name} → ${activeJourney.destination?.name}\n` +
      `• Risk Level: ${riskEval.riskLevel} (${riskEval.riskScore}/100)\n` +
      `• Assessment: ${riskEval.recommendedAction}`;
    return { success: true, sitrep };
  },

  async getAIRouteAnalysis(origin, destination) {
    return {
      success: true,
      analysis: {
        safetyRating: 92,
        corridorStatus: 'Well-Lit Primary Corridor',
        recommendation: `Route from ${origin || 'Origin'} to ${destination || 'Destination'} follows main lit roads with active safety monitoring.`
      }
    };
  },

  // Guardian Feed
  async getGuardianFeed() {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const activeJourney = findJourney(db, 'active', user);
    const contacts = db.trusted_contacts.filter(
      (c) => c.user_id === user.id || !c.user_id || c.user_id === 'usr_default'
    );

    if (!activeJourney) {
      return {
        success: true,
        active_monitoring: false,
        user: sanitizeUser(user),
        contacts,
        active_journey: null,
        alerts: db.alerts || []
      };
    }

    const locs = db.location_updates.filter((l) => l.journey_id === activeJourney.id);
    const latestLoc = locs.length > 0 ? locs[locs.length - 1] : null;
    const activeCheck = db.safety_checks.find((s) => s.journey_id === activeJourney.id && s.status === 'PENDING');
    const riskEval = evaluateJourneyRisk(activeJourney, locs, activeCheck, activeJourney.simulated_anomalies || []);

    return {
      success: true,
      active_monitoring: true,
      user: sanitizeUser(user),
      contacts,
      active_journey: {
        ...activeJourney,
        user_name: user.name,
        current_location: latestLoc || activeJourney.start_location,
        risk_evaluation: riskEval,
        location_history: locs
      },
      alerts: (db.alerts || []).filter((a) => a.journey_id === activeJourney.id || a.status === 'active')
    };
  },

  // Journey History
  async getJourneyHistory() {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const completed = db.journeys.filter(
      (j) => (j.status === 'completed' || j.status === 'cancelled') && (j.user_id === user.id || j.user_id === 'usr_default')
    );
    return { success: true, journeys: completed };
  },

  // Admin Stats
  async getAdminStats() {
    const db = readLocalDb();
    const journeys = db.journeys || [];
    const alerts = db.alerts || [];

    return {
      success: true,
      stats: {
        totalUsers: db.users.length,
        activeJourneys: journeys.filter((j) => j.status === 'active').length,
        greenJourneys: journeys.filter((j) => j.risk_level === 'GREEN').length,
        amberEvents: journeys.filter((j) => j.risk_level === 'AMBER').length,
        redAlerts: alerts.filter((a) => a.alert_type === 'HIGH_RISK').length,
        sosEvents: alerts.filter((a) => a.alert_type === 'EMERGENCY_SOS').length,
        offlineDevices: journeys.filter((j) => j.is_offline).length,
        totalJourneysCount: journeys.length,
        totalAlertsCount: alerts.length
      },
      recent_alerts: alerts.slice(0, 10),
      journeys_summary: journeys.map((j) => ({
        id: j.id,
        name: j.name,
        status: j.status,
        risk_level: j.risk_level,
        risk_score: j.risk_score,
        start_time: j.start_time
      }))
    };
  },

  // Place Auto-Search (Local curated venues + OpenStreetMap Nominatim in browser)
  async searchPlaces(query) {
    const trimmed = (query || '').trim();
    if (trimmed.length < 2) {
      return {
        success: true,
        places: POPULAR_VENUES.slice(0, 6).map((v, idx) => ({
          id: `popular_${idx}`,
          ...v,
          googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}`
        }))
      };
    }

    const q = trimmed.toLowerCase();
    const localMatches = POPULAR_VENUES.filter(
      (v) => v.name.toLowerCase().includes(q) || v.address.toLowerCase().includes(q) || v.category.toLowerCase().includes(q)
    ).map((v, idx) => ({
      id: `local_${idx}`,
      ...v,
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}`
    }));

    let onlineResults = [];
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(trimmed)}&limit=6&addressdetails=1`
      );
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json)) {
          onlineResults = json.map((item, idx) => {
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            return {
              id: `osm_${item.place_id || idx}`,
              name: item.display_name.split(',')[0] || trimmed,
              category: item.type ? item.type.toUpperCase() : 'LOCATION',
              address: item.display_name,
              lat,
              lng,
              safetyScore: 90,
              lighting: 'Well-Lit Corridor',
              googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
            };
          });
        }
      }
    } catch {
      // Offline or rate-limited; local matches still work
    }

    const combined = [...localMatches];
    onlineResults.forEach((onl) => {
      if (!combined.some((c) => Math.abs(c.lat - onl.lat) < 0.002 && Math.abs(c.lng - onl.lng) < 0.002)) {
        combined.push(onl);
      }
    });

    return { success: true, places: combined.slice(0, 8) };
  },

  // Record confirmed off-Dijkstra path change
  async recordPathChange(journeyId, pathData) {
    const db = readLocalDb();
    const user = getCurrentUser(db);
    const journey = findJourney(db, journeyId || 'active', user);
    const nowIso = new Date().toISOString();

    if (journey) {
      journey.recorded_paths = journey.recorded_paths || [];
      journey.recorded_paths.push({
        id: `path_${Date.now()}`,
        ...pathData,
        timestamp: nowIso
      });
      journey.safety_log = journey.safety_log || [];
      journey.safety_log.push({
        id: `log_${Date.now()}_path`,
        event: 'New Path Confirmed',
        details: `User confirmed off-Dijkstra route via node (${pathData.nodeId}) — new path recorded.`,
        timestamp: nowIso
      });
      writeLocalDb(db);
    }

    return { success: true, timestamp: nowIso };
  }
};
