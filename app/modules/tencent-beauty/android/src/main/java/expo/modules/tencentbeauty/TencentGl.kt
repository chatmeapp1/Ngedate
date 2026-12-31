package expo.modules.tencentbeauty

import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Pipeline OpenGL satu thread untuk Tencent Effect:
 *   I420 (kamera) -> [pass 1: putar sesuai sensor + YUV->RGBA] -> tekstur tegak -> SDK Tencent (process) -> [pass 2: balik vertikal] -> glReadPixels RGBA.
 * Semua pemanggilan GL (termasuk XmagicApi) berjalan di thread "TencentBeautyGL" dengan konteks EGL pbuffer sendiri.
 */
class TencentGl {
  private val tag = "TencentGl"
  private var thread: HandlerThread? = null
  var handler: Handler? = null
    private set

  private var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
  private var context: EGLContext = EGL14.EGL_NO_CONTEXT
  private var surface: EGLSurface = EGL14.EGL_NO_SURFACE

  private var progYuv = 0
  private var progCopy = 0
  private val texYuv = IntArray(3)
  private var texIn = 0
  private var fboIn = 0
  private var texOut = 0
  private var fboOut = 0
  private var curW = 0
  private var curH = 0
  private var yuvW = 0
  private var yuvH = 0
  private var readBuf: ByteBuffer? = null
  private val quad: FloatBuffer = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().also {
    it.put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)); it.position(0)
  }

  /** Mulai thread dan konteks EGL. Mengembalikan '' bila berhasil, selain itu pesan kesalahan. */
  fun start(): String {
    val t = HandlerThread("TencentBeautyGL")
    t.start()
    thread = t
    handler = Handler(t.looper)
    var err = ""
    val latch = CountDownLatch(1)
    handler!!.post {
      try {
        initEgl()
        progYuv = program(VERT, FRAG_YUV)
        progCopy = program(VERT, FRAG_COPY)
        GLES20.glGenTextures(3, texYuv, 0)
        for (i in 0..2) {
          GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texYuv[i])
          GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
          GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
          GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
          GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        }
      } catch (e: Throwable) {
        err = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(tag, "init GL gagal", e)
      } finally {
        latch.countDown()
      }
    }
    if (!latch.await(4, TimeUnit.SECONDS)) return "GL timeout"
    return err
  }

  /** Jalankan blok di thread GL dan tunggu selesai (maks timeoutMs). */
  fun <T> call(timeoutMs: Long = 4000, block: () -> T): T? {
    val h = handler ?: return null
    var out: T? = null
    val latch = CountDownLatch(1)
    h.post {
      try { out = block() } catch (e: Throwable) { Log.e(tag, "call gagal", e) } finally { latch.countDown() }
    }
    return if (latch.await(timeoutMs, TimeUnit.MILLISECONDS)) out else null
  }

  fun post(r: Runnable) { handler?.post(r) }

  /** Lepaskan semua sumber daya GL (aman dipanggil dari thread mana pun; menunggu sampai selesai). */
  fun release() {
    val h = handler
    val t = thread
    if (h != null) {
      val latch = CountDownLatch(1)
      h.post {
        try {
          if (texYuv[0] != 0) GLES20.glDeleteTextures(3, texYuv, 0)
          if (texIn != 0) GLES20.glDeleteTextures(1, intArrayOf(texIn), 0)
          if (texOut != 0) GLES20.glDeleteTextures(1, intArrayOf(texOut), 0)
          if (fboIn != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(fboIn), 0)
          if (fboOut != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(fboOut), 0)
          if (progYuv != 0) GLES20.glDeleteProgram(progYuv)
          if (progCopy != 0) GLES20.glDeleteProgram(progCopy)
        } catch (_: Throwable) {}
        try { releaseEgl() } catch (_: Throwable) {}
        latch.countDown()
      }
      latch.await(3, TimeUnit.SECONDS)
    }
    t?.quitSafely()
    try { t?.join(2000) } catch (_: InterruptedException) {}
    thread = null
    handler = null
    texYuv.fill(0); texIn = 0; fboIn = 0; texOut = 0; fboOut = 0; progYuv = 0; progCopy = 0
    curW = 0; curH = 0; yuvW = 0; yuvH = 0
  }

  /**
   * Pass 1 (thread GL): unggah I420 dan hasilkan tekstur RGBA tegak (sudah diputar sesuai sensor).
   * Mengembalikan (id tekstur, lebar, tinggi) keluaran.
   */
  /** videoRange = true: Y/UV rentang video BT.601 (16-235, kamera WebRTC/LiveKit); false = rentang penuh (Camera2 milik modul). */
  fun renderInput(y: ByteBuffer, u: ByteBuffer, v: ByteBuffer, w: Int, h: Int, rot: Int, videoRange: Boolean = false): IntArray {
    val ow = if (rot == 90 || rot == 270) h else w
    val oh = if (rot == 90 || rot == 270) w else h
    ensureTargets(ow, oh)
    uploadPlane(0, y, w, h)
    uploadPlane(1, u, w / 2, h / 2)
    uploadPlane(2, v, w / 2, h / 2)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fboIn)
    GLES20.glViewport(0, 0, ow, oh)
    GLES20.glDisable(GLES20.GL_BLEND)
    GLES20.glUseProgram(progYuv)
    for (i in 0..2) {
      GLES20.glActiveTexture(GLES20.GL_TEXTURE0 + i)
      GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texYuv[i])
    }
    GLES20.glUniform1i(GLES20.glGetUniformLocation(progYuv, "tY"), 0)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(progYuv, "tU"), 1)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(progYuv, "tV"), 2)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(progYuv, "uRot"), rot)
    GLES20.glUniform1f(GLES20.glGetUniformLocation(progYuv, "uVideo"), if (videoRange) 1f else 0f)
    drawQuad(progYuv)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    return intArrayOf(texIn, ow, oh)
  }

  /**
   * Pass 2 (thread GL): gambar tekstur hasil SDK ke FBO keluaran (dibalik vertikal agar baris pertama = atas gambar),
   * lalu baca RGBA. Hasil disalin ke [dst] (ukuran w*h*4).
   */
  fun readOutput(tex: Int, w: Int, h: Int, flip: Boolean, mirror: Boolean, dst: ByteArray): Boolean {
    ensureTargets(w, h)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fboOut)
    GLES20.glViewport(0, 0, w, h)
    GLES20.glDisable(GLES20.GL_BLEND)
    GLES20.glUseProgram(progCopy)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, tex)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(progCopy, "tex"), 0)
    GLES20.glUniform1f(GLES20.glGetUniformLocation(progCopy, "uFlip"), if (flip) 1f else 0f)
    GLES20.glUniform1f(GLES20.glGetUniformLocation(progCopy, "uMirror"), if (mirror) 1f else 0f)
    drawQuad(progCopy)
    var b = readBuf
    if (b == null || b.capacity() < w * h * 4) {
      b = ByteBuffer.allocateDirect(w * h * 4).order(ByteOrder.nativeOrder())
      readBuf = b
    }
    b!!.clear()
    GLES20.glReadPixels(0, 0, w, h, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, b)
    val err = GLES20.glGetError()
    if (err != GLES20.GL_NO_ERROR) return false
    b.rewind()
    b.get(dst, 0, w * h * 4)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    return true
  }

  /** Unggah frame RGBA (baris pertama = baris pertama memori) ke tekstur masukan; mengembalikan id tekstur. */
  fun uploadRgba(data: ByteBuffer, w: Int, h: Int): Int {
    ensureTargets(w, h)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texIn)
    GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 4)
    data.position(0)
    GLES20.glTexSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, w, h, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, data)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
    return texIn
  }

  private fun uploadPlane(i: Int, data: ByteBuffer, w: Int, h: Int) {
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0 + i)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texYuv[i])
    GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1)
    data.rewind()
    if (i == 0 && (yuvW != w || yuvH != h)) yuvW = w
    GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_LUMINANCE, w, h, 0, GLES20.GL_LUMINANCE, GLES20.GL_UNSIGNED_BYTE, data)
  }

  private fun ensureTargets(w: Int, h: Int) {
    if (w == curW && h == curH && fboIn != 0) return
    if (texIn != 0) GLES20.glDeleteTextures(1, intArrayOf(texIn), 0)
    if (texOut != 0) GLES20.glDeleteTextures(1, intArrayOf(texOut), 0)
    if (fboIn != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(fboIn), 0)
    if (fboOut != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(fboOut), 0)
    val t = IntArray(2)
    GLES20.glGenTextures(2, t, 0)
    texIn = t[0]; texOut = t[1]
    for (id in t) {
      GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id)
      GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    }
    val f = IntArray(2)
    GLES20.glGenFramebuffers(2, f, 0)
    fboIn = f[0]; fboOut = f[1]
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fboIn)
    GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, texIn, 0)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fboOut)
    GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, texOut, 0)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    curW = w; curH = h
  }

  private fun drawQuad(prog: Int) {
    val loc = GLES20.glGetAttribLocation(prog, "aPos")
    GLES20.glEnableVertexAttribArray(loc)
    quad.position(0)
    GLES20.glVertexAttribPointer(loc, 2, GLES20.GL_FLOAT, false, 0, quad)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glDisableVertexAttribArray(loc)
  }

  private fun initEgl() {
    display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    val ver = IntArray(2)
    if (!EGL14.eglInitialize(display, ver, 0, ver, 1)) throw RuntimeException("eglInitialize gagal")
    val cfgAttr = intArrayOf(
      EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, 0x40, // EGL_OPENGL_ES3_BIT_KHR
      EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
      EGL14.EGL_NONE,
    )
    val cfgs = arrayOfNulls<EGLConfig>(1)
    val n = IntArray(1)
    var es3 = true
    if (!EGL14.eglChooseConfig(display, cfgAttr, 0, cfgs, 0, 1, n, 0) || n[0] == 0) {
      // cadangan: ES2
      cfgAttr[9] = EGL14.EGL_OPENGL_ES2_BIT
      es3 = false
      if (!EGL14.eglChooseConfig(display, cfgAttr, 0, cfgs, 0, 1, n, 0) || n[0] == 0) throw RuntimeException("eglChooseConfig gagal")
    }
    val ctxAttr = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, if (es3) 3 else 2, EGL14.EGL_NONE)
    context = EGL14.eglCreateContext(display, cfgs[0], EGL14.EGL_NO_CONTEXT, ctxAttr, 0)
    if (context == EGL14.EGL_NO_CONTEXT) throw RuntimeException("eglCreateContext gagal")
    val sAttr = intArrayOf(EGL14.EGL_WIDTH, 16, EGL14.EGL_HEIGHT, 16, EGL14.EGL_NONE)
    surface = EGL14.eglCreatePbufferSurface(display, cfgs[0], sAttr, 0)
    if (surface == EGL14.EGL_NO_SURFACE) throw RuntimeException("eglCreatePbufferSurface gagal")
    if (!EGL14.eglMakeCurrent(display, surface, surface, context)) throw RuntimeException("eglMakeCurrent gagal")
  }

  private fun releaseEgl() {
    if (display != EGL14.EGL_NO_DISPLAY) {
      EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
      if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
      if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
      EGL14.eglTerminate(display)
    }
    display = EGL14.EGL_NO_DISPLAY; context = EGL14.EGL_NO_CONTEXT; surface = EGL14.EGL_NO_SURFACE
  }

  private fun program(vs: String, fs: String): Int {
    val v = shader(GLES20.GL_VERTEX_SHADER, vs)
    val f = shader(GLES20.GL_FRAGMENT_SHADER, fs)
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, v)
    GLES20.glAttachShader(p, f)
    GLES20.glLinkProgram(p)
    val ok = IntArray(1)
    GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
    if (ok[0] == 0) throw RuntimeException("link shader gagal: " + GLES20.glGetProgramInfoLog(p))
    GLES20.glDeleteShader(v)
    GLES20.glDeleteShader(f)
    return p
  }

  private fun shader(type: Int, src: String): Int {
    val s = GLES20.glCreateShader(type)
    GLES20.glShaderSource(s, src)
    GLES20.glCompileShader(s)
    val ok = IntArray(1)
    GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0)
    if (ok[0] == 0) throw RuntimeException("compile shader gagal: " + GLES20.glGetShaderInfoLog(s))
    return s
  }

  companion object {
    private const val VERT = """
attribute vec2 aPos;
varying vec2 vUv;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); vUv = aPos * 0.5 + 0.5; }
"""
    // vUv.y = 1 di bagian ATAS gambar tegak. Koordinat sumber (sx, sy): sy = 0 di baris pertama (atas) gambar mentah kamera.
    private const val FRAG_YUV = """
precision mediump float;
varying vec2 vUv;
uniform sampler2D tY;
uniform sampler2D tU;
uniform sampler2D tV;
uniform int uRot;
uniform float uVideo;
void main() {
  float u = vUv.x;
  float vt = 1.0 - vUv.y;
  vec2 s;
  if (uRot == 90) s = vec2(vt, 1.0 - u);
  else if (uRot == 180) s = vec2(1.0 - u, 1.0 - vt);
  else if (uRot == 270) s = vec2(1.0 - vt, u);
  else s = vec2(u, vt);
  float y = texture2D(tY, s).r;
  float cb = texture2D(tU, s).r - 0.5;
  float cr = texture2D(tV, s).r - 0.5;
  // Rentang video (16-235 / 16-240): renggangkan ke rentang penuh supaya hitam = hitam, putih = putih
  y = mix(y, (y - 0.0627451) * 1.164384, uVideo);
  cb = mix(cb, cb * 1.138393, uVideo);
  cr = mix(cr, cr * 1.138393, uVideo);
  float r = y + 1.402 * cr;
  float g = y - 0.344136 * cb - 0.714136 * cr;
  float b = y + 1.772 * cb;
  gl_FragColor = vec4(clamp(vec3(r, g, b), 0.0, 1.0), 1.0);
}
"""
    private const val FRAG_COPY = """
precision mediump float;
varying vec2 vUv;
uniform sampler2D tex;
uniform float uFlip;
uniform float uMirror;
void main() {
  float x = mix(vUv.x, 1.0 - vUv.x, uMirror);
  float y = mix(1.0 - vUv.y, vUv.y, uFlip);
  gl_FragColor = vec4(texture2D(tex, vec2(x, y)).rgb, 1.0);
}
"""
  }
}
