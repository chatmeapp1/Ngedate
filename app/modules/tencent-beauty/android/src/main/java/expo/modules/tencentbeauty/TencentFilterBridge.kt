package expo.modules.tencentbeauty

import java.nio.ByteBuffer

/**
 * Jembatan ke filter video Agora (libamora_tencent.so). Agora memanggil [onFrame] di thread videonya untuk tiap
 * frame kamera (RGBA); hasil beauty ditulis kembali ke buffer yang sama sebelum fungsi kembali.
 */
object TencentFilterBridge {
  const val PROVIDER = "AmoraTencent"
  const val FILTER = "TencentBeauty"

  @Volatile var handler: ((ByteBuffer, Int, Int, Int) -> Boolean)? = null
  @Volatile var loaded = false
  @Volatile var loadError = ""

  @JvmStatic
  fun onFrame(buf: ByteBuffer, w: Int, h: Int, rot: Int): Boolean =
    try { handler?.invoke(buf, w, h, rot) ?: false } catch (_: Throwable) { false }

  fun load(): Boolean {
    if (loaded) return true
    try {
      System.loadLibrary("amora_tencent")
      loaded = true
    } catch (e: Throwable) {
      loadError = "${e.javaClass.simpleName}: ${e.message}"
    }
    return loaded
  }

  @JvmStatic external fun nativeRegister(): Int
  @JvmStatic external fun nativeRegisterDirect(): Int
  @JvmStatic external fun nativeStats(): String
}
