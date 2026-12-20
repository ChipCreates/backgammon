package com.deepforge.tabula

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // The app is always dark, so keep light system-bar icons even when the
    // device is in light mode.
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)
    // The area behind the system bars is outside the WebView once insets are
    // applied below; keep it the app's base colour instead of the theme surface.
    window.setBackgroundDrawable(ColorDrawable(Color.parseColor("#0b0f0c")))
  }

  // Android 15+ draws the WebView edge-to-edge. Inset the WebView itself with
  // layout margins for the system bars and display cutout; WebView ignores
  // View padding for its rendered content.
  override fun onWebViewCreate(webView: WebView) {
    webView.setBackgroundColor(Color.parseColor("#0b0f0c"))
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val params = view.layoutParams
      if (params is ViewGroup.MarginLayoutParams) {
        params.setMargins(bars.left, bars.top, bars.right, bars.bottom)
        view.layoutParams = params
      }
      insets
    }
    ViewCompat.requestApplyInsets(webView)
  }
}
