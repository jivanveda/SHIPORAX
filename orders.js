// routes/orders.js
const router   = require('express').Router();
const Order    = require('../models/Order');
const { adminAuth, clientAuth, anyAuth } = require('../middleware/auth');
const selloship = require('../utils/selloship');

// ── Helper: build selloship order payload from Order document ─────────────────
function toSelloshipPayload(order) {
  return {
    shipment: {
      orderCode: order.orderCode,
      weight:    order.weight,
      length:    order.length,
      height:    order.height,
      breadth:   order.breadth,
      items:     order.items
    },
    deliveryAddress: order.deliveryAddress,
    pickupAddress:   order.pickupAddress,
    returnAddress:   order.returnAddress,
    paymentMode:     order.paymentMode,
    totalAmount:     order.totalAmount,
    collectableAmount: order.collectableAmount,
    preferredCourierName: order.preferredCourierName,
    preferredCourierId:   order.preferredCourierId
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// CLIENT ROUTES
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/orders?tab=orders|shipments  — client sees only their own
router.get('/', clientAuth, async (req, res) => {
  try {
    const { tab = 'orders' } = req.query;
    const orders = tab === 'shipments'
      ? await Order.findShipments(req.user._id)
      : await Order.findOrders(req.user._id);
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/orders/:id  — client can view their own order
router.get('/:id', clientAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, clientId: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/orders  — create new order (status = 'order', editable)
router.post('/', clientAuth, async (req, res) => {
  try {
    const {
      orderCode, weight, length, height, breadth, items,
      deliveryAddress, pickupAddress, returnAddress,
      paymentMode, totalAmount, collectableAmount, clientNotes
    } = req.body;

    // Auto-use client's default pickup/return address if not provided
    const pickup = pickupAddress || req.user.defaultPickupAddress;
    const ret    = returnAddress  || req.user.defaultPickupAddress;

    if (!pickup) return res.status(400).json({ error: 'Pickup address required (set default in profile or send in request)' });

    // Generate unique orderCode if not provided
    const code = orderCode || `ORD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const order = await Order.create({
      clientId: req.user._id,
      orderCode: code,
      status: 'order',
      weight, length, height, breadth, items,
      deliveryAddress, pickupAddress: pickup, returnAddress: ret,
      paymentMode, totalAmount, collectableAmount,
      clientNotes
    });

    res.status(201).json(order);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// PATCH /api/orders/:id  — edit order (only if status = 'order', no AWB)
router.patch('/:id', clientAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, clientId: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (!order.isEditable()) {
      return res.status(400).json({ error: 'Order cannot be edited after AWB is assigned' });
    }

    const editableFields = [
      'weight', 'length', 'height', 'breadth', 'items',
      'deliveryAddress', 'pickupAddress', 'returnAddress',
      'paymentMode', 'totalAmount', 'collectableAmount', 'clientNotes'
    ];

    editableFields.forEach(f => {
      if (req.body[f] !== undefined) order[f] = req.body[f];
    });

    await order.save();
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /api/orders/:id  — cancel order (only if no AWB)
router.delete('/:id', clientAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, clientId: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (!order.isEditable()) {
      return res.status(400).json({ error: 'Cannot cancel after AWB is assigned. Use the cancel shipment option.' });
    }

    order.status      = 'cancelled';
    order.cancelledAt = new Date();
    await order.save();

    res.json({ message: 'Order cancelled', order });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/orders/:id/ship  — SHIP the order: get AWB from Selloship, move to shipments tab
// Client can optionally pick a courier
router.post('/:id/ship', clientAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, clientId: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (!order.isEditable()) {
      return res.status(400).json({ error: 'Order is already shipped or cancelled' });
    }

    // Optionally set preferred courier from request body
    if (req.body.courierName) order.preferredCourierName = req.body.courierName;
    if (req.body.courierId)   order.preferredCourierId   = req.body.courierId;

    const isRvp = !!req.body.isReversePickup;
    order.isReversePickup = isRvp;

    // Build payload and call Selloship
    const payload = toSelloshipPayload(order);
    const result  = isRvp
      ? await selloship.createReverseWaybill(payload)
      : await selloship.createWaybill(payload);

    // Update order: assign AWB and move to shipments tab
    order.awb           = result.waybill;
    order.shippingLabel = result.shippingLabel;
    order.courierName   = result.courierName;
    order.routingCode   = result.routingCode;
    order.status        = 'shipped';
    order.shippedAt     = new Date();

    await order.save();

    res.json({
      message:       'Order shipped successfully',
      awb:           order.awb,
      shippingLabel: order.shippingLabel,
      courierName:   order.courierName,
      order
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/orders/:id/couriers  — get available couriers for this order
router.get('/:id/couriers', clientAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, clientId: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const couriers = await selloship.getAvailableCouriers(
      order.pickupAddress.pincode,
      order.deliveryAddress.pincode,
      order.weight,
      order.paymentMode
    );

    res.json({ couriers });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/orders/:id/cancel-shipment  — cancel AWB via Selloship (after shipping)
router.post('/:id/cancel-shipment', clientAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, clientId: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (!order.awb) return res.status(400).json({ error: 'No AWB assigned' });
    if (order.status === 'delivered') return res.status(400).json({ error: 'Cannot cancel a delivered shipment' });

    await selloship.cancelWaybill(order.awb);

    order.status      = 'cancelled';
    order.cancelledAt = new Date();
    await order.save();

    res.json({ message: 'Shipment cancelled', order });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ADMIN ROUTES
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/orders/admin/all?tab=orders|shipments&clientId=xxx
router.get('/admin/all', adminAuth, async (req, res) => {
  try {
    const { tab = 'orders', clientId } = req.query;
    const orders = tab === 'shipments'
      ? await Order.findShipments(clientId || null)
      : await Order.findOrders(clientId || null);
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/orders/admin/:id
router.get('/admin/:id', adminAuth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id).populate('clientId', 'name email companyName');
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/orders/admin/:id  — admin can edit any order (same editable rule applies)
router.patch('/admin/:id', adminAuth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (!order.isEditable()) {
      return res.status(400).json({ error: 'Order cannot be edited after AWB is assigned' });
    }

    const editableFields = [
      'weight', 'length', 'height', 'breadth', 'items',
      'deliveryAddress', 'pickupAddress', 'returnAddress',
      'paymentMode', 'totalAmount', 'collectableAmount', 'adminNotes'
    ];

    editableFields.forEach(f => {
      if (req.body[f] !== undefined) order[f] = req.body[f];
    });

    await order.save();
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/orders/admin/:id/ship  — admin ships on behalf of client
router.post('/admin/:id/ship', adminAuth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (!order.isEditable()) {
      return res.status(400).json({ error: 'Order is already shipped or cancelled' });
    }

    if (req.body.courierName) order.preferredCourierName = req.body.courierName;
    if (req.body.courierId)   order.preferredCourierId   = req.body.courierId;

    const isRvp = !!req.body.isReversePickup;
    order.isReversePickup = isRvp;

    const payload = toSelloshipPayload(order);
    const result  = isRvp
      ? await selloship.createReverseWaybill(payload)
      : await selloship.createWaybill(payload);

    order.awb           = result.waybill;
    order.shippingLabel = result.shippingLabel;
    order.courierName   = result.courierName;
    order.routingCode   = result.routingCode;
    order.status        = 'shipped';
    order.shippedAt     = new Date();

    await order.save();

    res.json({ message: 'Order shipped', awb: order.awb, shippingLabel: order.shippingLabel, order });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/orders/admin/:id/couriers  — get couriers for any order
router.get('/admin/:id/couriers', adminAuth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const couriers = await selloship.getAvailableCouriers(
      order.pickupAddress.pincode,
      order.deliveryAddress.pincode,
      order.weight,
      order.paymentMode
    );

    res.json({ couriers });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/orders/admin/manifest  — generate manifest PDF for multiple AWBs
router.post('/admin/manifest', adminAuth, async (req, res) => {
  try {
    const { awbNumbers } = req.body;
    if (!awbNumbers?.length) return res.status(400).json({ error: 'awbNumbers required' });
    const result = await selloship.generateManifest(awbNumbers);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ── Webhook: Selloship pushes tracking updates ────────────────────────────────
// POST /api/orders/webhook/selloship  — register this URL in Selloship dashboard
router.post('/webhook/selloship', async (req, res) => {
  try {
    const { waybillDetails, Status } = req.body;
    if (Status !== 'SUCCESS' || !waybillDetails?.waybill) {
      return res.status(400).json({ error: 'Invalid webhook payload' });
    }

    const { waybill, currentStatus, statusDate, location, remark } = waybillDetails;

    const order = await Order.findOne({ awb: waybill });
    if (!order) return res.status(404).json({ error: 'Order not found for AWB' });

    // Push to tracking history
    order.trackingHistory.push({
      status:    currentStatus,
      location:  location || '',
      timestamp: new Date(statusDate),
      remark:    remark || ''
    });

    order.currentTrackingStatus = currentStatus;
    order.lastTrackedAt         = new Date(statusDate);

    // Map Selloship status → our status
    const statusMap = {
      'DELIVERED':        'delivered',
      'RTO':              'rto',
      'OUT_FOR_DELIVERY': 'out_for_delivery',
      'IN_TRANSIT':       'in_transit'
    };

    const mapped = statusMap[currentStatus?.toUpperCase()];
    if (mapped) {
      order.status = mapped;
      if (mapped === 'delivered') order.deliveredAt = new Date(statusDate);
    }

    await order.save();
    res.json({ received: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
