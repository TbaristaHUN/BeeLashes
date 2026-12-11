const nodemailer = require('nodemailer');

const hasSmtpConfig =
    process.env.SMTP_HOST &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASS;

const transporter = hasSmtpConfig
    ? nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: Number(process.env.SMTP_PORT) === 465,
          auth: {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASS
          }
      })
    : null;

function formatHungarianDateTime(isoString) {
    const dt = new Date(isoString);
    return dt.toLocaleString('hu-HU', {
        timeZone: 'Europe/Budapest',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    });
}

async function sendBookingEmails({
    customerName,
    customerEmail,
    customerPhone,
    specialistName,
    serviceName,
    startTime,
    notes,
    cancelToken
}) {
    const formattedDate = formatHungarianDateTime(startTime);
    const apiBaseUrl = process.env.PUBLIC_API_URL || `http://127.0.0.1:${process.env.PORT || 5001}/api`;
    const cancelUrl = cancelToken ? `${apiBaseUrl}/bookings/cancel/${cancelToken}` : '';
    const fromAddress = process.env.MAIL_FROM || `"BeeLashes" <${process.env.SMTP_USER || 'noreply@beelashes.local'}>`;
    const salonEmail = process.env.SALON_NOTIFY_EMAIL || process.env.SMTP_USER;

    if (!transporter) {
        console.log('--- E-MAIL SZIMULÁCIÓ (SMTP nincs beállítva a .env-ben) ---');
        console.log('Vendég:', customerName, '| E-mail:', customerEmail || 'nincs megadva', '| Tel:', customerPhone);
        console.log('Szolgáltatás:', serviceName, '| Szakember:', specialistName);
        console.log('Időpont:', formattedDate);
        if (cancelUrl) console.log('Lemondási link:', cancelUrl);
        if (notes) console.log('Megjegyzés:', notes);
        console.log('------------------------------------------------------------');
        return;
    }

    const tasks = [];

    if (customerEmail) {
        tasks.push(
            transporter.sendMail({
                from: fromAddress,
                to: customerEmail,
                subject: `BeeLashes – Időpont visszaigazolás (${formattedDate})`,
                html: `
                    <div style="font-family: Arial, sans-serif; color: #1E1916; line-height: 1.6;">
                        <h2 style="margin-bottom: 8px;">Kedves ${customerName}!</h2>
                        <p>Köszönjük a foglalásodat a <strong>BeeLashes</strong> szalonba. Az alábbi időpontot rögzítettük:</p>
                        <ul>
                            <li><strong>Szakember:</strong> ${specialistName}</li>
                            <li><strong>Szolgáltatás:</strong> ${serviceName}</li>
                            <li><strong>Időpont:</strong> ${formattedDate}</li>
                            ${notes ? `<li><strong>Megjegyzés:</strong> ${notes}</li>` : ''}
                        </ul>
                        ${
                            cancelUrl
                                ? `<p>Ha közbejött valami, az alábbi linken tudod lemondani az időpontot:<br>
                                   <a href="${cancelUrl}">${cancelUrl}</a></p>`
                                : ''
                        }
                        <p>Várunk szeretettel!<br><strong>BeeLashes – ${specialistName}</strong></p>
                    </div>
                `
            })
        );
    }

    if (salonEmail) {
        tasks.push(
            transporter.sendMail({
                from: fromAddress,
                to: salonEmail,
                subject: `Új BeeLashes foglalás: ${customerName} (${formattedDate})`,
                html: `
                    <div style="font-family: Arial, sans-serif; color: #1E1916; line-height: 1.6;">
                        <h3>Új időpontfoglalás érkezett</h3>
                        <ul>
                            <li><strong>Vendég:</strong> ${customerName}</li>
                            <li><strong>Telefon:</strong> ${customerPhone}</li>
                            <li><strong>E-mail:</strong> ${customerEmail || '–'}</li>
                            <li><strong>Szolgáltatás:</strong> ${serviceName}</li>
                            <li><strong>Időpont:</strong> ${formattedDate}</li>
                            <li><strong>Megjegyzés:</strong> ${notes || '–'}</li>
                        </ul>
                    </div>
                `
            })
        );
    }

    await Promise.all(tasks);
}

module.exports = { sendBookingEmails };