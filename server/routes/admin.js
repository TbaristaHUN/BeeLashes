const express = require('express');
const pool = require('../config/db');

const router = express.Router();

async function getCurrentAdminPassword() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS admin_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    `);

    const res = await pool.query(
        'SELECT value FROM admin_settings WHERE key = $1',
        ['admin_password']
    );

    if (res.rows.length > 0 && res.rows[0].value) {
        return res.rows[0].value;
    }

    return process.env.ADMIN_PASSWORD || '';
}

async function requireAdmin(req, res, next) {
    try {
        const provided = req.header('x-admin-password');
        const expected = await getCurrentAdminPassword();

        if (!expected) {
            return res.status(500).json({ message: 'Hiányzik az ADMIN_PASSWORD beállítás.' });
        }
        if (!provided || provided !== expected) {
            return res.status(401).json({ message: 'Hibás vagy hiányzó admin jelszó.' });
        }
        next();
    } catch (err) {
        console.error('Admin hitelesítési hiba:', err);
        res.status(500).json({ message: 'Szerverhiba a hitelesítés során.' });
    }
}

router.use(requireAdmin);

router.post('/change-password', async (req, res) => {
    const { newPassword } = req.body;

    if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 6) {
        return res.status(400).json({ message: 'Az új jelszónak legalább 6 karakter hosszúnak kell lennie.' });
    }

    const cleanPassword = newPassword.trim();

    try {
        await pool.query(
            `INSERT INTO admin_settings (key, value)
             VALUES ($1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
            ['admin_password', cleanPassword]
        );
        res.json({ message: 'Az admin jelszó sikeresen megváltozott!' });
    } catch (err) {
        console.error('Jelszóváltoztatási hiba:', err);
        res.status(500).json({ message: 'Nem sikerült menteni az új jelszót.' });
    }
});

router.get('/bookings', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                b.id,
                b.customer_name,
                b.customer_phone,
                b.customer_email,
                b.start_time,
                b.end_time,
                b.status,
                b.notes,
                b.created_at,
                s.name AS service_name,
                s.category AS service_category,
                s.price_text,
                s.duration_minutes
             FROM bookings b
             LEFT JOIN services s ON b.service_id = s.id
             ORDER BY b.start_time ASC`
        );
        res.json({ bookings: result.rows });
    } catch (err) {
        console.error('Admin foglalás lista hiba:', err);
        res.status(500).json({ message: 'Nem sikerült lekérdezni a foglalásokat.' });
    }
});

router.patch('/bookings/:id/status', async (req, res) => {
    const id = Number(req.params.id);
    const { status } = req.body;
    const allowedStatuses = ['pending', 'confirmed', 'cancelled'];

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ message: 'Érvénytelen foglalás ID.' });
    }
    if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ message: 'Érvénytelen státusz.' });
    }

    try {
        const result = await pool.query(
            `UPDATE bookings
             SET status = $1
             WHERE id = $2
             RETURNING id, status`,
            [status, id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ message: 'A foglalás nem található.' });
        }
        res.json({ message: 'Státusz frissítve.', booking: result.rows[0] });
    } catch (err) {
        console.error('Státusz frissítési hiba:', err);
        res.status(500).json({ message: 'Nem sikerült frissíteni a státuszt.' });
    }
});

router.delete('/bookings/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ message: 'Érvénytelen foglalás ID.' });
    }

    try {
        const result = await pool.query(
            'DELETE FROM bookings WHERE id = $1 RETURNING id',
            [id]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ message: 'A foglalás nem található.' });
        }
        res.json({ message: 'Foglalás törölve.' });
    } catch (err) {
        console.error('Foglalás törlési hiba:', err);
        res.status(500).json({ message: 'Nem sikerült törölni a foglalást.' });
    }
});

router.get('/availabilities', async (req, res) => {
    const { from, to, date } = req.query;

    try {
        if (date) {
            const r = await pool.query(
                `SELECT id, work_date::text AS work_date, start_time::text AS start_time, end_time::text AS end_time
                 FROM specialist_availabilities
                 WHERE work_date = $1::date
                 ORDER BY start_time ASC`,
                [date]
            );
            return res.json({ availabilities: r.rows });
        }

        if (from && to) {
            const r = await pool.query(
                `SELECT id, work_date::text AS work_date, start_time::text AS start_time, end_time::text AS end_time
                 FROM specialist_availabilities
                 WHERE work_date >= $1::date AND work_date <= $2::date
                 ORDER BY work_date ASC, start_time ASC`,
                [from, to]
            );
            return res.json({ availabilities: r.rows });
        }

        const r = await pool.query(
            `SELECT id, work_date::text AS work_date, start_time::text AS start_time, end_time::text AS end_time
             FROM specialist_availabilities
             ORDER BY work_date ASC, start_time ASC`
        );
        res.json({ availabilities: r.rows });
    } catch (err) {
        console.error('Availabilities GET hiba:', err);
        res.status(500).json({ message: 'Nem sikerült lekérdezni a ráéréseket.' });
    }
});

router.post('/availabilities/week', async (req, res) => {
    const { weekStart, days } = req.body;

    if (!weekStart || !Array.isArray(days) || days.length === 0) {
        return res.status(400).json({ message: 'Hiányzó heti ráérési adatok.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        for (const item of days) {
            if (!item.workDate) continue;

            await client.query(
                'DELETE FROM specialist_availabilities WHERE work_date = $1::date',
                [item.workDate]
            );

            if (item.enabled && item.startTime && item.endTime && item.endTime > item.startTime) {
                await client.query(
                    `INSERT INTO specialist_availabilities (work_date, start_time, end_time)
                     VALUES ($1::date, $2::time, $3::time)`,
                    [item.workDate, item.startTime, item.endTime]
                );
            }
        }

        await client.query('COMMIT');
        res.json({ message: 'Egész hetes ráérés sikeresen mentve!' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Week availability save hiba:', err);
        res.status(500).json({ message: 'Hiba a heti ráérés mentésekor.' });
    } finally {
        client.release();
    }
});

router.delete('/availabilities/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ message: 'Érvénytelen ráérés ID.' });
    }

    try {
        const r = await pool.query(
            'DELETE FROM specialist_availabilities WHERE id = $1 RETURNING id',
            [id]
        );
        if (r.rows.length === 0) {
            return res.status(404).json({ message: 'A ráérés nem található.' });
        }
        res.json({ message: 'Ráérés törölve.' });
    } catch (err) {
        console.error('Availability delete hiba:', err);
        res.status(500).json({ message: 'Hiba a ráérés törlésekor.' });
    }
});

module.exports = router;
