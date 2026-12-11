const crypto = require('crypto');
const express = require('express');
const pool = require('../config/db');
const { sendBookingEmails } = require('../utils/mailer');

const router = express.Router();
const SPECIALIST_NAME = 'Bucskó Beáta';

router.get('/init-data', async (req, res) => {
    try {
        const services = await pool.query(
            'SELECT id, category, name, price_text, duration_minutes FROM services ORDER BY id'
        );
        res.json({
            specialistName: SPECIALIST_NAME,
            services: services.rows
        });
    } catch (err) {
        console.error('Init data hiba:', err);
        res.status(500).json({ message: 'Nem sikerült betölteni a szolgáltatásokat.' });
    }
});

router.get('/available-slots', async (req, res) => {
    const { date } = req.query;
    if (!date) {
        return res.status(400).json({ message: 'Hiányzó dátum paraméter.' });
    }

    try {
        const availRes = await pool.query(
            `SELECT start_time::text AS start_time, end_time::text AS end_time
             FROM specialist_availabilities
             WHERE work_date = $1::date
             ORDER BY start_time ASC`,
            [date]
        );

        const dayStart = `${date}T00:00:00.000Z`;
        const dayEnd = `${date}T23:59:59.999Z`;

        const busyRes = await pool.query(
            `SELECT start_time, end_time
             FROM bookings
             WHERE status != 'cancelled'
               AND start_time >= $1
               AND start_time <= $2`,
            [dayStart, dayEnd]
        );

        res.json({
            isOpen: availRes.rows.length > 0,
            availabilities: availRes.rows,
            busySlots: busyRes.rows
        });
    } catch (err) {
        console.error('Available slots hiba:', err);
        res.status(500).json({ message: 'Hiba az időpontok lekérdezésekor.' });
    }
});

router.post('/', async (req, res) => {
    const { serviceId, customerName, customerPhone, customerEmail, startTime, notes } = req.body;

    if (!serviceId || !customerName || !customerPhone || !startTime) {
        return res.status(400).json({ message: 'Minden kötelező mezőt ki kell tölteni!' });
    }

    try {
        const serviceRes = await pool.query(
            'SELECT name, price_text, duration_minutes FROM services WHERE id = $1',
            [serviceId]
        );
        if (serviceRes.rows.length === 0) {
            return res.status(404).json({ message: 'A kiválasztott szolgáltatás nem található.' });
        }

        const { name: serviceName, price_text: priceText, duration_minutes: durationMinutes } = serviceRes.rows[0];
        const start = new Date(startTime);
        const end = new Date(start.getTime() + durationMinutes * 60000);
        const cancelToken = crypto.randomBytes(24).toString('hex');

        const overlapCheck = await pool.query(
            `SELECT id FROM bookings
             WHERE status != 'cancelled'
               AND (start_time < $2 AND end_time > $1)`,
            [start.toISOString(), end.toISOString()]
        );

        if (overlapCheck.rows.length > 0) {
            return res.status(409).json({
                message: 'Sajnos ez az időpont időközben foglalt lett. Válassz másikat!'
            });
        }

        const insertRes = await pool.query(
            `INSERT INTO bookings (service_id, customer_name, customer_phone, customer_email, start_time, end_time, notes, cancel_token)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING *`,
            [
                serviceId,
                customerName.trim(),
                customerPhone.trim(),
                customerEmail?.trim() || '',
                start.toISOString(),
                end.toISOString(),
                notes?.trim() || '',
                cancelToken
            ]
        );

        sendBookingEmails({
            customerName: customerName.trim(),
            customerEmail: customerEmail?.trim() || '',
            customerPhone: customerPhone.trim(),
            specialistName: SPECIALIST_NAME,
            serviceName: `${serviceName} (${priceText})`,
            startTime: start.toISOString(),
            notes: notes?.trim() || '',
            cancelToken
        }).catch((mailErr) => console.error('E-mail értesítő hiba:', mailErr));

        res.status(201).json({
            message: 'Időpont sikeresen lefoglalva!',
            booking: insertRes.rows[0],
            details: {
                specialistName: SPECIALIST_NAME,
                serviceName: `${serviceName} (${priceText})`,
                startTime: start.toISOString(),
                endTime: end.toISOString()
            }
        });
    } catch (err) {
        console.error('Foglalás mentési hiba:', err);
        res.status(500).json({ message: 'Szerverhiba a foglalás mentésekor.' });
    }
});

router.get('/cancel/:token', async (req, res) => {
    const { token } = req.params;

    if (!token || !/^[a-f0-9]{48}$/i.test(token)) {
        return res.status(400).send('<h2>Érvénytelen lemondási hivatkozás.</h2>');
    }

    try {
        const result = await pool.query(
            `UPDATE bookings
             SET status = 'cancelled'
             WHERE cancel_token = $1
               AND status != 'cancelled'
             RETURNING id, customer_name, start_time`,
            [token]
        );

        if (result.rows.length === 0) {
            return res
                .status(404)
                .send('<h2>Ez a lemondási hivatkozás már felhasználásra került vagy nem található.</h2>');
        }

        const booking = result.rows[0];
        const formattedDate = new Date(booking.start_time).toLocaleString('hu-HU', {
            timeZone: 'Europe/Budapest',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });

        res.send(`
            <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 60px auto; padding: 28px; border: 1px solid #D8C8B8; border-radius: 12px; background: #FAF6F1; color: #1E1916;">
                <h2>Időpont lemondva</h2>
                <p>Kedves <strong>${booking.customer_name}</strong>! A <strong>${formattedDate}</strong> időpontra szóló foglalásodat sikeresen lemondtuk.</p>
                <p>Ha később új időpontot szeretnél foglalni, bármikor várunk a BeeLashes felületén.</p>
            </div>
        `);
    } catch (err) {
        console.error('Lemondási hiba:', err);
        res.status(500).send('<h2>Szerverhiba történt a lemondás során.</h2>');
    }
});

module.exports = router;