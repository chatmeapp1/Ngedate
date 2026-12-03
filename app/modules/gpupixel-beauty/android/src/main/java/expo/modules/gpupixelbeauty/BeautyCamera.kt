package expo.modules.gpupixelbeauty

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.Size
import androidx.core.content.ContextCompat
import com.pixpark.gpupixel.GPUPixel
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * Kamera Camera2 sederhana: frame YUV diubah ke RGBA lewat GPUPixel lalu dikirim ke [onFrame].
 * Diadaptasi dari contoh Camera2Helper milik GPUPixel (Apache 2.0).
 */
class BeautyCamera(private val context: Context, private val onFrame: (rgba: ByteArray, w: Int, h: Int, sensor: Int, front: Boolean) -> Unit) {
  private val tag = "BeautyCamera"
  private var device: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var reader: ImageReader? = null
  private var thread: HandlerThread? = null
  private var handler: Handler? = null
  private val lock = Semaphore(1)
  private var sensor = 0
  private var front = true
  private var torch = false
  private var builder: CaptureRequest.Builder? = null
  var targetW = 960
  var targetH = 540
  @Volatile var running = false
    private set

  fun start(useFront: Boolean, w: Int, h: Int) {
    if (running) return
    front = useFront
    targetW = w
    targetH = h
    thread = HandlerThread("GpuBeautyCamera").also { it.start() }
    handler = Handler(thread!!.looper)
    running = true
    open()
  }

  fun stop() {
    running = false
    close()
    thread?.quitSafely()
    try { thread?.join(500) } catch (_: InterruptedException) {}
    thread = null
    handler = null
  }

  val isFront get() = front

  fun switchCamera() {
    if (!running) return
    front = !front
    torch = false
    close()
    open()
  }

  fun toggleTorch(): Boolean {
    val b = builder ?: return false
    val s = session ?: return false
    if (front) return false
    torch = !torch
    try {
      b.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
      b.set(CaptureRequest.FLASH_MODE, if (torch) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF)
      s.setRepeatingRequest(b.build(), null, handler)
    } catch (e: Exception) {
      torch = !torch
    }
    return torch
  }

  @SuppressLint("MissingPermission")
  private fun open() {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      Log.e(tag, "Tidak ada izin kamera")
      return
    }
    val mgr = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    try {
      val want = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
      val id = mgr.cameraIdList.firstOrNull { mgr.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == want }
        ?: mgr.cameraIdList.firstOrNull() ?: return
      val ch = mgr.getCameraCharacteristics(id)
      val map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return
      sensor = ch.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
      val size = chooseSize(map.getOutputSizes(ImageFormat.YUV_420_888))
      val r = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2)
      r.setOnImageAvailableListener({ rd ->
        val img = try { rd.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
        try {
          val rgba = GPUPixel.YUV_420_888toRGBA(img)
          onFrame(rgba, img.width, img.height, sensor, front)
        } catch (e: Exception) {
          Log.e(tag, "Gagal memproses frame", e)
        } finally {
          img.close()
        }
      }, handler)
      reader = r
      if (!lock.tryAcquire(2500, TimeUnit.MILLISECONDS)) throw RuntimeException("Kamera tidak bisa dikunci")
      mgr.openCamera(id, object : CameraDevice.StateCallback() {
        override fun onOpened(cd: CameraDevice) {
          lock.release()
          device = cd
          createSession(cd)
        }
        override fun onDisconnected(cd: CameraDevice) {
          lock.release()
          cd.close()
          device = null
        }
        override fun onError(cd: CameraDevice, error: Int) {
          lock.release()
          cd.close()
          device = null
          Log.e(tag, "Kamera error $error")
        }
      }, handler)
    } catch (e: Exception) {
      Log.e(tag, "Gagal membuka kamera", e)
    }
  }

  // Ukuran terbesar yang tidak melebihi target (landscape: lebar >= tinggi); bila tak ada, ambil yang terkecil
  private fun chooseSize(all: Array<Size>): Size {
    val sorted = all.sortedByDescending { it.width.toLong() * it.height }
    return sorted.firstOrNull { it.width <= targetW && it.height <= targetH } ?: sorted.last()
  }

  private fun createSession(cd: CameraDevice) {
    val r = reader ?: return
    try {
      val b = cd.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
      b.addTarget(r.surface)
      builder = b
      @Suppress("DEPRECATION")
      cd.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(s: CameraCaptureSession) {
          if (device == null) return
          session = s
          try {
            b.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            b.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
            s.setRepeatingRequest(b.build(), null, handler)
          } catch (e: Exception) {
            Log.e(tag, "Gagal memulai pratinjau", e)
          }
        }
        override fun onConfigureFailed(s: CameraCaptureSession) {
          Log.e(tag, "Konfigurasi sesi kamera gagal")
        }
      }, handler)
    } catch (e: Exception) {
      Log.e(tag, "Gagal membuat sesi kamera", e)
    }
  }

  private fun close() {
    try {
      lock.acquire()
      session?.close(); session = null
      device?.close(); device = null
      reader?.close(); reader = null
      builder = null
    } catch (_: InterruptedException) {
    } finally {
      lock.release()
    }
  }
}
