package com.giuna17.duoquestrpg

import android.os.Bundle
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.webkit.JavascriptInterface
import androidx.appcompat.app.AppCompatActivity
import android.util.Log
import com.google.firebase.messaging.FirebaseMessaging

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webview)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = true
        webView.settings.allowContentAccess = true
        webView.settings.mediaPlaybackRequiresUserGesture = false

        // Enable debug for WebView
        WebView.setWebContentsDebuggingEnabled(true)

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                // After page loads, get FCM token and send to JS
                getFcmTokenAndSendToJs()
            }
        }

        webView.webChromeClient = WebChromeClient()

        // Add JS interface
        webView.addJavascriptInterface(WebAppInterface(this), "AndroidBridge")

        // Load your web app
        webView.loadUrl("https://mvksgcwmucbyivjxbueb.supabase.co/storage/v1/object/public/index.html")
    }

    private fun getFcmTokenAndSendToJs() {
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (task.isSuccessful && task.result != null) {
                val token = task.result
                Log.d("FCM_TOKEN", "Token: $token")
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.saveFcmToken) window.saveFcmToken('$token');",
                        null
                    )
                }
            } else {
                Log.e("FCM_TOKEN", "Failed to get token", task.exception)
            }
        }
    }

    // Handle deep links (invite tokens)
    override fun onNewIntent(intent: android.content.Intent?) {
        super.onNewIntent(intent)
        intent?.data?.let { uri ->
            val inviteToken = uri.getQueryParameter("invite")
            if (!inviteToken.isNullOrBlank()) {
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.handleInviteFromNative) window.handleInviteFromNative('$inviteToken');",
                        null
                    )
                }
            }
        }
    }
}

class WebAppInterface(private val context: android.content.Context) {
    @JavascriptInterface
    fun showToast(message: String) {
        android.widget.Toast.makeText(context, message, android.widget.Toast.LENGTH_SHORT).show()
    }
}
