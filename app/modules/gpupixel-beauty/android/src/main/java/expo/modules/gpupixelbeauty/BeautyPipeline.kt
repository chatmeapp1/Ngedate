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

  /** Semua nilai 0..1 */
  fun setParams(smooth: Float, white: Float, blush: Float, lip: Float, thin: Float, bigEye: Float) {
    beauty.SetProperty("skin_smoothing", smooth)
    beauty.SetProperty("whiteness", white)
    blusher.SetProperty("blend_level", blush)
    lipstick.SetProperty("blend_level", lip)
    reshape.SetProperty("thin_face", thin / 2f)
    reshape.SetProperty("big_eye", bigEye / 2f)
  }

  class Out(val i420: ByteArray, val w: Int, val h: Int)

  /** Proses satu frame RGBA kamera (belum diputar). Mengembalikan I420 tegak (portrait) atau null. */
  fun process(rgba: ByteArray, w: Int, h: Int, rotation: Int): Out? {
    return try {
      val rotated = GPUPixel.rotateRgbaImage(rgba, w, h, rotation)
      val ow = if (rotation == 90 || rotation == 270) h else w
      val oh = if (rotation == 90 || rotation == 270) w else h
      detector?.let { d ->
        val lm = d.detect(rotated, ow, oh, ow * 4, FaceDetector.GPUPIXEL_MODE_FMT_VIDEO, FaceDetector.GPUPIXEL_FRAME_TYPE_RGBA)
        if (lm != null && lm.isNotEmpty()) {
          reshape.SetProperty("face_landmark", lm)
          lipstick.SetProperty("face_landmark", lm)
          blusher.SetProperty("face_landmark", lm)
        }
      }
      source.ProcessData(rotated, ow, oh, ow * 4, GPUPixelSourceRawData.FRAME_TYPE_RGBA)
      val buf = sink.GetI420Buffer() ?: return null
      val sw = sink.GetWidth()
      val sh = sink.GetHeight()
      if (sw <= 0 || sh <= 0 || buf.size < sw * sh * 3 / 2) null else Out(buf, sw, sh)
    } catch (e: Exception) {
      Log.e(tag, "process gagal", e)
      null
    }
  }

  fun release() {
    alive = false
    try { source.Destroy(); sink.Destroy() } catch (_: Exception) {}
  }
}
