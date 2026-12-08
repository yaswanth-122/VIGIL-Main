/**
 * Browser localStorage persistence for standalone frontend-only VIGIL mode.
 */

const DB_KEY = 'vigil_local_db_v1';
const TOKEN_KEY = 'vigil_auth_token';

function createDefaultDb() {
  return {
    users: [
      {
        id: 'usr_default',
        name: 'Alex Rivera',
        username: 'alexrivera',
        email: 'alex.rivera@example.com',
        phone: '+1 (555) 234-5678',
        password: 'password123',
        emergency_contact: 'Hari Kiran (Primary Guardian)',
        emergency_phone: '+917659834470',
        blood_type: 'O+',
        medical_notes: 'Asthma, No severe drug allergies',
        preferences: {
          theme: 'auto',
          safety_timeout_mins: 10
        },
        created_at: new Date().toISOString()
      }
    ],
    trusted_contacts: [
      {
        id: 'tc_1',
        user_id: 'usr_default',
        name: 'Hari Kiran',
        phone: '+917659834470',
        email: 'harikiran@example.com',
        relationship: 'Primary Guardian',
        priority: 1,
        enabled: true,
        is_primary: true
      },
      {
        id: 'tc_2',
        user_id: 'usr_default',
        name: 'David Chen',
        phone: '+1 (555) 456-7890',
        email: 'david.chen@example.com',
        relationship: 'Friend',
        priority: 2,
        enabled: true,
        is_primary: false
      }
    ],
    journeys: [
      {
        id: 'jrn_demo_past',
        user_id: 'usr_default',
        name: 'Evening Commute Home',
        start_location: { name: 'Tech Hub Office', lat: 12.9716, lng: 77.5946 },
        destination: { name: 'Greenwood Residences', lat: 12.9352, lng: 77.6245 },
        status: 'completed',
        mode: 'safety',
        start_time: new Date(Date.now() - 86400000).toISOString(),
        end_time: new Date(Date.now() - 82800000).toISOString(),
        distance_km: 6.4,
        duration_mins: 28,
        risk_score: 15,
        risk_level: 'GREEN',
        max_risk_score: 25,
        alerts_count: 0,
        safety_log: [
          {
            id: 'log_demo_1',
            event: 'Journey Started',
            details: 'Routine safety monitoring started.',
            timestamp: new Date(Date.now() - 86400000).toISOString()
          },
          {
            id: 'log_demo_2',
            event: 'Journey Completed',
            details: 'User arrived safely at Greenwood Residences.',
            timestamp: new Date(Date.now() - 82800000).toISOString()
          }
        ]
      }
    ],
    location_updates: [],
    risk_events: [],
    safety_checks: [],
    alerts: []
  };
}

export function readLocalDb() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) {
      const initial = createDefaultDb();
      localStorage.setItem(DB_KEY, JSON.stringify(initial));
      return initial;
    }
    return JSON.parse(raw);
  } catch {
    const initial = createDefaultDb();
    localStorage.setItem(DB_KEY, JSON.stringify(initial));
    return initial;
  }
}

export function writeLocalDb(data) {
  localStorage.setItem(DB_KEY, JSON.stringify(data));
}

export function getCurrentUser(db) {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token && token.startsWith('local_token_')) {
    const userId = token.replace('local_token_', '');
    const found = db.users.find((u) => u.id === userId);
    if (found) return found;
  }
  return db.users[0];
}

export function sanitizeUser(user) {
  if (!user) return null;
  const { password, ...rest } = user;
  return rest;
}
