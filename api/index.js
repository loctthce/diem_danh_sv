const crypto = require('crypto');
const path = require('path');
require('express-async-errors');
const express = require('express');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const ExcelJS = require('exceljs');
const { createClient } = require('@supabase/supabase-js');

require('dotenv').config({ path: path.join(process.cwd(), '.env'), override: true });

const app = express();

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  // Surface a clear startup warning in logs; routes still return detailed runtime errors.
  console.warn('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. API will fail until env is configured.');
}

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'check123';
const AUTH_SECRET = process.env.AUTH_SECRET || process.env.SESSION_SECRET || 'dev-auth-secret';
const QR_SECRET = process.env.QR_SECRET || AUTH_SECRET;
const AUTH_COOKIE = 'attendance_auth';
const AUTH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const USING_PUBLISHABLE_KEY =
  SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_publishable_') ||
  SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_anon_');

if (USING_PUBLISHABLE_KEY) {
  console.warn('SUPABASE_SERVICE_ROLE_KEY appears to be publishable/anon. Limited permissions may cause API failures.');
}

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

const allowedOrigins = new Set([
  'http://127.0.0.1:3000',
  'http://localhost:3000',
  'http://127.0.0.1:5510',
  'http://localhost:5510',
  ...String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
]);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
});

function requireSupabaseReady() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
}

function nowDate() {
  return new Date();
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  return new Date(value);
}

function toIso(value) {
  const date = toDate(value);
  return date ? date.toISOString() : null;
}

function toTime(value) {
  const date = toDate(value);
  return date ? date.getTime() : 0;
}

function createCode(prefix) {
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${suffix}`;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function signPayload(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifySignedPayload(token, secret) {
  const [encoded, signature] = String(token).split('.');
  if (!encoded || !signature) return null;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (signatureBuffer.length !== expectedBuffer.length) return null;
  if (!crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function readCookie(req, name) {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';').map((part) => part.trim());
  for (const part of parts) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = decodeURIComponent(part.slice(0, index));
    if (key === name) {
      return decodeURIComponent(part.slice(index + 1));
    }
  }
  return null;
}

function setAuthCookie(res, payload) {
  const token = signPayload(payload, AUTH_SECRET);
  const cookie = [
    `${AUTH_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(AUTH_TTL_MS / 1000)}`,
  ];
  if (process.env.NODE_ENV === 'production') {
    cookie.push('Secure');
  }
  res.setHeader('Set-Cookie', cookie.join('; '));
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `${AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function requireAuth(req, res, next) {
  const token = readCookie(req, AUTH_COOKIE);
  if (!token) {
    return res.status(401).json({ message: 'Chua dang nhap.' });
  }
  const payload = verifySignedPayload(token, AUTH_SECRET);
  if (!payload || !payload.sub || !payload.role || payload.expiredAt <= Date.now()) {
    return res.status(401).json({ message: 'Phien dang nhap khong hop le.' });
  }
  req.user = payload;
  return next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Chua dang nhap.' });
    }
    if (req.user.role !== role) {
      return res.status(403).json({ message: 'Khong co quyen truy cap.' });
    }
    return next();
  };
}

function normalizeDate(input) {
  const value = String(input || '').trim();
  return value || null;
}

function parseNumberOrNull(input) {
  const value = String(input ?? '').trim();
  if (!value) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeLocationFromBody(body) {
  const latitudeRaw = String(body.locationLatitude ?? '').trim();
  const longitudeRaw = String(body.locationLongitude ?? '').trim();
  const radiusRaw = String(body.locationRadiusMeters ?? '').trim();
  const hasAny = Boolean(latitudeRaw || longitudeRaw || radiusRaw);
  if (!hasAny) {
    return {
      locationLatitude: null,
      locationLongitude: null,
      locationRadiusMeters: null,
    };
  }

  const locationLatitude = parseNumberOrNull(latitudeRaw);
  const locationLongitude = parseNumberOrNull(longitudeRaw);
  const locationRadiusMeters = parseNumberOrNull(radiusRaw);
  if (
    locationLatitude === null ||
    locationLongitude === null ||
    locationRadiusMeters === null ||
    locationRadiusMeters <= 0
  ) {
    return { error: 'Vui long nhap toa do va ban kinh hop le.' };
  }

  return {
    locationLatitude,
    locationLongitude,
    locationRadiusMeters,
  };
}

function getEventLocation(event) {
  const locationLatitude = parseNumberOrNull(event.location_latitude);
  const locationLongitude = parseNumberOrNull(event.location_longitude);
  const locationRadiusMeters = parseNumberOrNull(event.location_radius_meters);
  if (locationLatitude === null || locationLongitude === null || locationRadiusMeters === null) {
    return null;
  }
  return { locationLatitude, locationLongitude, locationRadiusMeters };
}

function haversineMeters(latitudeA, longitudeA, latitudeB, longitudeB) {
  const earthRadiusMeters = 6371000;
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const deltaLatitude = toRadians(latitudeB - latitudeA);
  const deltaLongitude = toRadians(longitudeB - longitudeA);
  const startLatitude = toRadians(latitudeA);
  const endLatitude = toRadians(latitudeB);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(deltaLongitude / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(a));
}

function isWithinLocationRange(event, latitude, longitude) {
  const location = getEventLocation(event);
  if (!location) return true;
  const actualLatitude = parseNumberOrNull(latitude);
  const actualLongitude = parseNumberOrNull(longitude);
  if (actualLatitude === null || actualLongitude === null) return false;
  const distance = haversineMeters(
    location.locationLatitude,
    location.locationLongitude,
    actualLatitude,
    actualLongitude
  );
  return distance <= location.locationRadiusMeters;
}

function serializeAdminEvent(event, organizers = []) {
  return {
    id: event.id,
    code: event.code,
    name: event.name,
    event_date: event.event_date,
    description: event.description || '',
    is_active: Boolean(event.is_active),
    attendance_count: Number(event.attendance_count || 0),
    location_latitude: parseNumberOrNull(event.location_latitude),
    location_longitude: parseNumberOrNull(event.location_longitude),
    location_radius_meters: parseNumberOrNull(event.location_radius_meters),
    created_at: toIso(event.created_at),
    updated_at: toIso(event.updated_at),
    organizers,
  };
}

function serializePublicEvent(event) {
  return {
    id: event.id,
    code: event.code,
    name: event.name,
    eventDate: event.event_date,
    description: event.description || '',
    isActive: Boolean(event.is_active),
    locationLatitude: parseNumberOrNull(event.location_latitude),
    locationLongitude: parseNumberOrNull(event.location_longitude),
    locationRadiusMeters: parseNumberOrNull(event.location_radius_meters),
  };
}

function serializeOrganizerEvent(event) {
  return {
    id: event.id,
    code: event.code,
    name: event.name,
    event_date: event.event_date,
    description: event.description || '',
    is_active: Boolean(event.is_active),
    attendance_count: Number(event.attendance_count || 0),
    location_latitude: parseNumberOrNull(event.location_latitude),
    location_longitude: parseNumberOrNull(event.location_longitude),
    location_radius_meters: parseNumberOrNull(event.location_radius_meters),
    created_at: toIso(event.created_at),
    updated_at: toIso(event.updated_at),
  };
}

function createGateQrToken(event) {
  const issuedAt = Date.now();
  return signPayload(
    {
      kind: 'gate',
      eventId: event.id,
      eventCode: event.code,
      issuedAt,
      expiresAt: issuedAt + 30_000,
    },
    QR_SECRET
  );
}

function isGateQrRequest(req) {
  return String(req.query.mode || '').toLowerCase() === 'gate';
}

function ensureOrThrow(data, error) {
  if (error) throw error;
  return data;
}

async function getUserByUsername(username) {
  const { data, error } = await db
    .from('users')
    .select('*')
    .eq('username', username)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function getUserById(userId) {
  const { data, error } = await db.from('users').select('*').eq('id', userId).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

async function getEventById(eventId) {
  const { data, error } = await db.from('events').select('*').eq('id', eventId).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

async function getEventByCode(code) {
  const { data, error } = await db.from('events').select('*').eq('code', code).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

async function getAllEvents() {
  const { data, error } = await db.from('events').select('*').order('created_at', { ascending: false });
  return ensureOrThrow(data || [], error);
}

async function getAllOrganizers() {
  const { data, error } = await db
    .from('users')
    .select('*')
    .eq('role', 'ORGANIZER')
    .order('created_at', { ascending: false });
  return ensureOrThrow(data || [], error);
}

async function getEventOrganizerLinksByEventIds(eventIds) {
  if (!eventIds.length) return [];
  const { data, error } = await db
    .from('event_organizers')
    .select('event_id, organizer_id')
    .in('event_id', eventIds);
  return ensureOrThrow(data || [], error);
}

async function getEventOrganizerLinksByOrganizerIds(organizerIds) {
  if (!organizerIds.length) return [];
  const { data, error } = await db
    .from('event_organizers')
    .select('event_id, organizer_id')
    .in('organizer_id', organizerIds);
  return ensureOrThrow(data || [], error);
}

async function eventAllowedForUser(eventId, user) {
  if (user.role === 'ADMIN') return true;
  const { data, error } = await db
    .from('event_organizers')
    .select('event_id')
    .eq('event_id', eventId)
    .eq('organizer_id', user.sub)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function ensureBootstrapAdmin() {
  requireSupabaseReady();
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  const { error } = await db.from('users').upsert(
    {
      username: ADMIN_USERNAME,
      password_hash: passwordHash,
      role: 'ADMIN',
      updated_at: nowDate().toISOString(),
    },
    { onConflict: 'username' }
  );
  if (error) throw error;
}

async function ensureDemoData() {
  requireSupabaseReady();
  const organizerUsername = 'tochuc';
  const organizerPassword = 'check123';

  let organizer = await getUserByUsername(organizerUsername);
  if (!organizer) {
    const passwordHash = await bcrypt.hash(organizerPassword, 10);
    const created = await db
      .from('users')
      .insert({
        username: organizerUsername,
        password_hash: passwordHash,
        role: 'ORGANIZER',
      })
      .select('*')
      .single();
    if (created.error) throw created.error;
    organizer = created.data;
  }

  const eventDate = new Date().toISOString().slice(0, 10);
  const existingEvent = await getEventByCode('EVT-DEMO-001');
  const demoLocation = {
    location_latitude: 10.7769,
    location_longitude: 106.7009,
    location_radius_meters: 200,
  };

  if (!existingEvent) {
    const created = await db
      .from('events')
      .insert({
        code: 'EVT-DEMO-001',
        name: 'Su kien mau diem danh',
        event_date: eventDate,
        description: 'Du lieu khoi tao de chay thu ngay sau deploy.',
        is_active: true,
        attendance_count: 0,
        ...demoLocation,
        created_by: null,
      })
      .select('*')
      .single();
    if (created.error) throw created.error;

    const link = await db
      .from('event_organizers')
      .upsert({ event_id: created.data.id, organizer_id: organizer.id }, { onConflict: 'event_id,organizer_id' });
    if (link.error) throw link.error;
    return;
  }

  await db
    .from('events')
    .update({
      is_active: true,
      location_latitude: demoLocation.location_latitude,
      location_longitude: demoLocation.location_longitude,
      location_radius_meters: demoLocation.location_radius_meters,
      updated_at: nowDate().toISOString(),
    })
    .eq('id', existingEvent.id);

  await db
    .from('event_organizers')
    .upsert({ event_id: existingEvent.id, organizer_id: organizer.id }, { onConflict: 'event_id,organizer_id' });
}

const bootstrapPromise = (async () => {
  await ensureBootstrapAdmin();
  await ensureDemoData();
})();

bootstrapPromise.catch((error) => {
  console.error('Bootstrap failed:', error);
});

async function ensureBootstrapped() {
  await bootstrapPromise;
}

app.get('/api/health', async (_req, res) => {
  try {
    await ensureBootstrapped();
    res.json({ ok: true, time: new Date().toISOString() });
  } catch (error) {
    const rawMessage = String(error?.message || '');
    const message = error.message === 'SUPABASE_NOT_CONFIGURED'
      ? 'Chua cau hinh SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY.'
      : error.code === 'PGRST205' || rawMessage.includes("Could not find the table")
          ? 'Schema Supabase chua duoc tao. Hay chay sql/schema.sql tren Supabase.'
          : rawMessage || 'Khong the ket noi co so du lieu.';
    res.status(500).json({ ok: false, message });
  }
});

app.get('/api/auth/me', async (req, res) => {
  await ensureBootstrapped();
  const token = readCookie(req, AUTH_COOKIE);
  if (!token) {
    return res.json({ user: null });
  }
  const payload = verifySignedPayload(token, AUTH_SECRET);
  if (!payload || !payload.sub || !payload.role || payload.expiredAt <= Date.now()) {
    return res.json({ user: null });
  }
  res.json({ user: { id: payload.sub, username: payload.username, role: payload.role } });
});

app.post('/api/auth/login', async (req, res) => {
  await ensureBootstrapped();
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '').trim();

  if (!username || !password) {
    return res.status(400).json({ message: 'Vui long nhap username va password.' });
  }

  const user = await getUserByUsername(username);
  if (!user) {
    return res.status(401).json({ message: 'Thong tin dang nhap khong dung.' });
  }

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    return res.status(401).json({ message: 'Thong tin dang nhap khong dung.' });
  }

  const payload = {
    sub: user.id,
    username: user.username,
    role: user.role,
    expiredAt: Date.now() + AUTH_TTL_MS,
  };
  setAuthCookie(res, payload);
  res.json({ user: { id: user.id, username: user.username, role: user.role } });
});

app.post('/api/auth/logout', async (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.get('/api/admin/organizers', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  const organizers = await getAllOrganizers();
  const events = await getAllEvents();
  const links = await getEventOrganizerLinksByOrganizerIds(organizers.map((item) => item.id));

  const eventsByOrganizer = new Map();
  links.forEach((link) => {
    const current = eventsByOrganizer.get(link.organizer_id) || [];
    current.push(link.event_id);
    eventsByOrganizer.set(link.organizer_id, current);
  });
  const eventMap = new Map(events.map((event) => [event.id, event]));

  const payload = organizers.map((organizer) => ({
    id: organizer.id,
    username: organizer.username,
    role: organizer.role,
    created_at: toIso(organizer.created_at),
    events: (eventsByOrganizer.get(organizer.id) || [])
      .map((eventId) => eventMap.get(eventId))
      .filter(Boolean)
      .map((event) => ({ id: event.id, code: event.code, name: event.name })),
  }));
  res.json({ organizers: payload });
});

app.post('/api/admin/organizers', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '').trim();
  const eventIds = Array.isArray(req.body.eventIds) ? req.body.eventIds.filter(Boolean) : [];

  if (!username || !password) {
    return res.status(400).json({ message: 'Username va password la bat buoc.' });
  }

  const existing = await getUserByUsername(username);
  if (existing) {
    return res.status(409).json({ message: 'Tai khoan da ton tai.' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const created = await db
    .from('users')
    .insert({
      username,
      password_hash: passwordHash,
      role: 'ORGANIZER',
    })
    .select('*')
    .single();
  if (created.error) {
    return res.status(500).json({ message: 'Khong the tao tai khoan ban to chuc.' });
  }

  if (eventIds.length) {
    const rows = eventIds.map((eventId) => ({ event_id: eventId, organizer_id: created.data.id }));
    const linked = await db.from('event_organizers').upsert(rows, { onConflict: 'event_id,organizer_id' });
    if (linked.error) {
      return res.status(500).json({ message: 'Tao tai khoan thanh cong nhung khong the gan su kien.' });
    }
  }

  res.status(201).json({ organizer: { id: created.data.id, username, role: 'ORGANIZER' } });
});

app.get('/api/admin/events', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  const events = await getAllEvents();
  const organizers = await getAllOrganizers();
  const organizerMap = new Map(organizers.map((organizer) => [organizer.id, organizer]));
  const links = await getEventOrganizerLinksByEventIds(events.map((event) => event.id));
  const linksByEvent = new Map();
  links.forEach((link) => {
    const current = linksByEvent.get(link.event_id) || [];
    current.push(link.organizer_id);
    linksByEvent.set(link.event_id, current);
  });

  const payload = events.map((event) =>
    serializeAdminEvent(
      event,
      (linksByEvent.get(event.id) || []).map((organizerId) => ({
        id: organizerId,
        username: organizerMap.get(organizerId)?.username || organizerId,
      }))
    )
  );
  res.json({ events: payload });
});

app.post('/api/admin/events', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const name = String(req.body.name || '').trim();
  const eventDate = normalizeDate(req.body.eventDate);
  const description = String(req.body.description || '').trim();
  const code = String(req.body.code || '').trim() || createCode('EVT');
  const location = normalizeLocationFromBody(req.body);

  if (!name || !eventDate) {
    return res.status(400).json({ message: 'Ten su kien va ngay su kien la bat buoc.' });
  }
  if (location.error) {
    return res.status(400).json({ message: location.error });
  }

  const existing = await getEventByCode(code);
  if (existing) {
    return res.status(409).json({ message: 'Ma su kien da ton tai.' });
  }

  const created = await db
    .from('events')
    .insert({
      code,
      name,
      event_date: eventDate,
      description,
      is_active: false,
      attendance_count: 0,
      location_latitude: location.locationLatitude,
      location_longitude: location.locationLongitude,
      location_radius_meters: location.locationRadiusMeters,
      created_by: req.user.sub,
    })
    .select('*')
    .single();
  if (created.error) {
    return res.status(500).json({ message: 'Khong the tao su kien.' });
  }

  res.status(201).json({ event: serializeAdminEvent(created.data, []) });
});

app.put('/api/admin/events/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const eventId = req.params.id;
  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }

  const name = String(req.body.name || '').trim();
  const eventDate = normalizeDate(req.body.eventDate);
  const description = String(req.body.description || '').trim();
  const isActive = Boolean(req.body.isActive);
  const location = normalizeLocationFromBody(req.body);

  if (!name || !eventDate) {
    return res.status(400).json({ message: 'Ten su kien va ngay su kien la bat buoc.' });
  }
  if (location.error) {
    return res.status(400).json({ message: location.error });
  }

  const updated = await db
    .from('events')
    .update({
      name,
      event_date: eventDate,
      description,
      is_active: isActive,
      location_latitude: location.locationLatitude,
      location_longitude: location.locationLongitude,
      location_radius_meters: location.locationRadiusMeters,
      updated_at: nowDate().toISOString(),
    })
    .eq('id', eventId)
    .select('*')
    .single();
  if (updated.error) {
    return res.status(500).json({ message: 'Khong the cap nhat su kien.' });
  }

  const links = await getEventOrganizerLinksByEventIds([eventId]);
  res.json({
    event: serializeAdminEvent(
      updated.data,
      links.map((item) => ({ id: item.organizer_id, username: item.organizer_id }))
    ),
  });
});

app.delete('/api/admin/events/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const eventId = req.params.id;
  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }

  const removed = await db.from('events').delete().eq('id', eventId);
  if (removed.error) {
    return res.status(500).json({ message: 'Khong the xoa su kien.' });
  }
  res.json({ ok: true });
});

app.post('/api/admin/events/:id/toggle', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const eventId = req.params.id;
  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  const nextIsActive = !Boolean(event.is_active);
  const updated = await db
    .from('events')
    .update({
      is_active: nextIsActive,
      updated_at: nowDate().toISOString(),
    })
    .eq('id', eventId)
    .select('*')
    .single();
  if (updated.error) {
    return res.status(500).json({ message: 'Khong the doi trang thai su kien.' });
  }

  const links = await getEventOrganizerLinksByEventIds([eventId]);
  res.json({
    event: serializeAdminEvent(
      updated.data,
      links.map((item) => ({ id: item.organizer_id, username: item.organizer_id }))
    ),
  });
});

app.put('/api/admin/events/:id/organizers', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const eventId = req.params.id;
  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }

  const organizerIds = Array.isArray(req.body.organizerIds) ? req.body.organizerIds.filter(Boolean) : [];
  const uniqueOrganizerIds = [...new Set(organizerIds)];

  if (uniqueOrganizerIds.length) {
    const validOrganizers = await db
      .from('users')
      .select('id')
      .eq('role', 'ORGANIZER')
      .in('id', uniqueOrganizerIds);
    if (validOrganizers.error) {
      return res.status(500).json({ message: 'Khong the kiem tra ban to chuc.' });
    }
    const validIds = new Set((validOrganizers.data || []).map((item) => item.id));
    const rows = uniqueOrganizerIds.filter((id) => validIds.has(id)).map((id) => ({ event_id: eventId, organizer_id: id }));

    const removed = await db.from('event_organizers').delete().eq('event_id', eventId);
    if (removed.error) {
      return res.status(500).json({ message: 'Khong the cap nhat phan quyen.' });
    }
    if (rows.length) {
      const inserted = await db.from('event_organizers').insert(rows);
      if (inserted.error) {
        return res.status(500).json({ message: 'Khong the cap nhat phan quyen.' });
      }
    }
  } else {
    const removed = await db.from('event_organizers').delete().eq('event_id', eventId);
    if (removed.error) {
      return res.status(500).json({ message: 'Khong the cap nhat phan quyen.' });
    }
  }

  await db
    .from('events')
    .update({ updated_at: nowDate().toISOString() })
    .eq('id', eventId);

  res.json({ ok: true });
});

app.get('/api/events/:id/qr.png', async (req, res) => {
  await ensureBootstrapped();
  const event = await getEventById(req.params.id);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  const payload = isGateQrRequest(req) ? createGateQrToken(event) : event.code;
  if (isGateQrRequest(req)) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
  }
  const png = await QRCode.toBuffer(payload, { type: 'png', margin: 1, scale: 8 });
  res.setHeader('Content-Type', 'image/png');
  res.send(png);
});

app.get('/api/events/:id/public', async (req, res) => {
  await ensureBootstrapped();
  const event = await getEventById(req.params.id);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  res.json({ event: serializePublicEvent(event) });
});

app.post('/api/student/resolve-event', async (req, res) => {
  await ensureBootstrapped();
  const input = String(req.body.code || req.body.token || '').trim();
  if (!input) {
    return res.status(400).json({ message: 'Ma QR khong hop le.' });
  }

  let event = await getEventByCode(input);
  if (!event) {
    const payload = verifySignedPayload(input, QR_SECRET);
    if (payload && payload.kind === 'gate' && payload.eventId && payload.eventCode && payload.expiresAt > Date.now()) {
      const candidate = await getEventById(payload.eventId);
      if (candidate && candidate.code === payload.eventCode) {
        event = candidate;
      }
    }
  }

  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  if (getEventLocation(event)) {
    if (!isWithinLocationRange(event, req.body.latitude, req.body.longitude)) {
      return res.status(403).json({ message: 'Ban khong dang o trong khu vuc su kien.' });
    }
  }
  res.json({ event: serializePublicEvent(event) });
});

app.post('/api/student/tokens', async (req, res) => {
  await ensureBootstrapped();
  const eventCode = String(req.body.eventCode || '').trim();
  const studentId = String(req.body.studentId || '').trim();

  if (!eventCode || !studentId) {
    return res.status(400).json({ message: 'Ma su kien va ma so sinh vien la bat buoc.' });
  }

  const event = await getEventByCode(eventCode);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  if (!event.is_active) {
    return res.status(400).json({ message: 'Su kien chua kich hoat diem danh.' });
  }

  const issuedAt = Date.now();
  const expiresAt = issuedAt + 30_000;
  const payload = {
    eventId: event.id,
    eventCode: event.code,
    studentId,
    nonce: crypto.randomUUID(),
    issuedAt,
    expiresAt,
  };
  const token = signPayload(payload, QR_SECRET);
  const tokenHash = hashToken(token);

  const inserted = await db.from('student_tokens').upsert(
    {
      token_hash: tokenHash,
      event_id: event.id,
      event_code: event.code,
      student_id: studentId,
      issued_at: new Date(issuedAt).toISOString(),
      expires_at: new Date(expiresAt).toISOString(),
      used_at: null,
    },
    { onConflict: 'token_hash' }
  );
  if (inserted.error) {
    return res.status(500).json({ message: 'Khong the tao ma QR sinh vien.' });
  }

  const qrDataUrl = await QRCode.toDataURL(token, { margin: 1, scale: 8 });
  res.json({ token, qrDataUrl, expiresAt, event: serializePublicEvent(event) });
});

app.post('/api/organizer/check-in', requireAuth, async (req, res) => {
  await ensureBootstrapped();
  const eventId = String(req.body.eventId || '').trim();
  const token = String(req.body.token || '').trim();

  if (!eventId || !token) {
    return res.status(400).json({ message: 'Event va QR token la bat buoc.' });
  }

  const payload = verifySignedPayload(token, QR_SECRET);
  if (!payload) {
    return res.status(400).json({ message: 'QR khong hop le.' });
  }
  if (payload.eventId !== eventId) {
    return res.status(400).json({ message: 'QR khong khop voi su kien dang chon.' });
  }
  if (Date.now() > Number(payload.expiresAt || 0)) {
    return res.status(400).json({ message: 'QR da het han.' });
  }

  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  if (!event.is_active) {
    return res.status(400).json({ message: 'Su kien chua duoc kich hoat diem danh.' });
  }
  const allowed = await eventAllowedForUser(eventId, req.user);
  if (!allowed) {
    return res.status(403).json({ message: 'Ban khong duoc phan cong cho su kien nay.' });
  }

  const tokenHash = hashToken(token);
  const rpc = await db.rpc('check_in_student', {
    p_event_id: eventId,
    p_token_hash: tokenHash,
    p_checked_in_by: req.user.sub,
    p_now: new Date().toISOString(),
  });

  if (rpc.error) {
    return res.status(500).json({ message: rpc.error.message || 'Khong the diem danh.' });
  }

  const outcome = Array.isArray(rpc.data) && rpc.data[0] ? rpc.data[0] : null;
  if (!outcome || !outcome.ok) {
    const message = outcome?.message || 'Khong the diem danh.';
    if (message === 'Khong tim thay QR sinh vien.') return res.status(404).json({ message });
    if (message === 'QR da duoc su dung.' || message === 'QR da het han.') return res.status(400).json({ message });
    return res.status(400).json({ message });
  }

  const attendanceQuery = await db
    .from('attendance_records')
    .select('*')
    .eq('event_id', eventId)
    .eq('student_id', outcome.student_id)
    .limit(1)
    .maybeSingle();
  if (attendanceQuery.error) {
    return res.status(500).json({ message: 'Khong the tai du lieu diem danh.' });
  }

  res.json({
    ok: true,
    alreadyCheckedIn: Boolean(outcome.already_checked_in),
    record: attendanceQuery.data,
    studentId: outcome.student_id,
    event,
  });
});

app.get('/api/organizer/events', requireAuth, async (req, res) => {
  await ensureBootstrapped();
  const events = await getAllEvents();
  if (req.user.role === 'ADMIN') {
    return res.json({ events: events.map((event) => serializeOrganizerEvent(event)) });
  }

  const links = await getEventOrganizerLinksByOrganizerIds([req.user.sub]);
  const eventIds = new Set(links.map((item) => item.event_id));
  const payload = events.filter((event) => eventIds.has(event.id)).map((event) => serializeOrganizerEvent(event));
  return res.json({ events: payload });
});

app.get('/api/organizer/events/:id/attendance', requireAuth, async (req, res) => {
  await ensureBootstrapped();
  const eventId = req.params.id;
  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  const allowed = await eventAllowedForUser(eventId, req.user);
  if (!allowed && req.user.role !== 'ADMIN') {
    return res.status(403).json({ message: 'Khong co quyen xem su kien nay.' });
  }

  const snapshot = await db
    .from('attendance_records')
    .select('*')
    .eq('event_id', eventId)
    .order('checked_in_at', { ascending: false });
  if (snapshot.error) {
    return res.status(500).json({ message: 'Khong the tai danh sach diem danh.' });
  }

  res.json({ attendance: snapshot.data || [] });
});

app.get('/api/organizer/events/:id/attendance.xlsx', requireAuth, async (req, res) => {
  await ensureBootstrapped();
  const eventId = req.params.id;
  const event = await getEventById(eventId);
  if (!event) {
    return res.status(404).json({ message: 'Khong tim thay su kien.' });
  }
  const allowed = await eventAllowedForUser(eventId, req.user);
  if (!allowed && req.user.role !== 'ADMIN') {
    return res.status(403).json({ message: 'Khong co quyen xuat file cho su kien nay.' });
  }

  const snapshot = await db
    .from('attendance_records')
    .select('*')
    .eq('event_id', eventId)
    .order('checked_in_at', { ascending: true });
  if (snapshot.error) {
    return res.status(500).json({ message: 'Khong the tai du lieu xuat file.' });
  }

  const attendance = snapshot.data || [];

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Attendance');
  sheet.columns = [
    { header: 'Ma so su kien', key: 'event_code', width: 18 },
    { header: 'Ten su kien', key: 'event_name', width: 30 },
    { header: 'Ngay su kien', key: 'event_date', width: 15 },
    { header: 'Ma so sinh vien', key: 'student_id', width: 20 },
    { header: 'Thoi gian diem danh', key: 'checked_in_at', width: 24 },
  ];

  attendance.forEach((row) => {
    sheet.addRow({
      event_code: row.event_code,
      event_name: row.event_name,
      event_date: row.event_date,
      student_id: row.student_id,
      checked_in_at: toIso(row.checked_in_at),
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-${event.code}.xlsx"`);
  res.send(Buffer.from(buffer));
});

app.use((req, res) => {
  res.status(404).json({ message: 'API khong ton tai.' });
});

app.use((error, _req, res, _next) => {
  if (error?.message === 'SUPABASE_NOT_CONFIGURED') {
    return res.status(500).json({ message: 'Chua cau hinh SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY.' });
  }
  if (error?.code === 'PGRST205') {
    return res.status(500).json({ message: 'Schema Supabase chua duoc tao. Hay chay sql/schema.sql tren Supabase.' });
  }
  const message = typeof error?.message === 'string' && error.message ? error.message : 'Internal server error.';
  return res.status(500).json({ message });
});

module.exports = app;