// Filter video Agora (extension) untuk Amora: Agora memegang kamera dan meminjamkan tiap frame (RGBA) ke filter ini.
// Frame diserahkan ke Kotlin (TencentFilterBridge.onFrame) yang memprosesnya dengan Tencent Effect lalu menulis
// hasilnya kembali ke buffer yang sama. Tidak ada pengiriman frame dari luar, jadi tidak ada buffer yang bisa
// dibaca Agora setelah dibebaskan.
//
// Fungsi registrasi extension diambil dari libagora-rtc-sdk.so dengan dlsym (tanpa link langsung).
#include <jni.h>
#include <dlfcn.h>
#include <pthread.h>
#include <atomic>
#include <android/log.h>

#include "AgoraRtcKit/NGIAgoraExtensionProvider.h"
#include "AgoraRtcKit/NGIAgoraMediaNode.h"
#include "AgoraRtcKit/AgoraExtensions.h"
#include "AgoraRtcKit/AgoraRefCountedObject.h"
#include "AgoraRtcKit/AgoraRefPtr.h"
#include "AgoraRtcKit/AgoraExtensionVersion.h"
#include "AgoraRtcKit/NGIAgoraExtensionControl.h"
#include "AgoraRtcKit/NGIAgoraVideoFrame.h"

#define TAG "AmoraTencentExt"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)

using namespace agora;
using namespace agora::rtc;

static const char* PROVIDER = "AmoraTencent";
static const char* FILTER = "TencentBeauty";

static JavaVM* g_vm = nullptr;
static jclass g_cls = nullptr;
static jmethodID g_onFrame = nullptr;
static pthread_key_t g_key;
static std::atomic<long> g_frames(0);
static std::atomic<long> g_done(0);
static std::atomic<int> g_lastFormat(-1);
static std::atomic<int> g_started(0);
static std::atomic<int> g_swap(-1);

static void detachThread(void*) { if (g_vm) g_vm->DetachCurrentThread(); }

static JNIEnv* env() {
  if (!g_vm) return nullptr;
  JNIEnv* e = nullptr;
  if (g_vm->GetEnv(reinterpret_cast<void**>(&e), JNI_VERSION_1_6) == JNI_OK) return e;
  if (g_vm->AttachCurrentThread(&e, nullptr) != JNI_OK) return nullptr;
  pthread_setspecific(g_key, e);  // lepas otomatis saat thread Agora selesai
  return e;
}

class TencentFilter : public IExtensionVideoFilter {
 public:
  void getProcessMode(ProcessMode& mode, bool& independent_thread) override {
    mode = kSync;
    independent_thread = false;
  }
  int start(agora_refptr<Control> control) override { g_started = 1; return 0; }
  int stop() override { g_started = 0; return 0; }
  void getVideoFormatWanted(VideoFrameData::Type& type, RawPixelBuffer::Format& format) override {
    type = VideoFrameData::Type::kRawPixels;
    // kRGBA terbukti diterima Agora (kABGR ditolak, kode -3). Urutan byte dideteksi per frame di adaptVideoFrame.
    format = RawPixelBuffer::Format::kRGBA;
  }
  ProcessResult adaptVideoFrame(agora_refptr<IVideoFrame> in, agora_refptr<IVideoFrame>& out) override {
    out = in;
    if (!in) return kBypass;
    g_frames++;
    VideoFrameData d;
    if (in->getVideoFrameData(d) != 0) return kBypass;
    g_lastFormat = (int)d.pixels.format;
    if (d.type != VideoFrameData::Type::kRawPixels) return kBypass;
    if (d.pixels.format != RawPixelBuffer::Format::kRGBA && d.pixels.format != RawPixelBuffer::Format::kABGR) return kBypass;
    if (!d.pixels.data || d.width <= 0 || d.height <= 0 || d.pixels.size < d.width * d.height * 4) return kBypass;
    JNIEnv* e = env();
    if (!e || !g_cls || !g_onFrame) return kBypass;
    uint32_t* px = reinterpret_cast<uint32_t*>(d.pixels.data);
    const long np = (long)d.width * d.height;
    // Cari posisi alpha (byte yang selalu 255) dari sampel piksel: di depan = memori A,B,G,R (penamaan libyuv),
    // di belakang = memori R,G,B,A. OpenGL/Tencent butuh R,G,B,A.
    int a0 = 0, a3 = 0, n = 0;
    for (long i = 0; i < np; i += np / 64 + 1) {
      const uint8_t* q = d.pixels.data + i * 4;
      if (q[0] >= 250) a0++;
      if (q[3] >= 250) a3++;
      n++;
    }
    const bool swap = a0 == n && a3 < n;
    g_swap = swap ? 1 : 0;
    if (swap) { for (long i = 0; i < np; i++) px[i] = __builtin_bswap32(px[i]); }
    for (long i = 0; i < np; i++) d.pixels.data[i * 4 + 3] = 255;
    jobject buf = e->NewDirectByteBuffer(d.pixels.data, (jlong)d.width * d.height * 4);
    if (!buf) { e->ExceptionClear(); return kBypass; }
    jboolean ok = e->CallStaticBooleanMethod(g_cls, g_onFrame, buf, d.width, d.height, d.rotation);
    if (e->ExceptionCheck()) { e->ExceptionClear(); ok = JNI_FALSE; }
    e->DeleteLocalRef(buf);
    // Kembalikan ke urutan memori yang diminta Agora
    if (swap) { for (long i = 0; i < np; i++) px[i] = __builtin_bswap32(px[i]); }
    if (ok) g_done++;
    return kSuccess;
  }
  void setEnabled(bool enable) override {}
  bool isEnabled() override { return true; }
};

class TencentProvider : public IExtensionProvider {
 public:
  void enumerateExtensions(ExtensionMetaInfo* list, int& count) override {
    count = 1;
    ExtensionMetaInfo i;
    i.type = EXTENSION_TYPE::VIDEO_PRE_PROCESSING_FILTER;
    i.extension_name = FILTER;
    list[0] = i;
  }
  agora_refptr<IExtensionVideoFilter> createVideoFilter(const char* name) override {
    return new RefCountedObject<TencentFilter>();
  }
};

typedef IExtensionControl* (*get_ctl_t)();
typedef void (*declare_ver_t)(const char*, const ExtensionVersion&);
typedef void (*entry_func_t)(void);
typedef void (*reg_entry_t)(const char*, entry_func_t);

static get_ctl_t g_getCtl = nullptr;
static declare_ver_t g_declare = nullptr;
static reg_entry_t g_regEntry = nullptr;
static std::atomic<int> g_regState(0);  // 0 belum, 1 entri didaftarkan, 2 provider didaftarkan langsung

static bool loadAgora() {
  if (g_getCtl && g_declare && g_regEntry) return true;
  void* h = dlopen("libagora-rtc-sdk.so", RTLD_NOW | RTLD_NOLOAD);
  if (!h) h = dlopen("libagora-rtc-sdk.so", RTLD_NOW);
  if (!h) return false;
  g_getCtl = (get_ctl_t)dlsym(h, "getAgoraExtensionControl");
  g_declare = (declare_ver_t)dlsym(h, "declareProviderVersion");
  g_regEntry = (reg_entry_t)dlsym(h, "registerProviderEntry");
  return g_getCtl && g_declare && g_regEntry;
}

static void registerToAgora() {
  IExtensionControl* control = g_getCtl ? g_getCtl() : nullptr;
  ExtensionVersion v = ExtensionInterfaceVersion<IExtensionProvider>::Version();
  if (g_declare) g_declare(PROVIDER, v);
  if (control) {
    control->registerProvider(PROVIDER, new RefCountedObject<TencentProvider>());
    g_regState = 2;
  }
}

// Dipanggil Agora saat library dimuat lewat loadExtensionProvider (alur resmi), bila libagora sudah ada.
__attribute__((constructor, used)) static void amora_provider_entry() {
  if (loadAgora()) { g_regEntry(PROVIDER, registerToAgora); g_regState = 1; }
}

extern "C" JNIEXPORT jint JNI_OnLoad(JavaVM* vm, void*) {
  g_vm = vm;
  pthread_key_create(&g_key, detachThread);
  JNIEnv* e = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&e), JNI_VERSION_1_6) != JNI_OK) return JNI_VERSION_1_6;
  jclass c = e->FindClass("expo/modules/tencentbeauty/TencentFilterBridge");
  if (c) {
    g_cls = (jclass)e->NewGlobalRef(c);
    g_onFrame = e->GetStaticMethodID(c, "onFrame", "(Ljava/nio/ByteBuffer;III)Z");
  }
  if (e->ExceptionCheck()) e->ExceptionClear();
  return JNI_VERSION_1_6;
}

// Daftarkan entri provider (bila konstruktor belum bisa karena libagora belum dimuat)
extern "C" JNIEXPORT jint JNICALL
Java_expo_modules_tencentbeauty_TencentFilterBridge_nativeRegister(JNIEnv*, jclass) {
  if (!loadAgora()) return -1;
  if (g_regState == 0) { g_regEntry(PROVIDER, registerToAgora); g_regState = 1; }
  return g_regState;
}

// Cadangan: daftarkan provider langsung ke kontrol extension Agora
extern "C" JNIEXPORT jint JNICALL
Java_expo_modules_tencentbeauty_TencentFilterBridge_nativeRegisterDirect(JNIEnv*, jclass) {
  if (!loadAgora()) return -1;
  if (g_regState != 2) registerToAgora();
  return g_regState;
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_tencentbeauty_TencentFilterBridge_nativeStats(JNIEnv* e, jclass) {
  char s[160];
  snprintf(s, sizeof(s), "ext reg=%d jalan=%d frame=%ld diproses=%ld format=%d tukar=%d",
           g_regState.load(), g_started.load(), g_frames.load(), g_done.load(), g_lastFormat.load(), g_swap.load());
  return e->NewStringUTF(s);
}
