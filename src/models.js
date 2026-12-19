const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema({
  _id: String,
  seq: Number,
});
const Counter = mongoose.model('Counter', counterSchema);

const itemSchema = new mongoose.Schema(
  {
    ticketLocation: { type: String, trim: true, default: '' }, // ticket ID and/or site location
    itemName: { type: String, trim: true, default: '' },
    model: { type: String, trim: true, default: '' },
    description: { type: String, required: true, trim: true }, // serial number
    quantity: { type: String, required: true, trim: true },
    serials: { type: [String], default: [] },
  },
  { _id: false }
);

const challanSchema = new mongoose.Schema(
  {
    challanNo: { type: Number, unique: true, index: true },
    date: { type: Date, required: true },
    partyName: { type: String, required: true, trim: true },
    address1: { type: String, trim: true, default: '' },
    address2: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, default: '', maxlength: 400 },
    items: {
      type: [itemSchema],
      validate: [(v) => v.length > 0, 'Add at least one item'],
    },
  },
  { timestamps: true }
);

challanSchema.index({ 'items.serials': 1 });

// Who created / last edited a challan (name copied in so history survives renames)
const byUserSchema = new mongoose.Schema(
  { id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, name: String, username: String },
  { _id: false }
);
challanSchema.add({ createdBy: byUserSchema, updatedBy: byUserSchema });

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    username: { type: String, required: true, unique: true, trim: true, lowercase: true, match: [/^[a-z0-9._-]{3,30}$/, 'Username: 3-30 letters, numbers, . _ -'] },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['admin', 'user'], default: 'user' },
    active: { type: Boolean, default: true },
    tokenVersion: { type: Number, default: 0 }, // bumped on password reset / deactivation to log the user out everywhere
  },
  { timestamps: true }
);
const User = mongoose.model('User', userSchema);

const Challan = mongoose.model('Challan', challanSchema);

/** Atomically reserves the next challan number. */
async function nextChallanNo() {
  const start = Number(process.env.CHALLAN_START || 1);
  // Seed the counter so the first $inc lands on CHALLAN_START.
  await Counter.updateOne(
    { _id: 'challanNo' },
    { $setOnInsert: { seq: start - 1 } },
    { upsert: true }
  );
  const c = await Counter.findOneAndUpdate(
    { _id: 'challanNo' },
    { $inc: { seq: 1 } },
    { returnDocument: 'after' }
  );
  return c.seq;
}

/** Number the next challan will receive (without reserving it). */
async function peekChallanNo() {
  const c = await Counter.findById('challanNo');
  return c ? c.seq + 1 : Number(process.env.CHALLAN_START || 1);
}

module.exports = { Challan, Counter, User, nextChallanNo, peekChallanNo };
