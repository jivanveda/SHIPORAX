// routes/auth.js
// Admin and client login are completely separate routes with separate JWT secrets.
// There is NO shared login endpoint and NO cross-linking between them.

const router = require('express').Router();
const jwt    = require('jsonwebtoken');
const User   = require('../models/User');
const { adminAuth } = require('../middleware/auth');

// ── ADMIN LOGIN ───────────────────────────────────────────────────────────────
// POST /api/auth/admin/login
// Only returns tokens signed with ADMIN_JWT_SECRET
router.post('/admin/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const user = await User.findOne({ email: email.toLowerCase(), role: 'admin' });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const match = await user.matchPassword(password);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user._id, role: 'admin', name: user.name },
      process.env.ADMIN_JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CLIENT LOGIN ──────────────────────────────────────────────────────────────
// POST /api/auth/client/login
// Only returns tokens signed with CLIENT_JWT_SECRET
router.post('/client/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const user = await User.findOne({ email: email.toLowerCase(), role: 'client' });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    if (!user.isActive) return res.status(403).json({ error: 'Account is deactivated. Contact support.' });

    const match = await user.matchPassword(password);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user._id, role: 'client', name: user.name },
      process.env.CLIENT_JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: Create/manage client accounts ─────────────────────────────────────
// POST /api/auth/admin/clients  — admin creates a new client with custom password
router.post('/admin/clients', adminAuth, async (req, res) => {
  try {
    const { name, email, phone, password, companyName, gstNumber, defaultPickupAddress } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email, and password are required' });
    }

    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists) return res.status(400).json({ error: 'Email already registered' });

    const client = await User.create({
      name, email, phone, password,
      role: 'client',
      companyName, gstNumber,
      defaultPickupAddress
    });

    res.status(201).json({ message: 'Client created', client });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/auth/admin/clients/:id/password  — admin resets a client's password
router.patch('/admin/clients/:id/password', adminAuth, async (req, res) => {
  try {
    const { password } = req.body;
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const client = await User.findOne({ _id: req.params.id, role: 'client' });
    if (!client) return res.status(404).json({ error: 'Client not found' });

    client.password = password; // pre-save hook hashes it
    await client.save();

    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/admin/clients  — list all clients
router.get('/admin/clients', adminAuth, async (req, res) => {
  try {
    const clients = await User.find({ role: 'client' }).sort({ createdAt: -1 });
    res.json(clients);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/auth/admin/clients/:id  — update client profile / toggle active
router.patch('/admin/clients/:id', adminAuth, async (req, res) => {
  try {
    const allowed = ['name', 'phone', 'companyName', 'gstNumber', 'isActive', 'defaultPickupAddress', 'walletBalance'];
    const updates = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });

    const client = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'client' },
      { $set: updates },
      { new: true }
    );
    if (!client) return res.status(404).json({ error: 'Client not found' });
    res.json(client);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
