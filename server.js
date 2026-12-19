require('dotenv').config();
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const { Challan, nextChallanNo, peekChallanNo } = require('./src/models');
const auth = require('./src/auth');
const { renderChallan, fmtNo } = require('./src/pdf');

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/echallan';

const app = express();
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---- accounts ----
app.use('/api', auth.loadUser);
app.use('/api/auth', auth.router);
app.use('/api/users', auth.users);
// Everything else under /api needs a logged-in user
app.use('/api', auth.requireAuth);

const isAdmin = (req) => req.user.role === 'admin';
const byUser = (u) => ({ id: u._id, name: u.name, username: u.username });
const isOwner = (req, c) => c.createdBy?.id && String(c.createdBy.id) === String(req.user._id);
/** Users may see and edit only challans they created; the admin may see and edit any. */
const canView = (req, c) => isAdmin(req) || isOwner(req, c);
const canEdit = (req, c) => isAdmin(req) || isOwner(req, c);
/** Only the admin sees who created / edited each challan. */
function shape(req, c) {
  const o = typeof c.toObject === 'function' ? c.toObject() : { ...c };
  o.canEdit = canEdit(req, c);
  o.canDelete = isAdmin(req);
  if (!isAdmin(req)) { delete o.createdBy; delete o.updatedBy; }
  return o;
}

function pickBody(b = {}) {
  return {
    date: b.date ? new Date(b.date) : new Date(),
    partyName: b.partyName,
    address1: b.address1 || '',
    address2: b.address2 || '',
    note: String(b.note || '').trim().slice(0, 400),
    items: (Array.isArray(b.items) ? b.items : [])
      .map((i) => ({
        ticketLocation: String(i.ticketLocation || '').trim(),
        itemName: String(i.itemName || '').trim(),
        model: String(i.model || '').trim(),
        description: String(i.description || '').trim(),
        quantity: String(i.quantity ?? '').trim(),
        serials: [...new Set((Array.isArray(i.serials) ? i.serials : [])
          .map((s) => String(s).trim()).filter(Boolean))],
      }))
      .filter((i) => i.description || i.quantity || i.serials.length),
  };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Which challans already carry this serial number? (?exclude=<id> skips the one being edited)
app.get('/api/serials/:serial', wrap(async (req, res) => {
  const exact = new RegExp(`^${escapeRe(req.params.serial.trim())}$`, 'i');
  // Serial numbers are entered as the product description (older challans may have them in items.serials)
  const filter = { $or: [{ 'items.description': exact }, { 'items.serials': exact }] };
  if (mongoose.isValidObjectId(req.query.exclude)) filter._id = { $ne: req.query.exclude };
  const found = await Challan.find(filter, { challanNo: 1, partyName: 1, date: 1, 'createdBy.id': 1 }).sort({ challanNo: -1 }).limit(5).lean();
  // Duplicates are flagged across all users, but the party on someone else's challan stays hidden
  const challans = found.map((c) => ({
    _id: c._id, challanNo: c.challanNo, date: c.date, ...(canView(req, c) && { partyName: c.partyName }),
  }));
  res.json({ serial: req.params.serial, challans });
}));

app.get('/api/next-number', wrap(async (req, res) => {
  res.json({ challanNo: await peekChallanNo() });
}));

app.get('/api/challans', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = 20;
  const filter = {};
  // Users list only their own challans; the admin sees all and can filter by creator (?by=<userId>)
  if (!isAdmin(req)) filter['createdBy.id'] = req.user._id;
  else if (mongoose.isValidObjectId(req.query.by)) filter['createdBy.id'] = req.query.by;
  if (q) {
    const re = new RegExp(escapeRe(q), 'i');
    filter.$or = [{ partyName: re }, { address1: re }, { address2: re }, { 'items.description': re }, { 'items.model': re }, { 'items.itemName': re }, { 'items.ticketLocation': re }, { 'items.serials': re }];
    if (/^\d+$/.test(q)) filter.$or.push({ challanNo: Number(q) });
  }
  const [rows, total] = await Promise.all([
    Challan.find(filter).sort({ challanNo: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Challan.countDocuments(filter),
  ]);
  res.json({ rows: rows.map((c) => shape(req, c)), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));

app.get('/api/challans/:id', wrap(async (req, res) => {
  const c = await Challan.findById(req.params.id).lean();
  if (!c || !canView(req, c)) return res.status(404).json({ error: 'Challan not found' });
  res.json(shape(req, c));
}));

app.post('/api/challans', wrap(async (req, res) => {
  const data = pickBody(req.body);
  const doc = new Challan({ ...data, createdBy: byUser(req.user) });
  await doc.validate(['partyName', 'items', 'date']); // fail before burning a number
  doc.challanNo = await nextChallanNo();
  await doc.save();
  res.status(201).json(shape(req, doc));
}));

app.put('/api/challans/:id', wrap(async (req, res) => {
  const c = await Challan.findById(req.params.id);
  if (!c || !canEdit(req, c)) return res.status(404).json({ error: 'Challan not found' });
  Object.assign(c, pickBody(req.body), { updatedBy: byUser(req.user) });
  await c.save();
  res.json(shape(req, c));
}));

app.delete('/api/challans/:id', auth.requireAdmin, wrap(async (req, res) => {
  const c = await Challan.findByIdAndDelete(req.params.id);
  if (!c) return res.status(404).json({ error: 'Challan not found' });
  res.json({ ok: true });
}));

// One PDF holding the Original Copy followed by the Duplicate Copy (?download=1 to force download)
app.get('/api/challans/:id/pdf', wrap(async (req, res) => {
  const c = await Challan.findById(req.params.id).lean();
  if (!c || !canView(req, c)) return res.status(404).json({ error: 'Challan not found' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="E-Challan-${fmtNo(c.challanNo)}.pdf"`);
  renderChallan(c, res);
}));

app.use((err, req, res, next) => {
  if (err.name === 'ValidationError') {
    return res.status(400).json({ error: Object.values(err.errors).map((e) => e.message).join(', ') });
  }
  if (err.name === 'CastError') return res.status(404).json({ error: 'Challan not found' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

mongoose.connect(MONGODB_URI).then(() => {
  app.listen(PORT, () => console.log(`E-Challan running at http://localhost:${PORT}`));
}).catch((e) => {
  console.error('Could not connect to MongoDB:', e.message);
  process.exit(1);
});
