package expo.modules.nosmaibeauty

import android.media.Image
import android.util.Log
import com.facebook.react.bridge.ReactContext
import com.nosmai.effect.api.NosmaiBeauty
import com.nosmai.effect.api.NosmaiCloud
import com.nosmai.effect.api.NosmaiPreviewView
import com.nosmai.effect.api.NosmaiSDK
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import io.agora.rtc.ng.react.AgoraRtcNgModule
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Beauty Nosmai Effects untuk siaran Agora. Kamera dipegang modul ini (Camera2); tiap frame diubah ke I420,
 * diproses SDK Nosmai (jalur "external I420"), lalu hasilnya didorong ke mesin Agora milik react-native-agora
 * sebagai sumber video eksternal (MediaEngine_pushVideoFrame).
 * JS harus lebih dulu memanggil setExternalVideoSource(true, ...) dan join dengan publishCustomVideoTrack.
 *
 * Kunci lisensi ditulis CI ke aset "nosmai_license.txt" (dari secret NOSMAI_LICENSE_KEY), tidak ada di repo.
 */
class NosmaiBeautyModule : Module() {
  private val tag = "NosmaiBeauty"
  private var camera: NosmaiCamera? = null
  @Volatile private var running = false
  @Volatile private var lastFrameAt = 0L
  @Volatile private var lastResult = "-"
  @Volatile private var pushed = 0L
  @Volatile private var processed = 0L
  @Volatile private var dropped = 0L
  @Volatile private var licenseInfo = "-"
  @Volatile private var lastError = ""
  @Volatile private var readyInfo = "-"
  @Volatile private var lastMs = 0L
  private var lastLog = 0L
  private var licenseListener: NosmaiSDK.LicenseStatusListener? = null

  // Mode "preview" = jalur resmi Nosmai (NosmaiPreviewView + processYuvFrame) yang mendukung beauty penuh.
  // Mode "i420" = jalur lama (hanya filter); dipakai sebagai cadangan bila jalur preview tidak menghasilkan frame.
  @Volatile private var mode = "preview"
  private var previewView: NosmaiPreviewView? = null
  @Volatile private var previewReady = false
  @Volatile private var modelsPrepared = false
  @Volatile private var fdCount = 0L
  @Volatile private var fdInfo = "-"
  @Volatile private var submitted = 0L
  @Volatile private var firstSubmitAt = 0L
  @Volatile private var swapRb = false
  @Volatile private var exitText = ""

  // Buffer kerja (dipakai hanya dari thread kamera)
  private var inW = 0
  private var inH = 0
  private var yBuf: ByteBuffer? = null
  private var uBuf: ByteBuffer? = null
  private var vBuf: ByteBuffer? = null
  private var outBytes = ByteArray(0)
  private var pipelineW = 0
  private var pipelineH = 0

  // Nilai beauty dari JS, diterapkan di thread kamera (sebelum frame diproses)
  private val lock = Any()
  private var wanted = FloatArray(PARAMS)
  private var applied = FloatArray(PARAMS) { -1f }
  @Volatile private var dirty = true

  companion object {
    private const val PARAMS = 12
    // indeks: 0 mulus, 1 cerah, 2 merona, 3 lipstik, 4 tirus, 5 mata besar, 6 gigi putih, 7 lingkar mata, 8 hidung, 9 dagu, 10 rahang, 11 tajam
    private const val LIP_SIZE = 0
    private const val FACE_SLIM = 1
    private const val EYE_SIZE = 2
    private const val NOSE_SIZE = 3
    private const val CHIN = 4
    private const val JAW = 7
  }

  private fun iris() = (appContext.reactContext as? ReactContext)?.getNativeModule(AgoraRtcNgModule::class.java)?.irisApiEngine

  // Agora menyalin frame di thread internalnya (aosl_main) SETELAH panggilan kembali. Bila array yang kita kirim sudah
  // dibuang/dipakai ulang, thread itu membaca memori yang sudah hilang (SIGSEGV di memcpy). Maka frame disalin ke
  // cincin buffer tetap yang tetap hidup dan baru ditimpa setelah beberapa frame.
  private val ring = Array(8) { ByteArray(0) }
  private var ringI = 0

  // Jeda kirim saat Agora sedang transisi (join, ganti opsi publish, kualitas jaringan berubah)
  @Volatile private var pausedUntil = 0L

  @Synchronized
  private fun push(data: ByteArray, w: Int, h: Int, fmt: Int = 1) {
    if (System.currentTimeMillis() < pausedUntil) return
    val engine = iris() ?: return
    val need = if (fmt == 1) w * h * 3 / 2 else w * h * 4
    if (w <= 0 || h <= 0 || data.size < need) { dropped++; return } // jangan sampai Agora membaca melewati ujung buffer
    var slot = ring[ringI]
    if (slot.size != need) { slot = ByteArray(need); ring[ringI] = slot }
    System.arraycopy(data, 0, slot, 0, need)
    ringI = (ringI + 1) % ring.size
    val i420 = slot
    val json = JSONObject()
      .put("frame", JSONObject()
        .put("type", 1) // VideoBufferRawData
        .put("format", fmt) // 1 = I420, 2 = BGRA, 4 = RGBA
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

  /** Salin plane YUV_420_888 menjadi tiga buffer I420 rapat (pixel stride 1) */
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

  private var row = ByteArray(0)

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

  private fun applyPending() {
    if (!dirty) return
    val w: FloatArray
    synchronized(lock) { w = wanted.copyOf(); dirty = false }
    fun changed(i: Int) = w[i] != applied[i]
    try {
      if (changed(0)) NosmaiBeauty.applySkinSmoothing(w[0])
      if (changed(1)) NosmaiBeauty.applySkinWhitening(w[1])
      if (changed(6)) NosmaiBeauty.applyTeethWhitening(w[6])
      if (changed(7)) NosmaiBeauty.applyDarkCircleCorrector(w[7])
      if (changed(11)) NosmaiBeauty.applySharpen(w[11])
      if (changed(4)) NosmaiBeauty.setReshape(FACE_SLIM, w[4])
      if (changed(5)) NosmaiBeauty.setReshape(EYE_SIZE, w[5])
      if (changed(8)) NosmaiBeauty.setReshape(NOSE_SIZE, -w[8])
      if (changed(9)) NosmaiBeauty.setReshape(CHIN, w[9])
      if (changed(10)) NosmaiBeauty.setReshape(JAW, w[10])
      if (changed(2)) {
        if (w[2] > 0f) {
          NosmaiBeauty.applyBlusherStyle(NosmaiBeauty.BLUSHER_NATURAL, 0.95f, 0.50f, 0.55f)
          NosmaiBeauty.setMakeupIntensity(NosmaiBeauty.MAKEUP_BLUSHER, w[2])
        } else NosmaiBeauty.removeMakeup(NosmaiBeauty.MAKEUP_BLUSHER)
      }
      if (changed(3)) {
        if (w[3] > 0f) {
          NosmaiBeauty.applyLipstickStyle(NosmaiBeauty.LIPSTICK_NATURAL, 0.85f, 0.20f, 0.35f)
          NosmaiBeauty.setMakeupIntensity(NosmaiBeauty.MAKEUP_LIPSTICK, w[3])
        } else NosmaiBeauty.removeMakeup(NosmaiBeauty.MAKEUP_LIPSTICK)
      }
      applied = w
    } catch (e: Throwable) {
      lastError = "beauty: ${e.javaClass.simpleName}: ${e.message}"
      Log.e(tag, "applyPending gagal", e)
    }
  }

  private val procLock = Any()

  private fun cleanSdkState(ctx: android.content.Context) {
    try {
      val dirs = listOfNotNull(ctx.getExternalFilesDir(null), ctx.filesDir, ctx.cacheDir, ctx.codeCacheDir)
      var n = 0
      for (d in dirs) {
        d.listFiles()?.filter { it.name.startsWith("nosmai", ignoreCase = true) }?.forEach {
          if (it.deleteRecursively()) n++
        }
      }
      readyInfo = "bersih=$n"
    } catch (e: Throwable) {
      Log.w(tag, "cleanSdkState gagal", e)
    }
  }

  private fun onCameraFrame(img: Image, sensor: Int, front: Boolean) {
    synchronized(procLock) { processFrame(img, sensor) }
  }

  private fun processFrame(img: Image, sensor: Int) {
    if (!running) return
    val now = System.currentTimeMillis()
    // Maksimal ~20 fps, dan melambat otomatis bila pemrosesan satu frame lama (hemat CPU, panas, dan memori)
    if (now - lastFrameAt < maxOf(66L, lastMs * 3 / 2)) return
    lastFrameAt = now
    try {
      toI420(img)
      val w = img.width
      val h = img.height
      if (mode == "preview") {
        val pv = previewView
        if (pv == null || !previewReady || !pv.isPipelineReady() || !NosmaiSDK.isLicenseValid()) {
          dropped++
          return
        }
        if (!modelsPrepared) {
          modelsPrepared = true
          val ok = try { NosmaiBeauty.prepareBeautyModels() } catch (e: Throwable) { false }
          // Urutan: model siap dulu, baru beauty ditampilkan, lalu semua nilai dikirim ulang sekali
          try { NosmaiBeauty.setBeautyVisible(true) } catch (_: Throwable) {}
          readyInfo = "preview siap model=$ok"
          dirty = true
          applied = FloatArray(PARAMS) { -1f }
        }
        applyPending()
        if (firstSubmitAt == 0L) firstSubmitAt = now
        // Jalur preview tidak menghasilkan frame sama sekali: pakai jalur lama (hanya filter) agar siaran tetap jalan
        if (fdCount == 0L && now - firstSubmitAt > 5000) {
          mode = "i420"
          lastError = "jalur preview tanpa frame hasil (diajukan=$submitted), beralih ke I420"
          return
        }
        if (processed % 30L == 0L) featInfo()
        val rot = when (sensor) { 90 -> 2; 270 -> 1; 180 -> 8; else -> 0 }
        val t0 = System.nanoTime()
        pv.processYuvFrame(yBuf, uBuf, vBuf, w, h, w, w / 2, w / 2, 1, 1, rot)
        lastMs = (System.nanoTime() - t0) / 1_000_000
        submitted++
        processed++
        return
      }
      if (pipelineW != w || pipelineH != h) {
        if (!NosmaiSDK.initializeExternalFramePipeline(w, h)) {
          lastError = "initializeExternalFramePipeline gagal (${w}x$h)"
          dropped++
          return
        }
        NosmaiSDK.setExternalFrameMode(true)
        NosmaiSDK.setExternalFrameThreadMode(NosmaiSDK.ThreadMode.GL_THREAD)
        markReady()
        pipelineW = w; pipelineH = h
        dirty = true
        applied = FloatArray(PARAMS) { -1f }
      }
      applyPending()
      if (processed % 30L == 0L) featInfo()
      val t0 = System.nanoTime()
      // Aplikasi dikunci portrait: putaran = orientasi sensor (depan maupun belakang). Tanpa mirror.
      val out = NosmaiSDK.processExternalI420Sync(yBuf, uBuf, vBuf, w, h, w, w / 2, w / 2, sensor, false)
      lastMs = (System.nanoTime() - t0) / 1_000_000
      if (out == null || out.yBuffer == null || out.uBuffer == null || out.vBuffer == null || out.width <= 0 || out.height <= 0) {
        dropped++
        return
      }
      val ow = out.width
      val oh = out.height
      val ySize = ow * oh
      val cSize = (ow / 2) * (oh / 2)
      val total = ySize + 2 * cSize
      if (outBytes.size != total) outBytes = ByteArray(total)
      out.yBuffer.duplicate().also { it.rewind() }.get(outBytes, 0, ySize)
      out.uBuffer.duplicate().also { it.rewind() }.get(outBytes, ySize, cSize)
      out.vBuffer.duplicate().also { it.rewind() }.get(outBytes, ySize + cSize, cSize)
      processed++
      // Bila keluaran SDK masih landscape (tidak diputar), putar sendiri searah jarum jam sebesar orientasi sensor
      if (ow > oh && (sensor == 90 || sensor == 270)) {
        val rot = rotateI420(outBytes, ow, oh, sensor)
        push(rot, oh, ow)
      } else {
        push(outBytes, ow, oh)
      }
    } catch (e: Throwable) {
      dropped++
      lastError = "frame: ${e.javaClass.simpleName}: ${e.message}"
      Log.e(tag, "frame gagal", e)
    }
  }

  /** Siapkan NosmaiPreviewView tersembunyi (jalur preview resmi). Dijalankan di thread utama; menunggu sampai 3 detik. */
  private fun setupPreview(): String {
    val act = appContext.currentActivity ?: return "activity tidak ada"
    var err = ""
    val latch = CountDownLatch(1)
    act.runOnUiThread {
      try {
        var pv = previewView
        if (pv == null) {
          pv = NosmaiPreviewView(act)
          pv.enableOesInput(false) // frame diumpan sebagai YUV, bukan tekstur kamera OES
          val root = act.findViewById<android.view.ViewGroup>(android.R.id.content)
          pv.alpha = 0f
          root.addView(pv, android.widget.FrameLayout.LayoutParams(8, 8))
          previewView = pv
        }
        previewReady = pv.isPipelineReady()
        NosmaiSDK.setRenderMode(NosmaiSDK.RenderMode.DUAL_OUTPUT)
        NosmaiSDK.setFrameCallback { fd -> onProcessedFrame(fd) }
        NosmaiSDK.startProcessing(pv)
        pv.addOnPipelineReady { previewReady = true }
      } catch (e: Throwable) {
        err = "preview: ${e.javaClass.simpleName}: ${e.message}"
      } finally {
        latch.countDown()
      }
    }
    if (!latch.await(3, TimeUnit.SECONDS)) return "preview: timeout thread utama"
    return err
  }

  /** Frame hasil pemrosesan (RGBA/BGRA atau I420) dari SDK, didorong ke Agora */
  private fun onProcessedFrame(fd: NosmaiSDK.FrameData) {
    if (!running || mode != "preview") return
    val b = fd.pixelBuffer ?: return
    val w = fd.width
    val h = fd.height
    if (w <= 0 || h <= 0) return
    fdCount++
    fdInfo = "fd=${w}x$h fmt=${fd.format} len=${b.size}"
    try {
      when {
        b.size >= w * h * 4 -> {
          // Urutan kanal tidak didokumentasikan: kulit selalu lebih merah dari biru, jadi deteksi dari bagian tengah gambar
          var dr = 0L
          var n = 0
          val y0 = h / 3
          val y1 = h * 2 / 3
          var y = y0
          while (y < y1) {
            var x = w / 3
            while (x < w * 2 / 3) {
              val o = (y * w + x) * 4
              dr += (b[o].toInt() and 0xff) - (b[o + 2].toInt() and 0xff)
              n++
              x += 7
            }
            y += 7
          }
          if (n > 0) {
            val avg = dr / n
            if (avg > 6) swapRb = false else if (avg < -6) swapRb = true
          }
          push(b, w, h, if (swapRb) 2 else 4)
        }
        b.size >= w * h * 3 / 2 -> push(b, w, h, 1)
        else -> dropped++
      }
    } catch (e: Throwable) {
      dropped++
      lastError = "fd: ${e.javaClass.simpleName}: ${e.message}"
    }
  }

  /**
   * Jalur frame eksternal tidak punya layar pratinjau, jadi SDK tidak pernah menandai pipeline "siap" dan semua
   * perintah beauty (NosmaiBeauty.*) menunggu selamanya di antrean. Kita tandai siap sendiri lalu kosongkan antrean.
   */
  private fun markReady() {
    try {
      if (!NosmaiSDK.isPipelineReadyFlag()) {
        val f = NosmaiSDK::class.java.getDeclaredField("sPipelineReady")
        f.isAccessible = true
        f.setBoolean(null, true)
      }
      NosmaiSDK.notifyPipelineReady()
      // Dokumentasi resmi: siapkan model beauty setelah pipeline siap (di luar thread utama)
      val prepared = try { NosmaiBeauty.prepareBeautyModels() } catch (e: Throwable) { false }
      // Padanan setBeautyVisible di dokumentasi RN: pastikan beauty bawaan tidak tersembunyi
      try { NosmaiBeauty.setBeautyVisible(true) } catch (_: Throwable) {}
      readyInfo = "siap=${NosmaiSDK.isPipelineReadyFlag()} model=$prepared"
      featInfo()
    } catch (e: Throwable) {
      readyInfo = "siap gagal: ${e.javaClass.simpleName}: ${e.message}"
      lastError = readyInfo
    }
  }

  /** Diagnosis: apakah lisensi mengizinkan beauty, dan apakah SDK mencatat filter beauty aktif */
  private fun featInfo() {
    try {
      val c = Class.forName("com.nosmai.effect.internal.Nosmai")
      val on = try { c.getMethod("isBeautyEnabled").invoke(null) } catch (_: Throwable) { null }
      val act = try {
        val f = c.getDeclaredField("sHasActiveBeautyFilters")
        f.isAccessible = true
        f.getBoolean(null)
      } catch (_: Throwable) { null }
      val vis = try { NosmaiBeauty.isBeautyVisible() } catch (_: Throwable) { null }
      featText = "fitur_beauty=$on aktif_beauty=$act tampil=$vis"
    } catch (e: Throwable) {
      featText = "fitur? ${e.javaClass.simpleName}"
    }
  }
  @Volatile private var featText = "-"

  private var rotBuf = ByteArray(0)

  /** Putar I420 (w x h) searah jarum jam 90 atau 270 derajat; hasil berukuran h x w */
  private fun rotateI420(src: ByteArray, w: Int, h: Int, deg: Int): ByteArray {
    if (rotBuf.size != src.size) rotBuf = ByteArray(src.size)
    val dst = rotBuf
    fun plane(so: Int, pw: Int, ph: Int, d0: Int) {
      // tujuan berukuran ph x pw (lebar = ph)
      for (y in 0 until ph) {
        val row = so + y * pw
        for (x in 0 until pw) {
          val v = src[row + x]
          if (deg == 90) dst[d0 + x * ph + (ph - 1 - y)] = v
          else dst[d0 + (pw - 1 - x) * ph + y] = v
        }
      }
    }
    val ys = w * h
    val cs = (w / 2) * (h / 2)
    plane(0, w, h, 0)
    plane(ys, w / 2, h / 2, ys)
    plane(ys + cs, w / 2, h / 2, ys + cs)
    return dst
  }

  private fun readLicense(): String? {
    val ctx = appContext.reactContext ?: return null
    return try {
      ctx.assets.open("nosmai_license.txt").use { String(it.readBytes(), Charsets.UTF_8).trim() }.ifEmpty { null }
    } catch (_: Throwable) { null }
  }

  override fun definition() = ModuleDefinition {
    Name("NosmaiBeauty")

    /** true bila APK memuat kunci lisensi Nosmai (dipasang CI dari secret) */
    Function("isAvailable") { readLicense() != null }

    /** Mulai kamera + beauty dan kirim ke Agora. width/height = batas ukuran tangkapan kamera (landscape). */
    Function("start") { front: Boolean, width: Int, height: Int ->
      val ctx = appContext.reactContext ?: return@Function "reactContext null"
      if (running) return@Function ""
      val key = readLicense() ?: return@Function "kunci lisensi Nosmai tidak ada di APK ini"
      // Pengaman: bila app mati saat Nosmai baru dimulai (HP yang tidak cocok), jangan dicoba lagi sampai app diperbarui
      val prefs = ctx.getSharedPreferences("nosmaibeauty", android.content.Context.MODE_PRIVATE)
      val stamp = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime } catch (_: Throwable) { 0L }
      val code = lastExitCode()
      exitText = exitHistory()
      // APK diperbarui: hitungan crash dan blokir lama tidak berlaku lagi
      if (prefs.getLong("crashStamp", -1L) != stamp) {
        prefs.edit().putLong("crashStamp", stamp).putInt("crashes", 0).putBoolean("starting", false).remove("blockedAt").remove("crashInfo").apply()
      }
      // Hanya CRASH (4) dan CRASH_NATIVE (5) yang dihitung. Ditutup paksa/di-swipe (SIGNALED, USER_REQUESTED) bukan kerusakan Nosmai.
      if (prefs.getBoolean("starting", false)) {
        val n = prefs.getInt("crashes", 0) + if (code == 4 || code == 5) 1 else 0
        prefs.edit().putBoolean("starting", false).putInt("crashes", n).apply()
        if (code == 4 || code == 5) {
          val d = crashDetail()
          if (d.isNotEmpty()) prefs.edit().putString("crashInfo", d).apply()
        }
        if (n >= 2) prefs.edit().putLong("blockedAt", stamp).putLong("blockedTime", System.currentTimeMillis()).apply()
      }
      // Blokir hanya 10 menit supaya HP bisa mencoba lagi tanpa pasang ulang
      val blocked = prefs.getLong("blockedAt", -1L) == stamp && System.currentTimeMillis() - prefs.getLong("blockedTime", 0L) < 10 * 60 * 1000L
      if (blocked) {
        return@Function "Nosmai dimatikan sementara: app mati 2x saat memulainya (kode keluar=$code)\n" + (prefs.getString("crashInfo", "") ?: "")
      }
      if (prefs.getLong("blockedAt", -1L) == stamp) prefs.edit().remove("blockedAt").putInt("crashes", 0).apply()
      prefs.edit().putBoolean("starting", true).apply()
      try {
        lastError = ""
        // pipeline native TIDAK dibuat ulang bila ukurannya sama (membuat ulang setelah dihentikan memicu crash di HP tertentu)
        processed = 0; dropped = 0; pushed = 0
        applied = FloatArray(PARAMS) { -1f }; dirty = true
        if (!NosmaiSDK.isInitialized()) {
          // SDK menyimpan sumber daya + cache model di folder app (files/nosmai). Sisa dari proses sebelumnya membuat
          // start berikutnya crash di sebagian HP (hanya normal lagi setelah hapus data). Bersihkan sebelum inisialisasi.
          cleanSdkState(ctx)
          if (licenseListener == null) {
            licenseListener = NosmaiSDK.LicenseStatusListener { valid, msg -> licenseInfo = "valid=$valid $msg" }
            NosmaiSDK.addLicenseStatusListener(licenseListener)
          }
          NosmaiSDK.initialize(ctx.applicationContext, key)
        }
        fdCount = 0; submitted = 0; firstSubmitAt = 0L; fdInfo = "-"; modelsPrepared = false
        mode = "preview"
        val pe = setupPreview()
        if (pe.isNotEmpty()) {
          mode = "i420"
          lastError = pe
        }
        if (mode == "i420" && pipelineW > 0) {
          NosmaiSDK.setExternalFrameMode(true)
          NosmaiSDK.setExternalFrameThreadMode(NosmaiSDK.ThreadMode.GL_THREAD)
        }
        running = true
        val cam = NosmaiCamera(ctx) { img, sensor, isFront ->
          onCameraFrame(img, sensor, isFront)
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

    /** Ringkasan kondisi untuk ditampilkan di menu Beauty (diagnosa) */
    /** Hapus blokir/hitungan crash (tombol "Coba lagi") */
    Function("resetGuard") {
      appContext.reactContext?.getSharedPreferences("nosmaibeauty", android.content.Context.MODE_PRIVATE)?.edit()
        ?.putBoolean("starting", false)?.putInt("crashes", 0)?.remove("blockedAt")?.remove("crashInfo")?.apply()
    }

    Function("status") {
      "mode=$mode kamera=${camera?.running == true} diproses=$processed gagal=$dropped terkirim=$pushed ms=$lastMs hasil=$lastResult lisensi=$licenseInfo ${NosmaiSDK.getLicenseStatus()} $readyInfo $featText $fdInfo rb=${if (swapRb) "BGRA" else "RGBA"}" +
        (if (exitText.isNotEmpty()) "\nriwayat tutup app: $exitText" else "") +
        (if (lastError.isNotEmpty()) "\nkesalahan: $lastError" else "")
    }

    Function("stop") {
      running = false
      appContext.reactContext?.getSharedPreferences("nosmaibeauty", android.content.Context.MODE_PRIVATE)?.edit()?.putBoolean("starting", false)?.apply()
      camera?.stop()
      camera = null
      // Urutan berhenti resmi Nosmai: sumber (kamera) sudah dihentikan di atas, lalu bersihkan efek, callback, dan mode eksternal.
      // Dikunci terhadap pemrosesan frame supaya tidak balapan dengan thread kamera.
      synchronized(procLock) {
        try { NosmaiSDK.clearAllEffects() } catch (_: Throwable) {}
        try { NosmaiSDK.setFrameCallback(null) } catch (_: Throwable) {}
        if (mode != "preview") {
          try { NosmaiSDK.setExternalFrameMode(false) } catch (_: Throwable) {}
        }
        pipelineW = 0; pipelineH = 0 // start berikutnya menginisialisasi ulang pipeline (sesuai panduan)
      }
      applied = FloatArray(PARAMS) { -1f }
      dirty = true
    }

    /** Daftar filter cloud dari proyek Nosmai (butuh internet). Tiap item: id, name, thumb, downloaded. Kosong + kesalahan di lastError bila gagal. */
    AsyncFunction("filters") {
      try {
        if (!NosmaiSDK.isInitialized()) return@AsyncFunction emptyList<Map<String, Any?>>()
        NosmaiCloud.fetch()
        val list = NosmaiCloud.list() ?: NosmaiCloud.cachedList() ?: emptyList()
        if (list.isEmpty()) lastError = "filter cloud kosong: ${NosmaiCloud.lastError()}"
        list.map { mapOf("id" to it.id, "name" to it.name, "thumb" to (it.thumbnailUrl ?: ""), "downloaded" to it.isDownloaded) }
      } catch (e: Throwable) {
        lastError = "filters: ${e.javaClass.simpleName}: ${e.message}"
        emptyList<Map<String, Any?>>()
      }
    }

    /** Pasang filter cloud (diunduh dulu bila perlu). Hasil '' = berhasil, selain itu pesan kesalahan. */
    AsyncFunction("applyFilter") { id: String ->
      try {
        if (!NosmaiSDK.isInitialized() || !running) return@AsyncFunction "Beauty belum aktif"
        val item = (NosmaiCloud.cachedList() ?: emptyList()).firstOrNull { it.id == id } ?: return@AsyncFunction "filter tidak ditemukan"
        var path: String? = if (item.isDownloaded) item.localPath else null
        if (path.isNullOrEmpty()) {
          val latch = CountDownLatch(1)
          var err = ""
          NosmaiCloud.download(id) { _, ok, local, error ->
            if (ok) path = local else err = error ?: "unduh gagal"
            latch.countDown()
          }
          if (!latch.await(60, TimeUnit.SECONDS)) return@AsyncFunction "unduh filter terlalu lama"
          if (err.isNotEmpty()) return@AsyncFunction err
        }
        val p = path
        if (p.isNullOrEmpty()) return@AsyncFunction "lokasi filter kosong"
        if (NosmaiSDK.applyEffect(p)) "" else "applyEffect ditolak SDK"
      } catch (e: Throwable) {
        lastError = "applyFilter: ${e.javaClass.simpleName}: ${e.message}"
        "${e.javaClass.simpleName}: ${e.message}"
      }
    }

    Function("clearFilter") {
      // Filter cloud berupa paket efek AR: butuh clearAREffect (clearFilter saja hanya menghapus filter warna biasa)
      try { NosmaiSDK.clearFilter() } catch (_: Throwable) {}
      try { NosmaiSDK.clearAREffect() } catch (_: Throwable) {}
      // Efek AR dan beauty saling meniadakan di SDK: kirim ulang semua nilai beauty setelah efek dihapus
      synchronized(lock) { dirty = true }
      applied = FloatArray(PARAMS) { -1f }
    }

    /** Hentikan pengiriman frame ke Agora selama ms milidetik (transisi Agora) */
    Function("pause") { ms: Int -> pausedUntil = System.currentTimeMillis() + ms.coerceIn(0, 5000) }

    Function("switchCamera") { camera?.switchCamera() }

    Function("toggleTorch") { camera?.toggleTorch() ?: false }

    /** Semua 0..1: smooth (mulus), white (cerah), blush (merona), lip (lipstik), thin (wajah tirus), bigEye (mata besar) */
    Function("setBeauty") { smooth: Double, white: Double, blush: Double, lip: Double, thin: Double, bigEye: Double ->
      synchronized(lock) {
        wanted[0] = smooth.toFloat(); wanted[1] = white.toFloat(); wanted[2] = blush.toFloat()
        wanted[3] = lip.toFloat(); wanted[4] = thin.toFloat(); wanted[5] = bigEye.toFloat()
        dirty = true
      }
    }

    /** Tambahan khusus Nosmai, semua 0..1: teeth (gigi putih), circle (lingkar mata), nose (hidung kecil), chin (dagu), jaw (rahang), sharp (tajam) */
    Function("setExtra") { teeth: Double, circle: Double, nose: Double, chin: Double, jaw: Double, sharp: Double ->
      synchronized(lock) {
        wanted[6] = teeth.toFloat(); wanted[7] = circle.toFloat(); wanted[8] = nose.toFloat()
        wanted[9] = chin.toFloat(); wanted[10] = jaw.toFloat(); wanted[11] = sharp.toFloat()
        dirty = true
      }
    }

    OnDestroy {
      running = false
      camera?.stop()
    }
  }

  /** Ringkasan crash native terakhir (signal + beberapa frame teratas) dari tombstone, bila Android menyediakannya */
  private fun crashDetail(): String {
    return try {
      if (android.os.Build.VERSION.SDK_INT < 30) return ""
      val ctx = appContext.reactContext ?: return ""
      val am = ctx.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      val info = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 1).firstOrNull() ?: return ""
      val sb = StringBuilder(info.description ?: "")
      val raw = info.traceInputStream?.use { it.readBytes() } ?: ByteArray(0)
      sb.append(" bytes=").append(raw.size)
      // Tombstone Android 12+ berupa protobuf: baca thread yang benar-benar crash (sinyal, alamat, tumpukan)
      val parsed = try { parseTombstone(raw) } catch (_: Throwable) { "" }
      if (parsed.isNotEmpty()) {
        sb.append("\n").append(parsed)
      } else {
        val runs = ArrayList<String>()
        val cur = StringBuilder()
        for (byte in raw) {
          val c = byte.toInt() and 0xff
          if (c in 32..126) cur.append(c.toChar()) else { if (cur.length >= 5) runs.add(cur.toString()); cur.setLength(0) }
        }
        if (cur.length >= 5) runs.add(cur.toString())
        runs.filter { it.contains(".so") || it.contains("SIG", true) || it.contains("abort", true) }
          .distinct().take(8).forEach { sb.append("\n").append(it.take(120)) }
      }
      sb.toString().take(1400)
    } catch (_: Throwable) { "" }
  }

  // ---- pembaca protobuf minimal untuk tombstone (tanpa pustaka tambahan) ----
  private class Pb(val b: ByteArray) {
    fun varint(pos: IntArray): Long {
      var r = 0L; var sh = 0
      while (pos[0] < b.size) {
        val x = b[pos[0]++].toInt() and 0xff
        r = r or ((x and 0x7f).toLong() shl sh)
        if (x and 0x80 == 0) break
        sh += 7
      }
      return r
    }
    /** cb(field, wire, nilai, mulai, akhir) untuk setiap field dalam rentang [s, e) */
    fun each(s: Int, e: Int, cb: (Int, Int, Long, Int, Int) -> Unit) {
      val pos = intArrayOf(s)
      while (pos[0] < e) {
        val tag = varint(pos).toInt()
        val f = tag ushr 3
        when (tag and 7) {
          0 -> cb(f, 0, varint(pos), 0, 0)
          1 -> { cb(f, 1, 0, pos[0], pos[0] + 8); pos[0] += 8 }
          2 -> { val n = varint(pos).toInt(); cb(f, 2, 0, pos[0], pos[0] + n); pos[0] += n }
          5 -> { cb(f, 5, 0, pos[0], pos[0] + 4); pos[0] += 4 }
          else -> return
        }
      }
    }
    fun str(s: Int, e: Int) = String(b, s, e - s, Charsets.UTF_8)
  }

  private fun parseTombstone(raw: ByteArray): String {
    if (raw.isEmpty()) return ""
    val pb = Pb(raw)
    var tid = -1L
    var sig = ""
    var abort = ""
    val causes = ArrayList<String>()
    val threads = ArrayList<IntArray>()
    pb.each(0, raw.size) { f, w, v, s, e ->
      when {
        f == 6 && w == 0 -> tid = v
        f == 10 && w == 2 -> {
          var nm = ""; var cn = ""; var addr = 0L; var hasAddr = false
          pb.each(s, e) { f2, w2, v2, s2, e2 ->
            if (f2 == 2 && w2 == 2) nm = pb.str(s2, e2)
            if (f2 == 4 && w2 == 2) cn = pb.str(s2, e2)
            if (f2 == 9 && w2 == 0) { addr = v2; hasAddr = true }
          }
          sig = "$nm $cn" + (if (hasAddr) " addr=0x" + java.lang.Long.toHexString(addr) else "")
        }
        f == 14 && w == 2 -> abort = pb.str(s, e)
        f == 15 && w == 2 -> pb.each(s, e) { f2, w2, _, s2, e2 -> if (f2 == 1 && w2 == 2) causes.add(pb.str(s2, e2)) }
        f == 16 && w == 2 -> threads.add(intArrayOf(s, e))
      }
    }
    val out = StringBuilder()
    out.append(sig.trim())
    if (abort.isNotEmpty()) out.append("\nabort: ").append(abort.take(160))
    causes.take(2).forEach { out.append("\n").append(it.take(160)) }
    // cari thread yang crash (id == tid)
    for (t in threads) {
      var thr: IntArray? = null
      pb.each(t[0], t[1]) { f, w, _, s, e -> if (f == 2 && w == 2) thr = intArrayOf(s, e) }
      val th = thr ?: continue
      var id = -1L; var name = ""
      val frames = ArrayList<String>()
      pb.each(th[0], th[1]) { f, w, v, s, e ->
        if (f == 1 && w == 0) id = v
        if (f == 2 && w == 2) name = pb.str(s, e)
        if (f == 4 && w == 2) {
          var fn = ""; var off = 0L; var file = ""
          pb.each(s, e) { f2, w2, v2, s2, e2 ->
            if (f2 == 4 && w2 == 2) fn = pb.str(s2, e2)
            if (f2 == 5 && w2 == 0) off = v2
            if (f2 == 6 && w2 == 2) file = pb.str(s2, e2)
          }
          val base = file.substringAfterLast('/')
          frames.add("#${frames.size} " + (if (fn.isNotEmpty()) "$fn+$off " else "") + base)
        }
      }
      if (id == tid) {
        out.append("\nthread ").append(name).append(" tid=").append(id)
        frames.take(10).forEach { out.append("\n").append(it.take(110)) }
        return out.toString()
      }
    }
    out.append("\n(thread crash tid=").append(tid).append(" tidak ditemukan; thread=").append(threads.size).append(")")
    return out.toString()
  }

  /**
   * Riwayat 6 penutupan proses terakhir (alasan, waktu, memori) dan rincian crash terbaru dari tombstone.
   * Crash di tengah live tidak tercatat oleh pengaman "starting", jadi dibaca dari sini.
   */
  private fun exitHistory(): String {
    return try {
      if (android.os.Build.VERSION.SDK_INT < 30) return ""
      val ctx = appContext.reactContext ?: return ""
      val am = ctx.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      val list = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 6)
      val fmt = java.text.SimpleDateFormat("dd/HH:mm:ss", java.util.Locale.US)
      val sb = StringBuilder()
      var shown = false
      for (i in list) {
        sb.append("\n").append(fmt.format(java.util.Date(i.timestamp))).append(" alasan=").append(i.reason)
          .append(" rss=").append(i.rss / 1024).append("MB")
          .append(" ").append((i.description ?: "").take(60))
        if (!shown && (i.reason == 4 || i.reason == 5)) {
          shown = true
          val raw = i.traceInputStream?.use { it.readBytes() } ?: ByteArray(0)
          val t = try { parseTombstone(raw) } catch (_: Throwable) { "" }
          if (t.isNotEmpty()) sb.append("\n").append(t.take(700))
        }
      }
      sb.toString().take(1600)
    } catch (_: Throwable) { "" }
  }

  /** Kode alasan mati proses terakhir (-1 bila tidak diketahui, mis. Android < 11) */
  private fun lastExitCode(): Int {
    return try {
      if (android.os.Build.VERSION.SDK_INT < 30) return -1
      val ctx = appContext.reactContext ?: return -1
      val am = ctx.getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      am.getHistoricalProcessExitReasons(ctx.packageName, 0, 1).firstOrNull()?.reason ?: -1
    } catch (_: Throwable) { -1 }
  }
}
