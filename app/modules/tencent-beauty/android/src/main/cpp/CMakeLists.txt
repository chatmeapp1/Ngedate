cmake_minimum_required(VERSION 3.22.1)
project(amora_tencent)
# Filter video Agora (extension resmi): Agora memegang kamera, frame diproses Tencent di tengah jalur video.
# Header Agora (AgoraRtcKit, versi 4.6.4) diunduh CI dari repo publik AgoraIO/API-Examples, tidak disimpan di repo.
add_library(amora_tencent SHARED amora_tencent.cpp)
target_include_directories(amora_tencent PRIVATE ${PROJECT_SOURCE_DIR} ${PROJECT_SOURCE_DIR}/AgoraRtcKit)
set_target_properties(amora_tencent PROPERTIES CXX_STANDARD 14)
find_library(log-lib log)
target_link_libraries(amora_tencent ${log-lib} dl)
