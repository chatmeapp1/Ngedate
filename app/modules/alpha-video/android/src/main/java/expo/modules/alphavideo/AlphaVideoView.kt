package expo.modules.alphavideo

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.net.Uri
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import android.view.TextureView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * Video dua sisi (warna + mask) diputar MediaPlayer ke tekstur OES, lalu digambar ke TextureView tembus pandang:
 * warna dari satu belahan, alpha dari belahan lain (premultiplied). Ukuran = pas lebar layar, rata tengah (bagian kosong atas/bawah tetap tembus pandang).
 */
class AlphaVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext), TextureView.SurfaceTextureListener {
  private val onReady by EventDispatcher()
  private val onEnd by EventDispatcher()
  private val onError by EventDispatcher()

  var source: String? = null
  // kotak warna dan mask dalam pecahan ukuran video [x, y, w, h], y dari atas
  @Volatile private var colorRect = floatArrayOf(0f, 0f, 0.5f, 1f)
  @Volatile private var maskRect = floatArrayOf(0.5f, 0f, 0.5f, 1f)

  fun setLayout(l: String?) {
    when {
      l == "half-r" -> { colorRect = floatArrayOf(0.5f, 0f, 0.5f, 1f); maskRect = floatArrayOf(0f, 0f, 0.5f, 1f) }
      l != null && l.startsWith("vap:") -> {
        val n = l.removePrefix("vap:").split(",").mapNotNull { it.trim().toFloatOrNull() }
        if (n.size == 8 && n.all { it in 0f..1f } && n[2] > 0f && n[3] > 0f && n[6] > 0f && n[7] > 0f) {
          colorRect = floatArrayOf(n[0], n[1], n[2], n[3]); maskRect = floatArrayOf(n[4], n[5], n[6], n[7])
        }
      }
      else -> { colorRect = floatArrayOf(0f, 0f, 0.5f, 1f); maskRect = floatArrayOf(0.5f, 0f, 0.5f, 1f) }
    }
  }
  private var muted = false

  private val texView = TextureView(context).also {
    it.isOpaque = false
    it.surfaceTextureListener = this
    addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  private var thread: HandlerThread? = null
  private var gl: Handler? = null
  private var outST: SurfaceTexture? = null
  private var outW = 0
  private var outH = 0
  private var started = false
  @Volatile private var released = false

  private var player: MediaPlayer? = null
  private var vidW = 0
  private var vidH = 0

  // EGL (hanya disentuh di thread gl)
  private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
  private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
  private var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE
  private var program = 0
  private var oesTex = 0
  private var videoST: SurfaceTexture? = null
  private var videoSurface: Surface? = null
  private val texMatrix = FloatArray(16)
  private val quad: FloatBuffer = ByteBuffer.allocateDirect(16 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
    // x, y, u, v
    put(floatArrayOf(-1f, -1f, 0f, 0f, 1f, -1f, 1f, 0f, -1f, 1f, 0f, 1f, 1f, 1f, 1f, 1f)); position(0)
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    texView.measure(MeasureSpec.makeMeasureSpec(r - l, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(b - t, MeasureSpec.EXACTLY))
    texView.layout(0, 0, r - l, b - t)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    texView.measure(
      MeasureSpec.makeMeasureSpec(measuredWidth, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(measuredHeight, MeasureSpec.EXACTLY),
    )
  }

  fun setMuted(m: Boolean) {
    muted = m
    try { player?.setVolume(if (m) 0f else 1f, if (m) 0f else 1f) } catch (_: Throwable) {}
  }

  override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) {
    outST = st; outW = w; outH = h
    maybeStart()
  }

  override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) {
    outW = w; outH = h
    gl?.post { draw(false) }
  }

  override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
    release()
    return true
  }

  override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}

  fun maybeStart() {
    if (started || released) return
    val src = source ?: return
    val st = outST ?: return
    started = true
    val t = HandlerThread("AlphaVideo").also { it.start() }
    thread = t
    val h = Handler(t.looper)
    gl = h
    h.post {
      try {
        setupGl(st)
        startPlayer(src)
      } catch (e: Throwable) {
        fail("gl: ${e.message}")
      }
    }
  }

  private fun fail(msg: String) {
    if (released) return
    post { onError(mapOf("message" to msg)) }
  }

  private fun startPlayer(src: String) {
    val mp = MediaPlayer()
    player = mp
    mp.setSurface(videoSurface)
    mp.setVolume(if (muted) 0f else 1f, if (muted) 0f else 1f)
    mp.setOnVideoSizeChangedListener { _, w, h -> vidW = w; vidH = h }
    mp.setOnPreparedListener {
      vidW = it.videoWidth; vidH = it.videoHeight
      it.start()
      val dur = it.duration
      val w = it.videoWidth
      val h = it.videoHeight
      post { if (!released) onReady(mapOf("duration" to dur / 1000.0, "width" to w, "height" to h)) }
    }
    mp.setOnCompletionListener { post { if (!released) onEnd(mapOf<String, Any>()) } }
    mp.setOnErrorListener { _, what, extra -> fail("player $what/$extra"); true }
    if (src.startsWith("/")) mp.setDataSource(src) else mp.setDataSource(context, Uri.parse(src))
    mp.prepareAsync()
  }

  private fun setupGl(st: SurfaceTexture) {
    eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    val ver = IntArray(2)
    EGL14.eglInitialize(eglDisplay, ver, 0, ver, 1)
    val attrs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_NONE,
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val n = IntArray(1)
    EGL14.eglChooseConfig(eglDisplay, attrs, 0, configs, 0, 1, n, 0)
    if (n[0] < 1) throw IllegalStateException("tidak ada EGL config RGBA")
    eglContext = EGL14.eglCreateContext(eglDisplay, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
    eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, configs[0], st, intArrayOf(EGL14.EGL_NONE), 0)
    if (!EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) throw IllegalStateException("eglMakeCurrent gagal")

    program = buildProgram(VS, FS)
    val tex = IntArray(1)
    GLES20.glGenTextures(1, tex, 0)
    oesTex = tex[0]
    GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTex)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    val vst = SurfaceTexture(oesTex)
    vst.setOnFrameAvailableListener({ draw(true) }, gl)
    videoST = vst
    videoSurface = Surface(vst)
    draw(false) // mulai benar-benar bening
  }

  private fun draw(newFrame: Boolean) {
    if (released || eglSurface == EGL14.EGL_NO_SURFACE) return
    try {
      if (newFrame) {
        videoST?.updateTexImage()
        videoST?.getTransformMatrix(texMatrix)
      }
      GLES20.glViewport(0, 0, outW, outH)
      GLES20.glClearColor(0f, 0f, 0f, 0f)
      GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
      if (vidW > 0 && vidH > 0 && outW > 0 && outH > 0) {
        GLES20.glUseProgram(program)
        // pas lebar layar: seluruh lebar video terlihat, rata tengah vertikal (video persegi tidak diperbesar/terpotong)
        val c = colorRect
        val m = maskRect
        val va = (vidW * c[2]) / (vidH * c[3])
        val wa = outW.toFloat() / outH
        val sx = 1f
        val sy = wa / va
        GLES20.glUniform2f(GLES20.glGetUniformLocation(program, "uScale"), sx, sy)
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "uTex"), 1, false, texMatrix, 0)
        GLES20.glUniform4f(GLES20.glGetUniformLocation(program, "uColor"), c[0], c[1], c[2], c[3])
        GLES20.glUniform4f(GLES20.glGetUniformLocation(program, "uMask"), m[0], m[1], m[2], m[3])
        // setengah piksel ke dalam supaya tepi kotak sebelah tidak ikut tercampur
        GLES20.glUniform2f(GLES20.glGetUniformLocation(program, "uPad"), 1f / vidW, 1f / vidH)
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTex)
        GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "sTex"), 0)
        val aPos = GLES20.glGetAttribLocation(program, "aPos")
        val aUv = GLES20.glGetAttribLocation(program, "aUv")
        quad.position(0)
        GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 16, quad)
        GLES20.glEnableVertexAttribArray(aPos)
        quad.position(2)
        GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 16, quad)
        GLES20.glEnableVertexAttribArray(aUv)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
      }
      EGL14.eglSwapBuffers(eglDisplay, eglSurface)
    } catch (_: Throwable) {
      /* frame dilewati */
    }
  }

  fun release() {
    if (released) return
    released = true
    val h = gl
    val t = thread
    gl = null
    thread = null
    val mp = player
    player = null
    val work = Runnable {
      try { mp?.stop() } catch (_: Throwable) {}
      try { mp?.release() } catch (_: Throwable) {}
      try { videoSurface?.release() } catch (_: Throwable) {}
      try { videoST?.release() } catch (_: Throwable) {}
      try {
        if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
          EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
          if (eglSurface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(eglDisplay, eglSurface)
          if (eglContext != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(eglDisplay, eglContext)
          EGL14.eglTerminate(eglDisplay)
        }
      } catch (_: Throwable) {}
      eglSurface = EGL14.EGL_NO_SURFACE
      eglContext = EGL14.EGL_NO_CONTEXT
      eglDisplay = EGL14.EGL_NO_DISPLAY
      t?.quitSafely()
    }
    if (h != null) h.post(work) else work.run()
  }

  private fun buildProgram(vs: String, fs: String): Int {
    fun shader(type: Int, src: String): Int {
      val s = GLES20.glCreateShader(type)
      GLES20.glShaderSource(s, src)
      GLES20.glCompileShader(s)
      val ok = IntArray(1)
      GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0)
      if (ok[0] == 0) throw IllegalStateException("shader: " + GLES20.glGetShaderInfoLog(s))
      return s
    }
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, vs))
    GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, fs))
    GLES20.glLinkProgram(p)
    val ok = IntArray(1)
    GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
    if (ok[0] == 0) throw IllegalStateException("link: " + GLES20.glGetProgramInfoLog(p))
    return p
  }

  companion object {
    private const val VS = """
      attribute vec2 aPos;
      attribute vec2 aUv;
      uniform vec2 uScale;
      varying vec2 vUv;
      void main() {
        gl_Position = vec4(aPos * uScale, 0.0, 1.0);
        vUv = aUv;
      }
    """
    private const val FS = """
      #extension GL_OES_EGL_image_external : require
      precision mediump float;
      uniform samplerExternalOES sTex;
      uniform mat4 uTex;
      uniform vec4 uColor;
      uniform vec4 uMask;
      uniform vec2 uPad;
      varying vec2 vUv;
      // vUv (0..1, y=1 di atas) -> koordinat tekstur di dalam kotak r (koordinat gambar, y dari atas)
      vec2 inRect(vec4 r) {
        vec2 p = vec2(r.x + vUv.x * r.z, r.y + (1.0 - vUv.y) * r.w);
        p = clamp(p, r.xy + uPad, r.xy + r.zw - uPad);
        return (uTex * vec4(p.x, 1.0 - p.y, 0.0, 1.0)).xy;
      }
      void main() {
        vec2 cUv = inRect(uColor);
        vec2 mUv = inRect(uMask);
        vec3 rgb = texture2D(sTex, cUv).rgb;
        float a = clamp((texture2D(sTex, mUv).g - 0.02) / 0.96, 0.0, 1.0);
        gl_FragColor = vec4(rgb * a, a);
      }
    """
  }
}
