package expo.modules.gpupixelbeauty

import android.content.Context
import android.util.Log
import com.pixpark.gpupixel.FaceDetector
import com.pixpark.gpupixel.GPUPixel
import com.pixpark.gpupixel.GPUPixelFilter
import com.pixpark.gpupixel.GPUPixelSinkRawData
import com.pixpark.gpupixel.GPUPixelSourceRawData

/**
 * Rantai filter GPUPixel: RGBA masuk -> lipstik -> blush -> bentuk wajah -> halus/putih -> buffer I420 keluar.
 * Dipanggil dari satu thread (thread kamera).
 */
class BeautyPipeline(context: Context) {
  private val tag = "BeautyPipeline"
  private val source: GPUPixelSourceRawData
  private val lipstick: GPUPixelFilter
  private val blusher: GPUPixelFilter
  private val reshape: GPUPixelFilter
  private val beauty: GPUPixelFilter
  private val sink: GPUPixelSinkRawData
  @Volatile private var detector: FaceDetector? = null
  @Volatile private var alive = true

  init {
    GPUPixel.Init(context.applicationContext)
    source = GPUPixelSourceRawData.Create()
    lipstick = GPUPixelFilter.Create(GPUPixelFilter.LIPSTICK_FILTER)
    blusher = GPUPixelFilter.Create(GPUPixelFilter.BLUSHER_FILTER)
    reshape = GPUPixelFilter.Create(GPUPixelFilter.FACE_RESHAPE_FILTER)
    beauty = GPUPixelFilter.Create(GPUPixelFilter.BEAUTY_FACE_FILTER)
    sink = GPUPixelSinkRawData.Create()
    source.AddSink(lipstick)
    lipstick.AddSink(blusher)
    blusher.AddSink(reshape)
    reshape.AddSink(beauty)
    beauty.AddSink(sink)
    // Detektor wajah berat saat dibuat: di thread terpisah supaya siaran tidak tertahan
    Thread { if (alive) detector = FaceDetector.Create() }.also { it.name = "GpuBeautyFaceInit"; it.start() }
  }

  // Parameter dari thread UI hanya dititipkan di sini; diterapkan di thread kamera (sebelum frame diproses)
  // supaya filter GL tidak diubah bersamaan dengan proses render.
  @Volatile private var pending: FloatArray? = null

  /** Semua nilai 0..1 */
  fun setParams(smooth: Float, white: Float, blush: Float, lip: Float, thin: Float, bigEye: Float) {
    pending = floatArrayOf(smooth, white, blush, lip, thin, bigEye)
  }

  private fun applyPending() {
    val p = pending ?: return
    pending = null
    beauty.SetProperty("skin_smoothing", p[0].coerceIn(0f, 1f))
    beauty.SetProperty("whiteness", p[1].coerceIn(0f, 1f))
    blusher.SetProperty("blend_level", p[2].coerceIn(0f, 1f))
    lipstick.SetProperty("blend_level", p[3].coerceIn(0f, 1f))
    reshape.SetProperty("thin_face", (p[4] / 2f).coerceIn(0f, 0.5f))
    reshape.SetProperty("big_eye", (p[5] / 2f).coerceIn(0f, 0.5f))
  }

  private val noFace = FloatArray(0)
  /** Jumlah angka titik wajah dari frame terakhir (0 = tidak ada wajah; 212 = normal), untuk diagnosa */
  @Volatile var lastLandmarks = 0
    private set

  class Out(val i420: ByteArray, val w: Int, val h: Int)

  /** Proses satu frame RGBA kamera (belum diputar). Mengembalikan I420 tegak (portrait) atau null. */
  fun process(rgba: ByteArray, w: Int, h: Int, rotation: Int): Out? {
    return try {
      val rotated = GPUPixel.rotateRgbaImage(rgba, w, h, rotation)
      val ow = if (rotation == 90 || rotation == 270) h else w
      val oh = if (rotation == 90 || rotation == 270) w else h
      applyPending()
      var lm: FloatArray? = null
      detector?.let { d ->
        lm = d.detect(rotated, ow, oh, ow * 4, FaceDetector.GPUPIXEL_MODE_FMT_VIDEO, FaceDetector.GPUPIXEL_FRAME_TYPE_RGBA)
      }
      // Titik wajah harus tepat 106 titik (212 angka); selain itu dianggap tidak ada wajah supaya filter tidak memakai data basi/rusak
      lastLandmarks = lm?.size ?: 0
      // Detektor memberi 222 angka (111 titik). Filter bentuk wajah hanya memuat 212 (106 titik);
      // filter lipstik/merona butuh semuanya (indeks segitiga sampai titik ke-106).
      val full = lm?.takeIf { it.size >= 214 } ?: noFace
      val face = if (full.size >= 212) full.copyOfRange(0, 212) else noFace
      reshape.SetProperty("face_landmark", face)
      lipstick.SetProperty("face_landmark", full)
      blusher.SetProperty("face_landmark", full)
      source.ProcessData(rotated, ow, oh, ow * 4, GPUPixelSourceRawData.FRAME_TYPE_RGBA)
      val rgbaOut = sink.GetRgbaBuffer() ?: return null
      val sw = sink.GetWidth()
      val sh = sink.GetHeight()
      if (sw <= 0 || sh <= 0 || rgbaOut.size < sw * sh * 4) return null
      Out(rgbaToI420(rgbaOut, sw, sh), sw, sh)
    } catch (e: Exception) {
      Log.e(tag, "process gagal", e)
      null
    }
  }

  private var yuv = ByteArray(0)

  /** RGBA (urutan byte R,G,B,A) -> I420, BT.601 rentang TV. Dikerjakan sendiri karena GetI420Buffer menganggap urutan BGRA. */
  private fun rgbaToI420(src: ByteArray, w: Int, h: Int): ByteArray {
    val ySize = w * h
    val total = ySize * 3 / 2
    if (yuv.size != total) yuv = ByteArray(total)
    val out = yuv
    var uIdx = ySize
    var vIdx = ySize + (w / 2) * (h / 2)
    var y = 0
    while (y < h) {
      var x = 0
      var p = y * w * 4
      var yi = y * w
      val evenRow = (y and 1) == 0
      while (x < w) {
        val r = src[p].toInt() and 0xFF
        val g = src[p + 1].toInt() and 0xFF
        val b = src[p + 2].toInt() and 0xFF
        out[yi] = (((66 * r + 129 * g + 25 * b + 128) shr 8) + 16).toByte()
        if (evenRow && (x and 1) == 0) {
          out[uIdx++] = (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).toByte()
          out[vIdx++] = (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).toByte()
        }
        x++; p += 4; yi++
      }
      y++
    }
    return out
  }

  fun release() {
    alive = false
    try { source.Destroy(); sink.Destroy() } catch (_: Exception) {}
  }
}
