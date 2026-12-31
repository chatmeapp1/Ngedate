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
import livekit.org.webrtc.JavaI420Buffer
import livekit.org.webrtc.VideoFrame
import livekit.org.webrtc.YuvHelper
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
  // Make-up: jenis -> (gaya = nama berkas gambar di aset SDK images/beauty, kekuatan 0..1)
  private val makeupWanted = HashMap<String, Pair<String, Float>>()
  private val makeupApplied = java.util.concurrent.ConcurrentHashMap<String, Pair<String, Float>>()
  @Volatile private var makeupDirty = false
  @Volatile private var makeupInfo = ""

  companion object {
    /** Cincin buffer frame untuk Agora: statis & tidak pernah dibebaskan (lihat push) */
    private val RING_LOCK = Any()
    private val RING = Array(12) { ByteArray(0) }
    private val GRAVEYARD = ArrayList<ByteArray>()
    private var ringI = 0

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

  /** jenis make-up -> (nama efek Tencent, kunci gambar mask) */
  private val MAKEUP = mapOf(
    "lips" to (XmagicConstant.BeautyConstant.BEAUTY_MOUTH_LIPSTICK to XmagicConstant.BeautyConstant.BEAUTY_LIPS_LIPS_MASK),
    "blush" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_RED_CHEEK to XmagicConstant.BeautyConstant.BEAUTY_MAKEUP_MULTIPLY_MULTIPLY_MASK),
    "contour" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_SOFTLIGHT to XmagicConstant.BeautyConstant.BEAUTY_SOFTLIGHT_SOFTLIGHT_MASK),
    "shadow" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_MAKEUP_EYE_SHADOW to XmagicConstant.BeautyConstant.BEAUTY_EYE_SHADOW_MASK),
    "liner" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_MAKEUP_EYE_LINER to XmagicConstant.BeautyConstant.BEAUTY_EYE_LINER_MASK),
    "lash" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_MAKEUP_EYELASH to XmagicConstant.BeautyConstant.BEAUTY_EYELASH_MASK),
    "brow" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_MAKEUP_EYEBROW to XmagicConstant.BeautyConstant.BEAUTY_EYEBROW_MASK),
    "eyeball" to (XmagicConstant.BeautyConstant.BEAUTY_FACE_MAKEUP_EYEBALL to XmagicConstant.BeautyConstant.BEAUTY_EYEBALL_MASK),
  )

  private fun applyMakeup(a: XmagicApi) {
    if (!makeupDirty) return
    val w: Map<String, Pair<String, Float>>
    synchronized(lock) { w = HashMap(makeupWanted); makeupDirty = false }
    for ((kind, v) in w) {
      if (makeupApplied[kind] == v) continue
      val (eff, _) = MAKEUP[kind] ?: continue
      try {
        // SDK membaca gambar make-up dari resourcePath (relatif ke aset LightCore); kosong / 0 = mati
        val res = if (v.first.isEmpty()) null else "images/beauty/" + v.first
        val strength = if (res == null) 0 else Math.round(v.second.coerceIn(0f, 1f) * 100f)
        val ok = a.setEffect(eff, strength, res, null)
        makeupInfo = "$kind=${if (ok) "ok" else "tolak"}"
        makeupApplied[kind] = v
      } catch (e: Throwable) { lastError = "makeup $kind: ${e.message}" }
    }
  }

  /** Lisensi -> model -> filter -> GL -> XmagicApi. Hasil '' = siap (gl & api terisi), selain itu pesan kesalahan. */
  private fun boot(ctx: Context, prefs: android.content.SharedPreferences, lic: Pair<String, String>): String {
        lastError = ""
        processed = 0; dropped = 0; pushed = 0
        applied = FloatArray(PARAMS) { -1f }; makeupApplied.clear(); makeupDirty = true; dirty = true
        lutDirty = lutPath != null
        glBusy.set(false)

        mark("1 cek lisensi")
        val le = checkLicense(ctx, lic.first, lic.second)
        if (le.isNotEmpty()) { prefs.edit().putBoolean("starting", false).apply(); return le }
        mark("2 lisensi ok, salin model")
        // Panduan resmi Tencent: path resource HARUS berakhiran pemisah folder
        val resPath = File(ctx.filesDir, "xmagic_res").absolutePath + File.separator
        val me = prepareModels(ctx, resPath)
        if (me.isNotEmpty()) { prefs.edit().putBoolean("starting", false).apply(); return me }
        mark("3 model ok, siapkan filter")
        val lutDir = prepareLut(ctx)
        lutBase = lutDir

        mark("4 mulai GL")
        val g = TencentGl()
        val ge = g.start()
        if (ge.isNotEmpty()) { g.release(); prefs.edit().putBoolean("starting", false).apply(); return "GL: $ge" }
        mark("5 buat XmagicApi")
        var initErr = ""
        val created = g.call(10000) {
          try {
            // HP kelas rendah (level 1-2): mode NORMAL + model wajah ringan supaya tidak berat/panas
            val level = try { XmagicApi.getDeviceLevel(ctx.applicationContext).value } catch (_: Throwable) { 3 }
            deviceLevel = level
            val low = level <= 2
            try { XmagicApi.setUseLowFaceModel(low) } catch (_: Throwable) {}
            val mode = if (low) XmagicConstant.EffectMode.NORMAL else XmagicConstant.EffectMode.PRO
            val x = XmagicApi(ctx.applicationContext, mode, resPath) { s, i -> lastError = "xmagic $i: $s" }
            val ie = try { x.initErrorCode } catch (_: Throwable) { 0 }
            if (ie != 0) {
              try { x.onDestroy() } catch (_: Throwable) {}
              initErr = "kode init $ie"
              return@call false
            }
            x.setXmagicLogLevel(Log.ERROR)
            x.setImageOrientation(TEImageOrientation.ROTATION_0)
            try {
              x.setAIDataListener(object : XmagicApi.XmagicAIDataListener {
                override fun onFaceDataUpdated(list: MutableList<com.tencent.xmagic.bean.TEFaceData>?) {
                  val n = list?.size ?: 0
                  faces = n
                  if (n > 0) { lastFaceAt = System.currentTimeMillis(); orientFound = true }
                }
                override fun onBodyDataUpdated(list: MutableList<com.tencent.xmagic.bean.TEBodyData>?) {}
                override fun onAIDataUpdated(json: String?) {}
                @Suppress("OVERRIDE_DEPRECATION")
                override fun onHandDataUpdated(list: MutableList<com.tencent.xmagic.bean.TEHandData>?) {}
              })
            } catch (e: Throwable) { lastError = "ai: ${e.message}" }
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
          return "init Tencent gagal: " + initErr.ifEmpty { "timeout" }
        }
    gl = g
    return ""
  }

  /** Jejak langkah (ditulis sinkron) supaya setelah app mati terlihat sampai mana prosesnya berjalan */
  private fun mark(step: String) {
    try {
      appContext.reactContext?.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)?.edit()
        ?.putString("step", step + " @" + java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date()))?.commit()
    } catch (_: Throwable) {}
  }

  private fun agoraModule() = (appContext.reactContext as? ReactContext)?.getNativeModule(AgoraRtcNgModule::class.java)

  @Volatile private var pausedUntil = 0L
  @Volatile private var deviceLevel = 0

  // ===== Mode filter Agora (extension): Agora memegang kamera, frame dipinjamkan ke Tencent =====
  @Volatile private var extRunning = false
  @Volatile private var extBypass = false
  @Volatile private var extFlip = false
  @Volatile private var extRotOffset = 0
  @Volatile private var extOrient = -1
  @Volatile private var extInfo = ""
  // Arah wajah otomatis: bila wajah tidak terdeteksi, coba arah lain (0/90/180/270) sampai wajah ketemu
  @Volatile private var faces = 0
  @Volatile private var lastFaceAt = 0L
  @Volatile private var orientTryAt = 0L
  @Volatile private var orientFound = false
  @Volatile private var extAuto = true
  // Frame hasil terakhir: dipakai ulang bila satu frame telat diproses, supaya gambar tidak berkedip efek <-> normal
  private var goodBuf = ByteArray(0)
  @Volatile private var goodW = 0
  @Volatile private var goodH = 0
  @Volatile private var goodAt = 0L
  @Volatile private var reused = 0
  private var upBuf: ByteBuffer? = null
  private var extOut = ByteArray(0)

  /** Dipanggil di thread video Agora. Frame disalin ke buffer milik kita, diproses di thread GL, lalu hasilnya
   *  disalin balik ke buffer Agora. Thread GL tidak pernah menyentuh memori Agora (aman walau terlambat). */
  private fun processExt(buf: ByteBuffer, w: Int, h: Int, r: Int): Boolean {
    if (!extRunning || extBypass) return false
    if (processExtOnce(buf, w, h, r)) return true
    // Gagal/telat: kirim ulang hasil terakhir (maks 0,6 detik) daripada frame mentah tanpa efek
    if (goodW == w && goodH == h && System.currentTimeMillis() - goodAt < 600) {
      try {
        val dst = buf.duplicate()
        dst.position(0)
        dst.put(goodBuf, 0, w * h * 4)
        reused++
        return true
      } catch (_: Throwable) {}
    }
    return false
  }

  private fun processExtOnce(buf: ByteBuffer, w: Int, h: Int, r: Int): Boolean {
    val g = gl ?: return false
    val need = w * h * 4
    if (w <= 0 || h <= 0 || buf.capacity() < need) return false
    if (!glBusy.compareAndSet(false, true)) { dropped++; return false }
    val t0 = System.nanoTime()
    var up = upBuf
    if (up == null || up.capacity() < need) {
      up = ByteBuffer.allocateDirect(need)
      upBuf = up
    }
    if (extOut.size < need) extOut = ByteArray(need)
    val out = extOut
    try {
      val src = buf.duplicate()
      src.position(0); src.limit(need)
      up!!.clear(); up.put(src); up.flip()
    } catch (e: Throwable) {
      glBusy.set(false); lastError = "salin: ${e.message}"; return false
    }
    val upF = up
    val ok = g.call(150) {
      try {
        val a = api ?: return@call false
        val now = System.currentTimeMillis()
        if (extAuto && now - lastFaceAt > (if (orientFound) 5000 else 1500) && now - orientTryAt > 1000) {
          if (orientTryAt != 0L) extRotOffset = (extRotOffset + 90) % 360
          orientTryAt = now
        }
        val o = ((r + extRotOffset) % 360 + 360) % 360
        if (o != extOrient) {
          extOrient = o
          a.setImageOrientation(when (o) { 90 -> TEImageOrientation.ROTATION_90; 180 -> TEImageOrientation.ROTATION_180; 270 -> TEImageOrientation.ROTATION_270; else -> TEImageOrientation.ROTATION_0 })
        }
        applyPending(a)
        val tex = g.uploadRgba(upF, w, h)
        var outTex = a.process(tex, w, h)
        if (outTex <= 0) { lastError = "process=$outTex err=${a.latestProcessError}"; outTex = tex }
        g.readOutput(outTex, w, h, extFlip, false, out)
      } catch (e: Throwable) {
        lastError = "ext: ${e.javaClass.simpleName}: ${e.message}"
        false
      } finally {
        glBusy.set(false)
      }
    }
    if (ok != true) { dropped++; return false }
    try {
      val dst = buf.duplicate()
      dst.position(0)
      dst.put(out, 0, need)
    } catch (e: Throwable) { lastError = "tulis: ${e.message}"; return false }
    if (goodBuf.size < need) goodBuf = ByteArray(need)
    System.arraycopy(out, 0, goodBuf, 0, need)
    goodW = w; goodH = h; goodAt = System.currentTimeMillis()
    processed++
    lastMs = (System.nanoTime() - t0) / 1_000_000
    extInfo = "${w}x$h rot=$r arah=$extOrient wajah=$faces ulang=$reused mk=$makeupInfo"
    return true
  }

  // ===== Mode LiveKit: kamera dipegang LiveKit (WebRTC), frame diproses lewat prosesor video =====
  @Volatile private var lkRunning = false
  @Volatile private var lkInfo = ""
  private var lkW = 0
  private var lkH = 0
  private var lkY: ByteBuffer? = null
  private var lkU: ByteBuffer? = null
  private var lkV: ByteBuffer? = null
  private var lkOut = ByteArray(0)
  private var lkOutBuf: ByteBuffer? = null
  // Arah deteksi wajah Tencent: dicari otomatis (0/90/180/270) sampai wajah ketemu, seperti mode filter Agora
  @Volatile private var lkRot = 0
  @Volatile private var lkOrient = -1

  /**
   * Dipanggil di thread kamera WebRTC untuk tiap frame. Frame disalin ke I420 milik kita, diputar tegak + diproses
   * Tencent di thread GL, lalu hasil RGBA diubah kembali ke I420 sebagai frame baru (rotasi 0).
   * null = Tencent tidak siap / telat: LiveKit mengirim frame asli supaya siaran tetap jalan.
   */
  private fun processLk(frame: VideoFrame): VideoFrame? {
    if (!lkRunning || extBypass) return null
    val g = gl ?: return null
    if (!glBusy.compareAndSet(false, true)) { dropped++; return null }
    val t0 = System.nanoTime()
    var w = 0
    var h = 0
    var i420: VideoFrame.I420Buffer? = null
    try {
      i420 = frame.buffer.toI420()
      if (i420 == null) { glBusy.set(false); return null }
      w = i420.width
      h = i420.height
      val cw = w / 2
      val ch = h / 2
      if (w != lkW || h != lkH || lkY == null) {
        lkW = w; lkH = h
        lkY = ByteBuffer.allocateDirect(w * h)
        lkU = ByteBuffer.allocateDirect(cw * ch)
        lkV = ByteBuffer.allocateDirect(cw * ch)
      }
      lkY!!.clear(); lkU!!.clear(); lkV!!.clear()
      YuvHelper.copyPlane(i420.dataY, i420.strideY, lkY, w, w, h)
      YuvHelper.copyPlane(i420.dataU, i420.strideU, lkU, cw, cw, ch)
      YuvHelper.copyPlane(i420.dataV, i420.strideV, lkV, cw, cw, ch)
    } catch (e: Throwable) {
      glBusy.set(false)
      lastError = "lk salin: ${e.javaClass.simpleName}: ${e.message}"
      return null
    } finally {
      try { i420?.release() } catch (_: Throwable) {}
    }
    val rot = frame.rotation
    val fw = w
    val fh = h
    val size = g.call(150) {
      try {
        val a = api ?: return@call null
        val now = System.currentTimeMillis()
        if (now - lastFaceAt > (if (orientFound) 5000 else 1500) && now - orientTryAt > 1000) {
          if (orientTryAt != 0L) lkRot = (lkRot + 90) % 360
          orientTryAt = now
        }
        if (lkRot != lkOrient) {
          lkOrient = lkRot
          a.setImageOrientation(when (lkRot) { 90 -> TEImageOrientation.ROTATION_90; 180 -> TEImageOrientation.ROTATION_180; 270 -> TEImageOrientation.ROTATION_270; else -> TEImageOrientation.ROTATION_0 })
        }
        applyPending(a)
        val inp = g.renderInput(lkY!!, lkU!!, lkV!!, fw, fh, rot, true)
        var outTex = a.process(inp[0], inp[1], inp[2])
        if (outTex <= 0) { lastError = "process=$outTex err=${a.latestProcessError}"; outTex = inp[0] }
        val need = inp[1] * inp[2] * 4
        if (lkOut.size != need) lkOut = ByteArray(need)
        if (g.readOutput(outTex, inp[1], inp[2], flipV, mirror, lkOut)) intArrayOf(inp[1], inp[2]) else null
      } catch (e: Throwable) {
        lastError = "lk: ${e.javaClass.simpleName}: ${e.message}"
        null
      } finally {
        glBusy.set(false)
      }
    }
    if (size == null) { dropped++; return null }
    return try {
      val ow = size[0]
      val oh = size[1]
      val need = ow * oh * 4
      var ob = lkOutBuf
      if (ob == null || ob.capacity() < need) { ob = ByteBuffer.allocateDirect(need); lkOutBuf = ob }
      ob!!.clear(); ob.put(lkOut, 0, need); ob.flip()
      val out = JavaI420Buffer.allocate(ow, oh)
      YuvHelper.ABGRToI420(ob, ow * 4, out.dataY, out.strideY, out.dataU, out.strideU, out.dataV, out.strideV, ow, oh)
      processed++
      lastMs = (System.nanoTime() - t0) / 1_000_000
      lkInfo = "${w}x$h rot=$rot -> ${ow}x$oh arah=$lkOrient wajah=$faces"
      VideoFrame(out, 0, frame.timestampNs)
    } catch (e: Throwable) {
      lastError = "lk tulis: ${e.javaClass.simpleName}: ${e.message}"
      dropped++
      null
    }
  }

  @Synchronized
  private fun push(data: ByteArray, w: Int, h: Int) {
    if (!running || System.currentTimeMillis() < pausedUntil) return
    val mod = agoraModule() ?: return
    val need = w * h * 4
    if (w <= 0 || h <= 0 || data.size < need) { dropped++; return }
    // Agora (thread aosl_main) bisa membaca frame SETELAH panggilan kembali, bahkan setelah live berhenti
    // lalu mulai lagi. Karena itu buffer disimpan statis seumur proses dan TIDAK PERNAH dibebaskan:
    // kalau ukurannya berubah, buffer lama disimpan di 'graveyard' (dulu dibebaskan -> SIGSEGV memcpy).
    val slot: ByteArray
    synchronized(RING_LOCK) {
      // Ruang cadangan di ujung buffer: saat jaringan jelek Agora mengecilkan resolusi dan pengecil
      // gambarnya (SIMD) membaca sedikit melewati akhir frame -> tanpa cadangan = SIGSEGV di batas halaman.
      val cap = need + w * 4 * 8 + 256 * 1024
      var s0 = RING[ringI]
      if (s0.size < cap) {
        if (s0.isNotEmpty()) GRAVEYARD.add(s0)
        s0 = ByteArray(cap); RING[ringI] = s0
      }
      slot = s0
      ringI = (ringI + 1) % RING.size
    }
    System.arraycopy(data, 0, slot, 0, need)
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
    // Iris tidak aman dipanggil bersamaan dari banyak thread: pakai kunci yang sama dengan panggilan JS
    // (leaveChannel, setExternalVideoSource, release...) supaya frame tidak masuk saat engine sedang diubah.
    val r = synchronized(mod.irisApiLock) {
      if (!running) return
      val engine = mod.irisApiEngine ?: return
      engine.callIrisApi("MediaEngine_pushVideoFrame_4e544e2", json.toString(), listOf(slot, empty, empty, empty, empty))
    }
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
    val early = processed < 4
    if (early) mark("7 frame ${processed + 1}: terapkan efek")
    applyPending(a)
    if (early) mark("8 frame ${processed + 1}: render input")
    val inp = g.renderInput(yBuf!!, uBuf!!, vBuf!!, w, h, rot)
    val tex = inp[0]
    val ow = inp[1]
    val oh = inp[2]
    if (early) mark("9 frame ${processed + 1}: XmagicApi.process ${ow}x$oh")
    var outTex = a.process(tex, ow, oh)
    if (outTex <= 0) {
      // SDK gagal (mis. lisensi/model belum siap): kirim gambar asli supaya siaran tetap jalan
      lastError = "process=$outTex err=${a.latestProcessError}"
      outTex = tex
    }
    val need = ow * oh * 4
    if (outBytes.size != need) outBytes = ByteArray(need)
    if (early) mark("10 frame ${processed + 1}: baca hasil")
    if (!g.readOutput(outTex, ow, oh, flipV, mirror, outBytes)) { dropped++; return }
    lastMs = (System.nanoTime() - t0) / 1_000_000
    if (early) mark("11 frame ${processed + 1}: kirim ke Agora")
    processed++
    push(outBytes, ow, oh)
    if (early) mark("12 frame ${processed}: selesai")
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
    applyMakeup(a)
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
      installCrashCatcher(prefs)
      try {
        val be = boot(ctx, prefs, lic)
        if (be.isNotEmpty()) return@Function be
        mark("6 XmagicApi ok, mulai kamera")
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
      "mesin=tencent level=$deviceLevel kamera=${camera?.running == true} diproses=$processed gagal=$dropped terkirim=$pushed ms=$lastMs hasil=$lastResult lisensi=$licenseInfo $exitText" +
        "\nlangkah terakhir: " + (appContext.reactContext?.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)?.getString("step", "-") ?: "-") +
        (appContext.reactContext?.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)?.getString("javaCrash", "")?.takeIf { it.isNotEmpty() }?.let { "\nCRASH JAVA: $it" } ?: "") +
        (try { "\nriwayat tutup app: " + exitHistory() } catch (_: Throwable) { "" }) +
        (if (TencentFilterBridge.loaded) "\n" + (try { TencentFilterBridge.nativeStats() } catch (_: Throwable) { "-" }) + " mode=" + (if (extRunning) "filter" else "-") + " $extInfo" else "") +
        (if (lkRunning) "\nmode=livekit $lkInfo" else "") +
        (if (lastError.isNotEmpty()) "\nkesalahan: $lastError" else "")
    }

    Function("stop") {
      running = false
      extRunning = false
      lkRunning = false
      TencentLiveKit.handler = null
      TencentFilterBridge.handler = null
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
      applied = FloatArray(PARAMS) { -1f }; makeupApplied.clear(); makeupDirty = true
      dirty = true
      lutDirty = lutPath != null
    }

    /** Mode filter Agora: siapkan Tencent (tanpa kamera sendiri) dan muat library filter. '' = siap. */
    Function("startExt") {
      val ctx = appContext.reactContext ?: return@Function "reactContext null"
      if (extRunning) return@Function ""
      if (running) return@Function "mode lama masih jalan"
      val lic = readLicense() ?: return@Function "kunci lisensi Tencent tidak ada di APK ini"
      if (!TencentFilterBridge.load()) return@Function "library filter: " + TencentFilterBridge.loadError
      val prefs = ctx.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)
      installCrashCatcher(prefs)
      try {
        val be = boot(ctx, prefs, lic)
        if (be.isNotEmpty()) return@Function be
        prefs.edit().putBoolean("starting", false).apply()
        extOrient = -1
        extBypass = false
        extRunning = true
        TencentFilterBridge.handler = { b, w, h, r -> processExt(b, w, h, r) }
        val reg = try { TencentFilterBridge.nativeRegister() } catch (e: Throwable) { -9 }
        mark("6e filter siap (daftar=$reg)")
        if (reg < 0) "daftar filter Agora gagal ($reg)" else ""
      } catch (e: Throwable) {
        extRunning = false
        "${e.javaClass.simpleName}: ${e.message}"
      }
    }

    /** Mode LiveKit: siapkan Tencent (tanpa kamera sendiri) dan daftarkan prosesor video LiveKit. '' = siap. */
    Function("startLk") {
      val ctx = appContext.reactContext ?: return@Function "reactContext null"
      if (lkRunning) return@Function ""
      if (running || extRunning) return@Function "mode lain masih jalan"
      val lic = readLicense() ?: return@Function "kunci lisensi Tencent tidak ada di APK ini"
      val prefs = ctx.getSharedPreferences("tencentbeauty", Context.MODE_PRIVATE)
      installCrashCatcher(prefs)
      try {
        val be = boot(ctx, prefs, lic)
        if (be.isNotEmpty()) return@Function be
        prefs.edit().putBoolean("starting", false).apply()
        extBypass = false
        lkRot = 0; lkOrient = -1; orientTryAt = 0L; orientFound = false; lastFaceAt = 0L; faces = 0
        TencentLiveKit.handler = { f -> processLk(f) }
        TencentLiveKit.register()
        lkRunning = true
        mark("6l prosesor LiveKit siap")
        ""
      } catch (e: Throwable) {
        lkRunning = false
        "${e.javaClass.simpleName}: ${e.message}"
      }
    }

    /** Nama efek untuk mediaStreamTrack._setVideoEffect */
    Function("lkEffectName") { TencentLiveKit.NAME }

    /** Cadangan: daftarkan provider langsung (bila enableExtension menolak). Hasil = status daftar. */
    Function("extRegisterDirect") { try { TencentFilterBridge.nativeRegisterDirect() } catch (_: Throwable) { -9 } }

    /** Lewati Tencent tanpa mematikannya (pindah ke Kecantikan biasa lalu kembali tanpa menunggu) */
    Function("setExtBypass") { b: Boolean -> extBypass = b; if (!b) { applied = FloatArray(PARAMS) { -1f }; makeupApplied.clear(); makeupDirty = true; dirty = true } }

    Function("extNames") { listOf(TencentFilterBridge.PROVIDER, TencentFilterBridge.FILTER) }

    Function("setExtTuning") { flip: Boolean, rotOffset: Int -> extFlip = flip; extRotOffset = rotOffset; extOrient = -1; extAuto = rotOffset < 0; if (rotOffset < 0) extRotOffset = 0 }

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

    /** Make-up: kind = lips|blush|contour|shadow|liner|lash|brow|eyeball, style = berkas gambar SDK ('' = mati), value 0..1 */
    Function("setMakeup") { kind: String, style: String, value: Double ->
      if (MAKEUP.containsKey(kind) && style.matches(Regex("^[A-Za-z0-9_.-]{0,64}$")) && !style.contains("..")) {
        synchronized(lock) { makeupWanted[kind] = style to value.toFloat(); makeupDirty = true }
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
  private var catcherInstalled = false

  /** Simpan tumpukan exception Java yang mematikan app (untuk diagnosa saat uji) sebelum diteruskan ke penangan bawaan */
  private fun installCrashCatcher(prefs: android.content.SharedPreferences) {
    if (catcherInstalled) return
    catcherInstalled = true
    val prev = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { t, e ->
      try {
        val sw = java.io.StringWriter()
        e.printStackTrace(java.io.PrintWriter(sw))
        prefs.edit().putString("javaCrash", ("thread=" + t.name + "\n" + sw.toString()).take(1800)).commit()
      } catch (_: Throwable) {}
      prev?.uncaughtException(t, e)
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
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      am.getHistoricalProcessExitReasons(ctx.packageName, 0, 1).firstOrNull()?.reason ?: -1
    } catch (_: Throwable) { -1 }
  }
}
