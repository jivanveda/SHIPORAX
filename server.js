// server.js
require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const mongoose   = require('mongoose');
const path       = require('path');

const app = express();

// ── Middleware ─────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Static Files ───────────────────────────────────────────────────────────────
// Admin and client panels served from separate folders — no shared login page
app.use('/admin',  express.static(path.join(__dirname, 'public/admin')));
app.use('/client', express.static(path.join(__dirname, 'public/client')));

// ── API Routes ─────────────────────────────────────────────────────────────────
app.use('/api/auth',   require('./routes/auth'));
app.use('/api/orders', require('./routes/orders'));

// ── Selloship Webhook ──────────────────────────────────────────────────────────
// Selloship will POST to: https://yourdomain.com/api/orders/webhook/selloship
// Make sure this URL is registered in your Selloship dashboard

// ── Root redirects ─────────────────────────────────────────────────────────────
// Admin: yoursite.com/admin  → /admin/login.html
// Client: yoursite.com/client → /client/login.html
// No shared login page exists
app.get('/admin', (_, res) => res.redirect('/admin/login.html'));
app.get('/client', (_, res) => res.redirect('/client/login.html'));

// ── DB Connect & Start ─────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;

mongoose.connect(process.env.MONGO_URI)
  .then(async () => {
    console.log('✅ MongoDB connected');

    // Create default admin if none exists
    const User = require('./models/User');
    const adminExists = await User.findOne({ role: 'admin' });
    if (!adminExists) {
      await User.create({
        name:     'Super Admin',
        email:    'admin@example.com',
        password: 'Admin@123',
        role:     'admin'
      });
      console.log('✅ Default admin created: admin@example.com / Admin@123  (CHANGE THIS!)');
    }

    app.listen(PORT, () => {
      console.log(`🚀 Server running on port ${PORT}`);
      console.log(`   Admin panel:  http://localhost:${PORT}/admin`);
      console.log(`   Client panel: http://localhost:${PORT}/client`);
    });
  })
  .catch(err => {
    console.error('❌ MongoDB connection failed:', err);
    process.exit(1);
  });
