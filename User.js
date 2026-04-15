// models/User.js
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  // ── Identity ────────────────────────────────────────────────────────────────
  name:     { type: String, required: true, trim: true },
  email:    { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone:    { type: String, trim: true },

  // ── Auth ────────────────────────────────────────────────────────────────────
  // role: 'admin' uses ADMIN_JWT_SECRET, 'client' uses CLIENT_JWT_SECRET
  // Totally separate login flows — no shared endpoint, no shared UI link
  role:     { type: String, enum: ['admin', 'client'], required: true },
  password: { type: String, required: true },

  // ── Client-specific ─────────────────────────────────────────────────────────
  // Admin sets a custom password for each client (plain text stored hashed)
  companyName:  { type: String },
  gstNumber:    { type: String },
  isActive:     { type: Boolean, default: true },

  // ── Wallet ──────────────────────────────────────────────────────────────────
  walletBalance: { type: Number, default: 0 },

  // ── Address (default pickup) ────────────────────────────────────────────────
  defaultPickupAddress: {
    name:     String,
    phone:    String,
    address1: String,
    address2: String,
    city:     String,
    state:    String,
    pincode:  String,
    country:  { type: String, default: 'India' }
  }
}, { timestamps: true });

// Hash password before save
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

// Compare password
userSchema.methods.matchPassword = async function (plain) {
  return bcrypt.compare(plain, this.password);
};

// Never send password in JSON responses
userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
