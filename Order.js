// models/Order.js
const mongoose = require('mongoose');

const itemSchema = new mongoose.Schema({
  name:      { type: String, required: true },
  quantity:  { type: Number, required: true, min: 1 },
  skuCode:   { type: String, required: true },
  itemPrice: { type: Number, required: true },
  category:  String
}, { _id: false });

const addressSchema = new mongoose.Schema({
  name:     { type: String, required: true },
  phone:    { type: String, required: true },
  email:    String,
  address1: { type: String, required: true },
  address2: String,
  city:     { type: String, required: true },
  state:    { type: String, required: true },
  pincode:  { type: String, required: true },
  country:  { type: String, default: 'India' },
  alternatePhone: String
}, { _id: false });

const orderSchema = new mongoose.Schema({
  // ── Owner ───────────────────────────────────────────────────────────────────
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

  // ── Reference ───────────────────────────────────────────────────────────────
  orderCode: { type: String, required: true, unique: true },

  // ── Status Lifecycle ─────────────────────────────────────────────────────────
  // 'order'    → created, editable, not yet shipped
  // 'shipped'  → AWB assigned, moved to Shipments tab, no longer editable
  // 'cancelled'→ cancelled before shipping
  // 'delivered'→ delivered (updated via webhook)
  // 'rto'      → returned to origin
  status: {
    type: String,
    enum: ['order', 'shipped', 'cancelled', 'delivered', 'rto', 'out_for_delivery', 'in_transit'],
    default: 'order',
    index: true
  },

  // ── Package Details ──────────────────────────────────────────────────────────
  weight:  { type: Number, required: true }, // grams
  length:  { type: String, required: true }, // mm
  height:  { type: String, required: true }, // mm
  breadth: { type: String, required: true }, // mm
  items:   { type: [itemSchema], required: true },

  // ── Addresses ────────────────────────────────────────────────────────────────
  deliveryAddress: { type: addressSchema, required: true },
  pickupAddress:   { type: addressSchema, required: true },
  returnAddress:   { type: addressSchema, required: true },

  // ── Payment ──────────────────────────────────────────────────────────────────
  paymentMode:       { type: String, enum: ['COD', 'PREPAID'], required: true },
  totalAmount:       { type: String, required: true },
  collectableAmount: { type: String, required: true },

  // ── Courier Preference ────────────────────────────────────────────────────────
  // Set when client/admin picks a courier at ship time
  preferredCourierName: String,
  preferredCourierId:   String,

  // ── AWB / Selloship ──────────────────────────────────────────────────────────
  // Populated ONLY after successful waybill creation
  awb:           String,
  shippingLabel: String, // PDF URL
  courierName:   String, // Actual courier assigned by Selloship
  routingCode:   String,
  isReversePickup: { type: Boolean, default: false },

  // ── Tracking ─────────────────────────────────────────────────────────────────
  trackingHistory: [{
    status:    String,
    location:  String,
    timestamp: Date,
    remark:    String
  }],
  currentTrackingStatus: String,
  lastTrackedAt:         Date,

  // ── Manifest ─────────────────────────────────────────────────────────────────
  manifestNumber:      String,
  manifestDownloadUrl: String,

  // ── Notes ────────────────────────────────────────────────────────────────────
  adminNotes:  String,
  clientNotes: String,

  // ── Timestamps ───────────────────────────────────────────────────────────────
  shippedAt:   Date,
  cancelledAt: Date,
  deliveredAt: Date

}, { timestamps: true });

// ── Helpers ───────────────────────────────────────────────────────────────────

// Orders tab: status = 'order' or 'cancelled' (no AWB yet)
orderSchema.statics.findOrders = function (clientId) {
  const q = { status: { $in: ['order', 'cancelled'] } };
  if (clientId) q.clientId = clientId;
  return this.find(q).sort({ createdAt: -1 });
};

// Shipments tab: AWB assigned
orderSchema.statics.findShipments = function (clientId) {
  const q = { status: { $nin: ['order', 'cancelled'] } };
  if (clientId) q.clientId = clientId;
  return this.find(q).sort({ shippedAt: -1 });
};

// Can edit only while status = 'order' (no AWB assigned)
orderSchema.methods.isEditable = function () {
  return this.status === 'order';
};

module.exports = mongoose.model('Order', orderSchema);
