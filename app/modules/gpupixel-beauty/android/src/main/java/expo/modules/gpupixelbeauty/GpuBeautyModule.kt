package expo.modules.gpupixelbeauty

import android.util.Log
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import io.agora.rtc.ng.react.AgoraRtcNgModule
import org.json.JSONObject

/**
 * Beauty GPUPixel untuk siaran Agora. Kamera dipegang modul ini (Camera2); frame hasil beauty didorong ke
 * mesin Agora milik react-native-agora sebagai sumber video eksternal (MediaEngine_pushVideoFrame).
 * JS harus lebih dulu memanggil setExternalVideoSource(true, ...) dan join dengan publishCustomVideoTrack.
 */
class GpuBeautyModule : Module() {
  private val tag = "GpuBeauty"
  private var camera: BeautyCamera? = null
  private var pipeline: BeautyPipeline? = null
  @Volatile private var pushing = false
  @Volatile private var lastFrameAt = 0L
  private var pushed = 0L
  @Volatile private var lastResult = "-"
  private val exitInfo: String by lazy { lastExitInfo() }

  /** Kode alasan mati proses terakhir (-1 bila tidak diketahui, mis. Android < 11) */
  private fun lastExitCode(): Int {
    return try {
      if (android.os.Build.VERSION.SDK_INT < 30) return -1
      val ctx = appContext.reactContext ?: return -1
      val am = ctx.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      am.getHistoricalProcessExitReasons(ctx.packageName, 0, 1).firstOrNull()?.reason ?: -1
    } catch (_: Throwable) { -1 }
  }

  /** Penyebab matinya proses app sebelumnya (Android 11+), termasuk nama pustaka native pada tombstone bila crash native */
  private fun lastExitInfo(): String {
    return try {
      if (android.os.Build.VERSION.SDK_INT < 30) return ""
      val ctx = appContext.reactContext ?: return ""
      val am = ctx.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      val e = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 1).firstOrNull() ?: return ""
      var s = "reason=${e.reason} ${e.description ?: ""}"
      if (e.reason == android.app.ApplicationExitInfo.REASON_CRASH_NATIVE) {
        val bytes = e.traceInputStream?.use { it.readBytes() } ?: ByteArray(0)
        val txt = String(bytes, Charsets.ISO_8859_1)
        val found = Regex("[A-Za-z0-9_./:+<>~ -]{6,}").findAll(txt).map { it.value.trim() }
          .filter { (it.contains(".so") || it.contains("::") || it.contains("gpupixel", true)) &&
            !it.contains("/apex/") && !it.contains("art::") && !it.contains("libc.so") && !it.contains("libart") &&
            !it.contains("libdl") && !it.contains("libbinder") && !it.contains("libandroid_runtime") }
          .distinct().take(14).toList()
        s += " " + found.joinToString(" | ")
      }
      s.take(600)
    } catch (_: Throwable) { "" }
  }
  @Volatile private var lowRes = false
  @Volatile private var processed = 0L
  @Volatile private var dropped = 0L
  private var lastLog = 0L
  private var params = floatArrayOf(0f, 0f, 0f, 0f, 0f, 0f)

  private fun iris() = (appContext.reactContext as? ReactContext)?.getNativeModule(AgoraRtcNgModule::class.java)?.irisApiEngine

  private fun push(i420: ByteArray, w: Int, h: Int) {
    val engine = iris() ?: return
    val json = JSONObject()
      .put("frame", JSONObject()
        .put("type", 1) // VideoBufferRawData
        .put("format", 1) // I420
        .put("stride", w)
        .put("height", h)
        .put("cropLeft", 0).put("cropTop", 0).put("cropRight", 0).put("cropBottom", 0)
        .put("rotation", 0)
        .put("timestamp", System.currentTimeMillis()))
      .put("videoTrackId", 0)
    val empty = ByteArray(0)
    val r = engine.callIrisApi("MediaEngine_pushVideoFrame_4e544e2", json.toString(), listOf(i420, empty, empty, empty, empty))
    pushed++
    lastResult = r.toString()
    val now = System.currentTimeMillis()
    if (now - lastLog > 5000) {
      lastLog = now
      Log.i(tag, "frame terkirim=$pushed ${w}x$h hasil=$r")
    }
  }

  override fun definition() = ModuleDefinition {
    Name("GpuBeauty")

    Function("isAvailable") { true }

    /** Mulai kamera + beauty dan kirim ke Agora. width/height = batas ukuran tangkapan kamera (landscape). */
    Function("start") { front: Boolean, width: Int, height: Int ->
      val ctx = appContext.reactContext ?: return@Function "reactContext null"
      if (camera?.running == true) return@Function ""
      // Pengaman: bila app mati saat GPUPixel baru dimulai (HP yang GPU-nya tidak cocok), jangan dicoba lagi
      // sampai app diperbarui; siaran memakai beauty Agora.
      val prefs = ctx.getSharedPreferences("gpubeauty", android.content.Context.MODE_PRIVATE)
      val stamp = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime } catch (_: Throwable) { 0L }
      // Hanya crash sungguhan yang dihitung: 2=sinyal, 3=memori habis, 4=crash Java, 5=crash native, 6=ANR.
      // Digeser dari daftar aplikasi (10), ditutup pengguna, atau pembaruan app tidak dihitung.
      val code = lastExitCode()
      val realCrash = code == -1 || code in 2..6
      if (prefs.getBoolean("starting", false) && !realCrash) {
        prefs.edit().putBoolean("starting", false).apply()
      }
      if (prefs.getBoolean("starting", false)) {
        // Mati saat memulai: percobaan pertama ulangi dengan resolusi kecil (hemat memori); bila mati lagi, matikan GPUPixel
        if (prefs.getLong("lowresAt", -1L) == stamp) prefs.edit().putLong("blockedAt", stamp).apply()
        else prefs.edit().putLong("lowresAt", stamp).apply()
        prefs.edit().putBoolean("starting", false).apply()
      }
      if (prefs.getLong("blockedAt", -1L) == stamp) {
        return@Function "GPUPixel dimatikan otomatis: app sempat mati saat memulainya di HP ini. " + exitInfo.take(300)
      }
      lowRes = prefs.getLong("lowresAt", -1L) == stamp
      prefs.edit().putBoolean("starting", true).apply()
      try {
        val p = pipeline ?: BeautyPipeline(ctx).also { pipeline = it }
        p.setParams(params[0], params[1], params[2], params[3], params[4], params[5])
        val cam = BeautyCamera(ctx) { rgba, w, h, sensor, _ ->
          if (pushing) return@BeautyCamera // jangan menumpuk frame bila pemrosesan belum selesai
          val now = System.currentTimeMillis()
          if (now - lastFrameAt < 45) return@BeautyCamera // maksimal ~22 fps: hemat CPU, panas, dan memori
          lastFrameAt = now
          pushing = true
          try {
            // Aplikasi dikunci portrait: putaran = orientasi sensor (depan maupun belakang)
            val out = p.process(rgba, w, h, sensor)
            if (out != null) { processed++; push(out.i420, out.w, out.h) } else dropped++
            if (processed == 8L) prefs.edit().putBoolean("starting", false).apply()
          } finally {
            pushing = false
          }
        }
        camera = cam
        if (lowRes) cam.start(front, 640, 360) else cam.start(front, width, height)
        ""
      } catch (e: Throwable) {
        Log.e(tag, "start gagal", e)
        prefs.edit().putBoolean("starting", false).apply()
        "${e.javaClass.simpleName}: ${e.message}"
      }
    }

    /** Ringkasan kondisi untuk ditampilkan di menu Kecantikan (diagnosa) */
    Function("status") {
      "${if (lowRes) "mode-hemat(640x360) " else ""}kamera=${camera?.running == true} diproses=$processed gagal=$dropped terkirim=$pushed hasil=$lastResult titikwajah=${pipeline?.lastLandmarks ?: -1}" + (if (exitInfo.isNotEmpty()) "\nproses-sebelumnya: $exitInfo" else "")
    }

    Function("stop") {
      camera?.stop()
      camera = null
      pipeline?.release()
      pipeline = null
    }

    Function("switchCamera") { camera?.switchCamera() }

    Function("toggleTorch") { camera?.toggleTorch() ?: false }

    /** Semua 0..1: smooth (mulus), white (cerah), blush (merona), lip (lipstik), thin (wajah tirus), bigEye (mata besar) */
    Function("setBeauty") { smooth: Double, white: Double, blush: Double, lip: Double, thin: Double, bigEye: Double ->
      params = floatArrayOf(smooth.toFloat(), white.toFloat(), blush.toFloat(), lip.toFloat(), thin.toFloat(), bigEye.toFloat())
      pipeline?.setParams(params[0], params[1], params[2], params[3], params[4], params[5])
    }

    OnDestroy {
      camera?.stop()
      pipeline?.release()
    }
  }

}
