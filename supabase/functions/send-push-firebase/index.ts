import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const FIREBASE_SERVER_KEY = Deno.env.get('FIREBASE_SERVER_KEY')
const FIREBASE_PROJECT_ID = Deno.env.get('FIREBASE_PROJECT_ID')

serve(async (req) => {
  try {
    const { token, title, body } = await req.json()
    if (!token || !title || !body) {
      return new Response(JSON.stringify({ error: 'Missing token/title/body' }), { status: 400 })
    }

    const res = await fetch(`https://fcm.googleapis.com/fcm/send`, {
      method: 'POST',
      headers: {
        Authorization: `key=${FIREBASE_SERVER_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: token,
        notification: { title, body },
        priority: 'high',
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      console.error('FCM error:', err)
      return new Response(JSON.stringify({ error: 'FCM error', details: err }), { status: 500 })
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  } catch (e) {
    console.error('Function error:', e)
    return new Response(JSON.stringify({ error: e.message }), { status: 500 })
  }
})
