const pool = require('../config/db');

async function runGdprCleanup() {
    try {
        const bookingsRes = await pool.query(`
            UPDATE bookings
            SET customer_name = 'Anonimizált vendég (GDPR)',
                customer_phone = '',
                customer_email = '',
                notes = '',
                cancel_token = NULL
            WHERE end_time < NOW() - INTERVAL '30 days'
              AND customer_name != 'Anonimizált vendég (GDPR)'
        `);

        if (bookingsRes.rowCount > 0) {
            console.log(`GDPR tisztítás lefutott: ${bookingsRes.rowCount} régi foglalás anonimizálva.`);
        }
    } catch (err) {
        console.error('GDPR automatikus tisztítási hiba:', err);
    }
}

function startGdprScheduler() {
    runGdprCleanup();
    const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
    setInterval(runGdprCleanup, TWENTY_FOUR_HOURS);
}

module.exports = { startGdprScheduler };