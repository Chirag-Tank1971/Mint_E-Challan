// Login, sessions (signed JWT in an httpOnly cookie) and user management.
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { User, Challan } = require('./models');

const COOKIE = 'echallan_session';
const SESSION_DAYS = 7;
const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32 || SECRET.startsWith('change-me')) {
  console.error('JWT_SECRET is missing or too short in .env (needs 32+ characters).');
  process.exit(1);
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const publicUser = (u) => ({ id: u._id, name: u.name, username: u.username, role: u.role, active: u.active, createdAt: u.createdAt });

function validPassword(p) {
  return typeof p === 'string' && p.length >= 6 && p.length <= 100;
}

function setSession(res, user, req) {
  const token = jwt.sign({ sub: String(user._id), v: user.tokenVersion }, SECRET, { expiresIn: `${SESSION_DAYS}d` });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
  });
}

/** Loads req.user from the session cookie, if valid. */
const loadUser = wrap(async (req, res, next) => {
  const token = req.cookies?.[COOKIE];
  if (token) {
    try {
      const { sub, v } = jwt.verify(token, SECRET);
      const u = await User.findById(sub);
      if (u && u.active && u.tokenVersion === v) req.user = u;
    } catch { /* invalid or expired: treated as logged out */ }
  }
  next();
});

const requireAuth = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'Please log in' });
const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Only the admin can do this' });

// Simple brute-force protection: 10 failed logins per IP+username per 15 minutes
const failures = new Map();
const LIMIT = 10, WINDOW = 15 * 60 * 1000;
function tooMany(key) {
  const f = failures.get(key);
  if (!f || Date.now() - f.first > WINDOW) return false;
  return f.count >= LIMIT;
}
function fail(key) {
  const f = failures.get(key);
  if (!f || Date.now() - f.first > WINDOW) failures.set(key, { first: Date.now(), count: 1 });
  else f.count++;
}

const router = express.Router();

// Session state for the frontend; needsSetup = no accounts exist yet
router.get('/me', wrap(async (req, res) => {
  if (req.user) return res.json({ user: publicUser(req.user) });
  res.json({ user: null, needsSetup: (await User.countDocuments()) === 0 });
}));

// First run only: create the admin account
router.post('/setup', wrap(async (req, res) => {
  if ((await User.countDocuments()) > 0) return res.status(409).json({ error: 'Admin account already exists' });
  const { name, username, password } = req.body || {};
  if (!validPassword(password)) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const u = await User.create({ name, username, passwordHash: await bcrypt.hash(password, 10), role: 'admin' });
  setSession(res, u, req);
  res.status(201).json({ user: publicUser(u) });
}));

router.post('/login', wrap(async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const key = `${req.ip}|${username}`;
  if (tooMany(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const u = await User.findOne({ username });
  const ok = u && (await bcrypt.compare(password, u.passwordHash));
  if (!ok) { fail(key); return res.status(401).json({ error: 'Wrong username or password' }); }
  if (!u.active) return res.status(403).json({ error: 'This account is disabled. Contact the admin.' });
  failures.delete(key);
  setSession(res, u, req);
  res.json({ user: publicUser(u) });
}));

router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

router.post('/password', requireAuth, wrap(async (req, res) => {
  const { current, password } = req.body || {};
  if (!(await bcrypt.compare(String(current || ''), req.user.passwordHash))) return res.status(400).json({ error: 'Current password is wrong' });
  if (!validPassword(password)) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  req.user.passwordHash = await bcrypt.hash(password, 10);
  req.user.tokenVersion++;
  await req.user.save();
  setSession(res, req.user, req);
  res.json({ ok: true });
}));

/* ----- user management (admin only) ----- */
const users = express.Router();
users.use(requireAuth, requireAdmin);

users.get('/', wrap(async (req, res) => {
  const [list, counts] = await Promise.all([
    User.find().sort({ role: 1, name: 1 }),
    Challan.aggregate([{ $group: { _id: '$createdBy.id', n: { $sum: 1 } } }]),
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json(list.map((u) => ({ ...publicUser(u), challans: byId.get(String(u._id)) || 0 })));
}));

users.post('/', wrap(async (req, res) => {
  const { name, username, password, role } = req.body || {};
  if (!validPassword(password)) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  try {
    const u = await User.create({
      name, username, role: role === 'admin' ? 'admin' : 'user',
      passwordHash: await bcrypt.hash(password, 10),
    });
    res.status(201).json(publicUser(u));
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: 'That username is already taken' });
    throw e;
  }
}));

// Update name / role / active, or reset the password
users.patch('/:id', wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'User not found' });
  const u = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });
  const self = String(u._id) === String(req.user._id);
  const { name, role, active, password } = req.body || {};
  if (self && (active === false || role === 'user')) {
    return res.status(400).json({ error: 'You cannot disable or demote your own admin account' });
  }
  if (name !== undefined) u.name = name;
  if (role !== undefined) u.role = role === 'admin' ? 'admin' : 'user';
  if (active !== undefined) { u.active = !!active; if (!u.active) u.tokenVersion++; }
  if (password !== undefined) {
    if (!validPassword(password)) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    u.passwordHash = await bcrypt.hash(password, 10);
    u.tokenVersion++; // logs them out of other sessions
  }
  await u.save();
  res.json(publicUser(u));
}));

module.exports = { router, users, loadUser, requireAuth, requireAdmin };
