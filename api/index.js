const webpush = require('web-push');
const { createClient } = require('@supabase/supabase-js');

async function sendPushToUser(supabase, userId, title, body, icon) {
  try {
    const { data: subs, error } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', userId)
      .limit(1);

    if (error || !subs || subs.length === 0) return;

    const subscription = subs[0];
    const payload = JSON.stringify({
      title,
      body: body || '',
      icon: icon || '/favicon.png'
    });

    await webpush.sendNotification({
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.p256dh,
        auth: subscription.auth
      }
    }, payload);
  } catch (e) {
    console.error('sendPush exception:', e);
  }
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    res.end('Method Not Allowed');
    return;
  }

  const auth = req.headers?.authorization;
  const expected = `Bearer ${process.env.CRON_SECRET}`;

  if (!process.env.CRON_SECRET || auth !== expected) {
    res.statusCode = 401;
    res.end('Unauthorized');
    return;
  }

  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({
      ok: false,
      error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY'
    }));
    return;
  }

  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({
      ok: false,
      error: 'Missing VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY'
    }));
    return;
  }

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  webpush.setVapidDetails(
    'mailto:admin@ur-mission.app',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  // --- PUSH LOGIC ---
  try {
    const { data: users, error } = await supabase
      .from('user_data')
      .select('user_id, settings');

    if (error) {
      console.error('Cron DB error:', error);
    } else if (users) {
      for (const user of users) {
        const userId = user.user_id;
        const settings = user.settings || {};
        const pendingRewards = Array.isArray(settings.pendingRewards) ? settings.pendingRewards : [];
        const wheelReady = !!settings.wheelReady;

        // Priority: admin_gift > wheel_ready
        if (pendingRewards.length > 0) {
          await sendPushToUser(supabase, userId, '🎁 Вам подарили pts/XP!', 'Откройте приложение, чтобы забрать награду.', '/favicon.png');
        } else if (wheelReady) {
          await sendPushToUser(supabase, userId, '🎯 Колесо фортуны готово!', 'Время крутить колесо!', '/favicon.png');
        }
      }
    }
  } catch (e) {
    console.error('Cron push exception:', e);
  }
  // --- END PUSH LOGIC ---

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ ok: true, ts: new Date().toISOString() }));
};