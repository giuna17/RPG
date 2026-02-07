package com.giuna17.duoquestrpg

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class MyFirebaseMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        Log.d("FCM", "Message received: ${remoteMessage.notification?.title} - ${remoteMessage.notification?.body}")
        // You can customize how to display the notification here
        // For now, Firebase will automatically show the notification if it has notification payload
    }

    override fun onNewToken(token: String) {
        Log.d("FCM", "New token: $token")
        // Send token to your server if needed
    }
}
