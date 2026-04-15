// utils/selloship.js
const axios = require('axios');

const BASE_URL = 'https://selloship.com/api/lock_actvs/channels';

let _token     = null;
let _tokenExp  = null;

// ── Auth ──────────────────────────────────────────────────────────────────────

async function getToken() {
  if (_token && _tokenExp && Date.now() < _tokenExp) return _token;

  const res = await axios.post(`${BASE_URL}/authToken`, {
    username: process.env.SELLOSHIP_USERNAME,
    password: process.env.SELLOSHIP_PASSWORD
  }, { headers: { 'Content-Type': 'application/json' } });

  if (res.data.status !== 'SUCCESS') {
    throw new Error(`Selloship auth failed: ${JSON.stringify(res.data)}`);
  }

  _token    = res.data.token;
  _tokenExp = Date.now() + 55 * 60 * 1000;
  return _token;
}

function authHeaders(token) {
  return { 'Content-Type': 'application/json', 'Authorization': token };
}

// ── Payload Validation ────────────────────────────────────────────────────────

function validateFields(obj, required, ctx) {
  const missing = required.filter(f => !obj[f] && obj[f] !== 0);
  if (missing.length) throw new Error(`[${ctx}] Missing: ${missing.join(', ')}`);
}

// ── Waybill Payload Builder ───────────────────────────────────────────────────

function buildPayload(order) {
  const {
    shipment, deliveryAddress, pickupAddress, returnAddress,
    paymentMode, totalAmount, collectableAmount,
    preferredCourierName, preferredCourierId, isLablePdf = true
  } = order;

  validateFields(shipment, ['orderCode', 'weight', 'length', 'height', 'breadth', 'items'], 'shipment');
  if (!Array.isArray(shipment.items) || !shipment.items.length) throw new Error('shipment.items required');
  shipment.items.forEach((item, i) => {
    validateFields(item, ['name', 'quantity', 'skuCode', 'itemPrice'], `items[${i}]`);
  });

  const addrFields = ['name', 'phone', 'address1', 'pincode', 'city', 'state', 'country'];
  validateFields(deliveryAddress, addrFields, 'deliveryAddress');
  validateFields(pickupAddress,   addrFields, 'pickupAddress');
  validateFields(returnAddress,   addrFields, 'returnAddress');

  if (!['COD', 'PREPAID'].includes(paymentMode?.toUpperCase())) throw new Error('paymentMode must be COD or PREPAID');
  if (!totalAmount || collectableAmount === undefined) throw new Error('totalAmount and collectableAmount required');

  const addr = (a) => ({
    name: a.name, phone: a.phone, address1: a.address1,
    pincode: a.pincode, city: a.city, state: a.state, country: a.country,
    ...(a.address2       && { address2: a.address2 }),
    ...(a.email          && { email: a.email }),
    ...(a.alternatePhone && { alternatePhone: a.alternatePhone })
  });

  return {
    Shipment: {
      orderCode: shipment.orderCode,
      weight:    shipment.weight,
      length:    String(shipment.length),
      height:    String(shipment.height),
      breadth:   String(shipment.breadth),
      items: shipment.items.map(item => ({
        name: item.name, quantity: item.quantity,
        skuCode: item.skuCode, itemPrice: item.itemPrice,
        ...(item.category && { category: item.category })
      }))
    },
    deliveryAddressDetails: addr(deliveryAddress),
    pickupAddressDetails:   addr(pickupAddress),
    returnAddressDetails:   addr(returnAddress),
    paymentMode:       paymentMode.toUpperCase(),
    totalAmount:       String(totalAmount),
    collectableAmount: String(collectableAmount),
    isLablePdf,
    ...(preferredCourierName && { courierName: preferredCourierName }),
    ...(preferredCourierId   && { courierId:   preferredCourierId })
  };
}

// ── API Calls ─────────────────────────────────────────────────────────────────

async function createWaybill(orderData) {
  const token   = await getToken();
  const payload = buildPayload(orderData);
  const res     = await axios.post(`${BASE_URL}/waybill`, payload, { headers: authHeaders(token) });
  if (res.data.status !== 'SUCCESS') throw new Error(`Waybill failed: ${res.data.message} (${res.data.reason})`);
  return { waybill: res.data.waybill, shippingLabel: res.data.shippingLabel, courierName: res.data.courierName, routingCode: res.data.routingCode };
}

async function createReverseWaybill(orderData) {
  const token   = await getToken();
  const payload = buildPayload(orderData);
  const res     = await axios.post(`${BASE_URL}/waybillRVP`, payload, { headers: authHeaders(token) });
  if (res.data.status !== 'SUCCESS') throw new Error(`RVP failed: ${res.data.message} (${res.data.reason})`);
  return { waybill: res.data.waybill, shippingLabel: res.data.shippingLabel, courierName: res.data.courierName, routingCode: res.data.routingCode };
}

async function getWaybillStatus(awbNumbers) {
  if (!Array.isArray(awbNumbers) || !awbNumbers.length) throw new Error('awbNumbers must be non-empty array');
  if (awbNumbers.length > 50) throw new Error('Max 50 AWBs per call');
  const token = await getToken();
  const query = awbNumbers.join(',');
  const res   = await axios.post(
    `${BASE_URL}/waybillDetails?waybills=${encodeURIComponent(query)}`,
    {}, { headers: authHeaders(token) }
  );
  if (res.data.Status !== 'SUCCESS') throw new Error(`Status fetch failed: ${JSON.stringify(res.data)}`);
  return res.data.waybillDetails;
}

async function cancelWaybill(awb) {
  if (!awb) throw new Error('AWB required');
  const token = await getToken();
  const res   = await axios.post(`${BASE_URL}/cancel`, { waybill: awb }, { headers: authHeaders(token) });
  if (res.data.status !== 'SUCCESS') throw new Error(`Cancel failed: ${res.data.message}`);
  return res.data;
}

async function generateManifest(awbNumbers) {
  if (!Array.isArray(awbNumbers) || !awbNumbers.length) throw new Error('awbNumbers required');
  const token = await getToken();
  const res   = await axios.post(`${BASE_URL}/manifest`, { awbNumbers }, { headers: authHeaders(token) });
  if (res.data.status !== 'SUCCESS') throw new Error(`Manifest failed: ${res.data.message}`);
  return res.data;
}

// ── Couriers ──────────────────────────────────────────────────────────────────

// Fetch available couriers from Selloship (for the ship dialog dropdown)
// Selloship returns courier options when you send package details to check availability
async function getAvailableCouriers(pickupPincode, deliveryPincode, weight, paymentMode) {
  const token = await getToken();
  try {
    const res = await axios.post(`${BASE_URL}/couriers`, {
      pickupPincode, deliveryPincode, weight, paymentMode
    }, { headers: authHeaders(token) });
    if (res.data.status === 'SUCCESS') return res.data.couriers || [];
    return [];
  } catch {
    // Selloship may not have a dedicated couriers endpoint — return empty so UI falls back gracefully
    return [];
  }
}

module.exports = {
  getToken,
  buildPayload,
  createWaybill,
  createReverseWaybill,
  getWaybillStatus,
  cancelWaybill,
  generateManifest,
  getAvailableCouriers
};
