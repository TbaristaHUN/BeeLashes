const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();
const pool = require('./config/db');
const bookingRoutes = require('./routes/bookings');
const adminRoutes = require('./routes/admin');
const { startGdprScheduler } = require('./utils/gdprCleanup');

const app = express();
const PORT = process.env.PORT || 5001;

app.use(cors());
app.use(express.json());

app.use('/api/bookings', bookingRoutes);
app.use('/api/admin', adminRoutes);
app.use(express.static(path.join(__dirname, '..')));

app.get('/api/health', async (req, res) => {
    try {
        const result = await pool.query('SELECT COUNT(*)::int AS service_count FROM services');
        res.json({
            status: 'OK',
            message: 'BeeLashes API és Neon adatbázis működik!',
            serviceCount: result.rows[0].service_count
        });
    } catch (err) {
        console.error('Adatbázis hiba:', err);
        res.status(500).json({ status: 'ERROR', message: 'Nem sikerült csatlakozni az adatbázishoz.' });
    }
});

app.listen(PORT, () => {
    console.log(`BeeLashes szerver fut a http://localhost:${PORT} címen`);
    startGdprScheduler();
});
