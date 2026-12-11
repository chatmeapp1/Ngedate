package expo.modules.tencentbeauty

import android.content.Context
import android.media.Image
import android.util.Log
import com.facebook.react.bridge.ReactContext
import com.tencent.xmagic.XmagicApi
import com.tencent.xmagic.XmagicConstant
import com.tencent.xmagic.bean.TEImageOrientation
import com.tencent.xmagic.telicense.TELicenseCheck
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import io.agora.rtc.ng.react.AgoraRtcNgModule
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Beauty Tencent Effect untuk siaran Agora. Kamera dipegang modul ini (Camera2); tiap frame diubah ke tekstur RGBA tegak,
 * diproses SDK Tencent Effect (XmagicApi.process, di thread GL sendiri), lalu hasilnya didorong ke mesin Agora milik
 * react-native-agora sebagai sumber video eksternal (MediaEngine_pushVideoFrame, format RGBA).
 * JS harus lebih dulu memanggil setExternalVideoSource(true, ...) dan join dengan publishCustomVideoTrack.
 *
 * Kunci lisensi ditulis CI ke aset "tencent_license.json" (dari secret), tidak ada di repo.
 */
class TencentBeautyModule : Module() {
  private val tag = "TencentBeauty"
  private var camera: TencentCamera? = null
  private var gl: TencentGl? = null
  private var api: XmagicApi? = null
  @Volatile private var running = false
  @Volatile private var lastFrameAt = 0L
  @Volatile private var lastMs = 0L
  @Volatile private var pushed = 0L
  @Volatile private var processed = 0L
  @Volatile private var dropped = 0L
  @Volatile private var lastError = ""
  @Volatile private var lastResult = "-"
  @Volatile private var licenseInfo = "-"
  @Volatile private var exitText = ""
  @Volatile private var flipV = false
  @Volatile private var mirror = false
  private val glBusy = AtomicBoolean(false)
  private var lastLog = 0L

  // Buffer kerja (thread kamera -> thread GL; satu frame sekaligus berkat glBusy)
  private var inW = 0
  private var inH = 0
  private var yBuf: ByteBuffer? = null
  private var uBuf: ByteBuffer? = null
  private var vBuf: ByteBuffer? = null
  private var rot = 0
  private var outBytes = ByteArray(0)
  private var row = ByteArray(0)

  // Nilai beauty dari JS, diterapkan di thread GL sebelum frame diproses
  private val lock = Any()
  private val wanted = FloatArray(PARAMS)
  private var applied = FloatArray(PARAMS) { -1f }
  @Volatile private var dirty = true
  @Volatile private var lutPath: String? = null
  @Volatile private var lutDirty = false

  companion object {
    private const val PARAMS = 12
    // indeks: 0 mulus, 1 cerah, 2 merona, 3 lipstik (tidak dipakai), 4 tirus, 5 mata besar, 6 gigi putih, 7 lingkar mata, 8 hidung, 9 dagu, 10 rahang, 11 tajam
    private val EFFECTS = arrayOf(
      XmagicConstant.BeautyConstant.BEAUTY_SMOOTH,
      XmagicConstant.BeautyConstant.BEAUTY_WHITEN,
      XmagicConstant.BeautyConstant.BEAUTY_ROSY,
      null,
      XmagicConstant.BeautyConstant.BEAUTY_FACE_THIN,
      XmagicConstant.BeautyConstant.BEAUTY_ENLARGE_EYE,
      XmagicConstant.BeautyConstant.BEAUTY_TOOTH_WHITEN,
      XmagicConstant.BeautyConstant.BEAUTY_FACE_REMOVE_EYE_BAGS,
      XmagicConstant.BeautyConstant.BEAUTY_NOSE_THIN,
      XmagicConstant.BeautyConstant.BEAUTY_FACE_THIN_CHIN,
      XmagicConstant.BeautyConstant.BEAUTY_FACE_JAW,
      XmagicConstant.BeautyConstant.BEAUTY_SHARPEN,
    )
    // id filter -> berkas LUT (di aset tencent_lut)
    private val FILTERS = listOf(
      Triple("natural", "Natural", "ziran_lf.png"),
      Triple("cerah", "Cerah", "baixi_lf.png"),
      Triple("tokyo", "Tokyo", "dongjing_lf.png"),
      Triple("cinta", "Jatuh Cinta", "xindong_lf.png"),
      Triple("standar", "Standar", "moren_lf.png"),
    )
  }

  private fun iris() = (appContext.reactContext as? ReactContext)?.getNativeModule(AgoraRtcNgModule::class.java)?.irisApiEngine

  // Agora menyalin frame di thread internalnya SETELAH panggilan kembali: frame disalin ke cincin buffer tetap
  // yang baru ditimpa setelah beberapa frame (sama seperti modul Nosmai).
  private val ring = Array(8) { ByteArray(0) }
  private var ringI = 0
  @Volatile private var pausedUntil = 0L

  @Synchronized
  private fun push(data: ByteArray, w: Int, h: Int) {
    if (System.currentTimeMillis() < pausedUntil) return
    val engine = iris() ?: return
    val need = w * h * 4
    if (w <= 0 || h <= 0 || data.size < need) { dropped++; return }
    var slot = ring[ringI]
    if (slot.size != need) { slot = ByteArray(need); ring[ringI] = slot }
    System.arraycopy(data, 0, slot, 0, need)
    ringI = (ringI + 1) % ring.size
    val json = JSONObject()
      .put("frame", JSONObject()
        .put("type", 1) // VideoBufferRawData
        .put("format", 4) // 4 = RGBA
        .put("stride", w)
        .put("height", h)
        .put("cropLeft", 0).put("cropTop", 0).put("cropRight", 0).put("cropBottom", 0)
        .put("rotation", 0)
        .put("timestamp", System.currentTimeMillis()))
      .put("videoTrackId", 0)
    val empty = ByteArray(0)
    val r = engine.callIrisApi("MediaEngine_pushVideoFrame_4e544e2", json.toString(), listOf(slot, empty, empty, empty, empty))
    pushed++
    lastResult = r.toString()
    val now = System.currentTimeMillis()
    if (now - lastLog > 5000) {
      lastLog = now
      Log.i(tag, "frame terkirim=$pushed ${w}x$h hasil=$r")
    }
  }

  private fun readLicense(): Pair<String, String>? {
    val ctx = appContext.reactContext ?: return null
    return try {
      val txt = ctx.assets.open("tencent_license.json").use { String(it.readBytes(), Charsets.UTF_8) }
      val j = JSONObject(txt)
      val u = j.optString("url").trim()
      val k = j.optString("key").trim()
      if (u.isEmpty() || k.isEmpty()) null else Pair(u, k)
    } catch (_: Throwable) { null }
  }

  /** Salin plane YUV_420_888 menjadi tiga buffer I420 rapat */
  private fun toI420(img: Image) {
    val w = img.width
    val h = img.height
    if (w != inW || h != inH || yBuf == null) {
      inW = w; inH = h
      yBuf = ByteBuffer.allocateDirect(w * h)
      uBuf = ByteBuffer.allocateDirect((w / 2) * (h / 2))
      vBuf = ByteBuffer.allocateDirect((w / 2) * (h / 2))
    }
    copyPlane(img.planes[0].buffer, img.planes[0].rowStride, img.planes[0].pixelStride, w, h, yBuf!!)
    copyPlane(img.planes[1].buffer, img.planes[1].rowStride, img.planes[1].pixelStride, w / 2, h / 2, uBuf!!)
    copyPlane(img.planes[2].buffer, img.planes[2].rowStride, img.planes[2].pixelStride, w / 2, h / 2, vBuf!!)
  }

  private fun copyPlane(src: ByteBuffer, rowStride: Int, pixelStride: Int, w: Int, h: Int, dst: ByteBuffer) {
    dst.clear()
    val s = src.duplicate()
    if (row.size < rowStride) row = ByteArray(rowStride)
    for (y in 0 until h) {
      val start = y * rowStride
      if (start >= s.limit()) break
      s.position(start)
      val n = minOf(rowStride, s.limit() - start)
      s.get(row, 0, n)
      if (pixelStride == 1) {
        dst.put(row, 0, minOf(w, n))
      } else {
        var x = 0
        var p = 0
        while (x < w && p < n) {
          dst.put(row[p])
          x++
          p += pixelStride
        }
      }
    }
    dst.rewind()
  }

  /** Dipanggil dari thread kamera */
  private fun onCameraFrame(img: Image, sensor: Int) {
    if (!running) return
    val now = System.currentTimeMillis()
    // Maksimal ~20 fps, dan melambat otomatis bila satu frame lama diproses
    if (now - lastFrameAt < maxOf(50L, lastMs * 3 / 2)) return
    val g = gl ?: return
    if (!glBusy.compareAndSet(false, true)) { dropped++; return }
    lastFrameAt = now
    try {
      toI420(img)
      rot = when (sensor) { 90, 180, 270 -> sensor; else -> 0 }
      val w = inW
      val h = inH
      g.post {
        try {
          processOnGl(g, w, h)
        } catch (e: Throwable) {
          dropped++
          lastError = "frame: ${e.javaClass.simpleName}: ${e.message}"
          Log.e(tag, "frame gagal", e)
        } finally {
          glBusy.set(false)
        }
      }
    } catch (e: Throwable) {
      glBusy.set(false)
      dropped++
      lastError = "salin: ${e.javaClass.simpleName}: ${e.message}"
    }
  }

  /** Dijalankan di thread GL */
  private fun processOnGl(g: TencentGl, w: Int, h: Int) {
    val a = api ?: return
    val t0 = System.nanoTime()
    applyPending(a)
    val inp = g.renderInput(yBuf!!, uBuf!!, vBuf!!, w, h, rot)
    val tex = inp[0]
    val ow = inp[1]
    val oh = inp[2]
    var outTex = a.process(tex, ow, oh)
    if (outTex <= 0) {
      // SDK gagal (mis. lisensi/model belum siap): kirim gambar asli supaya siaran tetap jalan
      lastError = "process=$outTex err=${a.latestProcessError}"
      outTex = tex
    }
    val need = ow * oh * 4
    if (outBytes.size != need) outBytes = ByteArray(need)
    if (!g.readOutput(outTex, ow, oh, flipV, mirror, outBytes)) { dropped++; return }
    lastMs = (System.nanoTime() - t0) / 1_000_000
    processed++
    push(outBytes, ow, oh)
  }

  private fun applyPending(a: XmagicApi) {
    if (lutDirty) {
      lutDirty = false
      try {
        val p = lutPath
        if (p == null) a.setEffect(XmagicConstant.EffectName.EFFECT_LUT, 0, null, null)
        else a.setEffect(XmagicConstant.EffectName.EFFECT_LUT, 80, p, null)
      } catch (e: Throwable) { lastError = "lut: ${e.message}" }
    }
    if (!dirty) return
    val w: FloatArray
    synchronized(lock) { w = wanted.copyOf(); dirty = false }
    try {
      for (i in 0 until PARAMS) {
        val name = EFFECTS[i] ?: continue
        if (w[i] == applied[i]) continue
        a.setEffect(name, Math.round(w[i].coerceIn(0f, 1f) * 100f), null, null)
      }
      applied = w
    } catch (e: Throwable) {
      lastError = "beauty: ${e.javaClass.simpleName}: ${e.message}"
      Log.e(tag, "applyPending gagal", e)
    }
  }

  /** Salin LUT filter dari aset ke folder app (sekali per pemasangan) dan kembalikan foldernya */
  private fun prepareLut(ctx: Context): String {
    val dir = File(ctx.filesDir, "tencent_lut")
    dir.mkdirs()
    for ((_, _, file) in FILTERS) {
      val f = File(dir, file)
      if (f.exists() && f.length() > 0) continue
      ctx.assets.open("tencent_lut/$file").use { i -> f.outputStream().use { o -> i.copyTo(o) } }
    }
    return dir.absolutePath
  }

  /** Salin model AI dari AAR ke folder app (sekali per versi app) */
  private fun prepareModels(ctx: Context, resPath: String): String {
    val prefs = ctx.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)
    val stamp = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime } catch (_: Throwable) { 0L }
    if (prefs.getLong("modelsStamp", -1L) == stamp && File(resPath).exists()) return ""
    File(resPath).mkdirs()
    val r = XmagicApi.addAiModeFilesFromAssets(ctx, resPath)
    if (r != 0) return "salin model gagal (kode $r)"
    prefs.edit().putLong("modelsStamp", stamp).apply()
    return ""
  }

  /** Cek lisensi (butuh internet saat pertama; setelah itu memakai cache SDK). '' = sah. */
  private fun checkLicense(ctx: Context, url: String, key: String): String {
    val latch = CountDownLatch(1)
    var code = -999
    var msg = ""
    TELicenseCheck.getInstance().setTELicense(ctx.applicationContext, url, key) { c, m ->
      code = c
      msg = m ?: ""
      latch.countDown()
    }
    if (!latch.await(15, TimeUnit.SECONDS)) { licenseInfo = "timeout"; return "cek lisensi Tencent terlalu lama (butuh internet)" }
    licenseInfo = "kode=$code $msg"
    return if (code == TELicenseCheck.ERROR_OK) "" else "lisensi Tencent ditolak (kode $code): $msg"
  }

  override fun definition() = ModuleDefinition {
    Name("TencentBeauty")

    /** true bila APK memuat kunci lisensi Tencent Effect (dipasang CI dari secret) */
    Function("isAvailable") { readLicense() != null }

    /** Mulai kamera + beauty dan kirim ke Agora. width/height = batas ukuran tangkapan kamera (landscape). */
    Function("start") { front: Boolean, width: Int, height: Int ->
      val ctx = appContext.reactContext ?: return@Function "reactContext null"
      if (running) return@Function ""
      val lic = readLicense() ?: return@Function "kunci lisensi Tencent tidak ada di APK ini"
      // Pengaman: bila app mati dua kali saat beauty baru dimulai, jangan dicoba lagi 10 menit
      val prefs = ctx.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)
      val stamp = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime } catch (_: Throwable) { 0L }
      val code = lastExitCode()
      exitText = "kode keluar terakhir=$code"
      if (prefs.getLong("crashStamp", -1L) != stamp) {
        prefs.edit().putLong("crashStamp", stamp).putInt("crashes", 0).putBoolean("starting", false).remove("blockedAt").apply()
      }
      if (prefs.getBoolean("starting", false)) {
        val n = prefs.getInt("crashes", 0) + if (code == 4 || code == 5) 1 else 0
        prefs.edit().putBoolean("starting", false).putInt("crashes", n).apply()
        if (n >= 2) prefs.edit().putLong("blockedAt", stamp).putLong("blockedTime", System.currentTimeMillis()).apply()
      }
      val blocked = prefs.getLong("blockedAt", -1L) == stamp && System.currentTimeMillis() - prefs.getLong("blockedTime", 0L) < 10 * 60 * 1000L
      if (blocked) return@Function "Tencent dimatikan sementara: app mati 2x saat memulainya (kode keluar=$code)"
      if (prefs.getLong("blockedAt", -1L) == stamp) prefs.edit().remove("blockedAt").putInt("crashes", 0).apply()
      prefs.edit().putBoolean("starting", true).apply()
      try {
        lastError = ""
        processed = 0; dropped = 0; pushed = 0
        applied = FloatArray(PARAMS) { -1f }; dirty = true
        lutDirty = lutPath != null
        glBusy.set(false)

        val le = checkLicense(ctx, lic.first, lic.second)
        if (le.isNotEmpty()) { prefs.edit().putBoolean("starting", false).apply(); return@Function le }
        val resPath = File(ctx.filesDir, "xmagic_res").absolutePath
        val me = prepareModels(ctx, resPath)
        if (me.isNotEmpty()) { prefs.edit().putBoolean("starting", false).apply(); return@Function me }
        val lutDir = prepareLut(ctx)
        lutBase = lutDir

        val g = TencentGl()
        val ge = g.start()
        if (ge.isNotEmpty()) { g.release(); prefs.edit().putBoolean("starting", false).apply(); return@Function "GL: $ge" }
        // XmagicApi harus dibuat di thread GL
        var initErr = ""
        val created = g.call(10000) {
          try {
            val x = XmagicApi(ctx.applicationContext, XmagicConstant.EffectMode.PRO, resPath) { s, i -> lastError = "xmagic $i: $s" }
            x.setXmagicLogLevel(Log.ERROR)
            x.setImageOrientation(TEImageOrientation.ROTATION_0)
            x.onResume()
            api = x
            true
          } catch (e: Throwable) {
            initErr = "${e.javaClass.simpleName}: ${e.message}"
            false
          }
        }
        if (created != true) {
          g.release()
          prefs.edit().putBoolean("starting", false).apply()
          return@Function "init Tencent gagal: " + initErr.ifEmpty { "timeout" }
        }
        gl = g
        running = true
        val cam = TencentCamera(ctx) { img, sensor, _ ->
          onCameraFrame(img, sensor)
          if (processed == 8L) prefs.edit().putBoolean("starting", false).putInt("crashes", 0).apply()
        }
        camera = cam
        cam.start(front, width, height)
        ""
      } catch (e: Throwable) {
        running = false
        Log.e(tag, "start gagal", e)
        prefs.edit().putBoolean("starting", false).apply()
        "${e.javaClass.simpleName}: ${e.message}"
      }
    }

    /** Hapus blokir/hitungan crash */
    Function("resetGuard") {
      appContext.reactContext?.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)?.edit()
        ?.putBoolean("starting", false)?.putInt("crashes", 0)?.remove("blockedAt")?.apply()
    }

    Function("status") {
      "mesin=tencent kamera=${camera?.running == true} diproses=$processed gagal=$dropped terkirim=$pushed ms=$lastMs hasil=$lastResult lisensi=$licenseInfo $exitText" +
        (if (lastError.isNotEmpty()) "\nkesalahan: $lastError" else "")
    }

    Function("stop") {
      running = false
      appContext.reactContext?.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)?.edit()?.putBoolean("starting", false)?.apply()
      camera?.stop()
      camera = null
      val g = gl
      val a = api
      gl = null
      api = null
      if (g != null) {
        // XmagicApi harus dibebaskan di thread GL, lalu thread GL dihentikan
        g.call(5000) {
          try { a?.onPause() } catch (_: Throwable) {}
          try { a?.onDestroy() } catch (_: Throwable) {}
        }
        g.release()
      }
      glBusy.set(false)
      applied = FloatArray(PARAMS) { -1f }
      dirty = true
      lutDirty = lutPath != null
    }

    /** Daftar filter (LUT bawaan, tanpa internet). Tiap item: id, name, thumb, downloaded. */
    AsyncFunction("filters") {
      FILTERS.map { (id, name, _) -> mapOf("id" to id, "name" to name, "thumb" to "", "downloaded" to true) }
    }

    /** Pasang filter. Hasil '' = berhasil, selain itu pesan kesalahan. */
    AsyncFunction("applyFilter") { id: String ->
      val f = FILTERS.firstOrNull { it.first == id } ?: return@AsyncFunction "filter tidak ditemukan"
      val base = lutBase ?: return@AsyncFunction "Beauty belum aktif"
      lutPath = File(base, f.third).absolutePath
      lutDirty = true
      ""
    }

    Function("clearFilter") {
      lutPath = null
      lutDirty = true
    }

    /** Hentikan pengiriman frame ke Agora selama ms milidetik (transisi Agora) */
    Function("pause") { ms: Int -> pausedUntil = System.currentTimeMillis() + ms.coerceIn(0, 5000) }

    Function("switchCamera") { camera?.switchCamera() }

    Function("toggleTorch") { camera?.toggleTorch() ?: false }

    /** Semua 0..1: smooth (mulus), white (cerah), blush (merona), lip (tidak dipakai), thin (wajah tirus), bigEye (mata besar) */
    Function("setBeauty") { smooth: Double, white: Double, blush: Double, lip: Double, thin: Double, bigEye: Double ->
      synchronized(lock) {
        wanted[0] = smooth.toFloat(); wanted[1] = white.toFloat(); wanted[2] = blush.toFloat()
        wanted[3] = lip.toFloat(); wanted[4] = thin.toFloat(); wanted[5] = bigEye.toFloat()
        dirty = true
      }
    }

    /** Tambahan, semua 0..1: teeth (gigi putih), circle (kantung mata), nose (hidung kecil), chin (dagu), jaw (rahang), sharp (tajam) */
    Function("setExtra") { teeth: Double, circle: Double, nose: Double, chin: Double, jaw: Double, sharp: Double ->
      synchronized(lock) {
        wanted[6] = teeth.toFloat(); wanted[7] = circle.toFloat(); wanted[8] = nose.toFloat()
        wanted[9] = chin.toFloat(); wanted[10] = jaw.toFloat(); wanted[11] = sharp.toFloat()
        dirty = true
      }
    }

    /** Penyesuaian arah gambar bila terbalik di HP tertentu (bisa diubah lewat OTA tanpa APK baru) */
    Function("setTuning") { flip: Boolean, mir: Boolean -> flipV = flip; mirror = mir }

    OnDestroy {
      running = false
      camera?.stop()
    }
  }

  @Volatile private var lutBase: String? = null

  /** Kode alasan mati proses terakhir (-1 bila tidak diketahui, mis. Android < 11) */
  private fun lastExitCode(): Int {
    return try {
      if (android.os.Build.VERSION.SDK_INT < 30) return -1
      val ctx = appContext.reactContext ?: return -1
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      am.getHistoricalProcessExitReasons(ctx.packageName, 0, 1).firstOrNull()?.reason ?: -1
    } catch (_: Throwable) { -1 }
  }
}
