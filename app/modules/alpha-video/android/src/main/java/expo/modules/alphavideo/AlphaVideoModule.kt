package expo.modules.alphavideo

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Pemutar video gift alpha dua sisi (warna + mask hitam-putih 50:50), digabung di GPU jadi transparan murni. */
class AlphaVideoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AlphaVideo")

    Function("isAvailable") { true }

    View(AlphaVideoView::class) {
      Events("onReady", "onEnd", "onError")
      Prop("source") { v: AlphaVideoView, s: String? -> v.source = s }
      // half = warna kiri, mask kanan; half-r = mask kiri, warna kanan
      Prop("layout") { v: AlphaVideoView, l: String? -> v.maskLeft = l == "half-r" }
      Prop("muted") { v: AlphaVideoView, m: Boolean? -> v.setMuted(m == true) }
      OnViewDidUpdateProps { v: AlphaVideoView -> v.maybeStart() }
      OnViewDestroys { v: AlphaVideoView -> v.release() }
    }
  }
}
