package expo.modules.tencentbeauty

import io.livekit.reactnative.webrtc.videoEffects.ProcessorProvider
import io.livekit.reactnative.webrtc.videoEffects.VideoFrameProcessor
import io.livekit.reactnative.webrtc.videoEffects.VideoFrameProcessorFactoryInterface
import livekit.org.webrtc.SurfaceTextureHelper
import livekit.org.webrtc.VideoFrame

/**
 * Jembatan ke efek video LiveKit (@livekit/react-native-webrtc). Kamera dipegang LiveKit; tiap frame dikirim ke
 * [handler] (di thread kamera WebRTC) dan hasil beauty dikembalikan sebagai frame baru. null = kirim frame asli.
 * JS memasang efek lewat mediaStreamTrack._setVideoEffect(NAME).
 */
object TencentLiveKit {
  const val NAME = "amora_tencent"

  @Volatile var handler: ((VideoFrame) -> VideoFrame?)? = null
  @Volatile var registered = false

  fun register() {
    if (registered) return
    ProcessorProvider.addProcessor(NAME, object : VideoFrameProcessorFactoryInterface {
      override fun build(): VideoFrameProcessor = object : VideoFrameProcessor {
        override fun process(frame: VideoFrame, textureHelper: SurfaceTextureHelper?): VideoFrame? =
          try { handler?.invoke(frame) } catch (_: Throwable) { null }
      }
    })
    registered = true
  }
}
