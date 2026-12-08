
package com.kixclicks.app

import android.app.Activity
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.widget.Toast
import java.net.Socket
import java.util.concurrent.Executors

class MainActivity : Activity() {

    private lateinit var webView: WebView
    private val executor = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        setContentView(webView)

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()

        webView.addJavascriptInterface(
            PrinterBridge(),
            "KixPrinter"
        )

        webView.loadUrl(
            "https://kphotob-benhzvql1-kcpb.vercel.app/#"
        )
    }

    inner class PrinterBridge {

        @JavascriptInterface
        fun testConnection() {
            executor.execute {
                try {
                    Socket().use { socket ->
                        socket.connect(
                            java.net.InetSocketAddress(
                                "192.168.0.128", 9100
                            ),
                            3000
                        )
                    }
                    showMessage("RP30 connection successful")
                } catch (e: Exception) {
                    showMessage("Printer connection failed")
                }
            }
        }
    }

    private fun showMessage(message: String) {
        runOnUiThread {
            Toast.makeText(
                this,
                message,
                Toast.LENGTH_LONG
            ).show()
        }
    }

    override fun onDestroy() {
        executor.shutdown()
        webView.destroy()
        super.onDestroy()
    }
}
