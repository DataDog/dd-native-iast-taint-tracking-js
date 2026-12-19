/**
* Unless explicitly stated otherwise all files in this repository are licensed under the Apache-2.0 License.
* This product includes software developed at Datadog (https://www.datadoghq.com/). Copyright 2022 Datadog, Inc.
**/
#include <cstdint>
#include <memory>
#include <new>
#include "string_resource.h"

namespace iast {
namespace tainted {

namespace {

inline void WriteUtf16(v8::Isolate* isolate, v8::Local<v8::String> str,
                       uint16_t* buffer, int length) {
#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 4)
    str->WriteV2(isolate, 0, static_cast<uint32_t>(length), buffer);
#else
    str->Write(isolate, buffer, 0, length, v8::String::NO_NULL_TERMINATION);
#endif
}

inline void WriteOneByte(v8::Isolate* isolate, v8::Local<v8::String> str,
                         uint8_t* buffer, int length) {
#if V8_MAJOR_VERSION > 13 || (V8_MAJOR_VERSION == 13 && V8_MINOR_VERSION >= 4)
    str->WriteOneByteV2(isolate, 0, static_cast<uint32_t>(length), buffer);
#else
    str->WriteOneByte(isolate, buffer, 0, length, v8::String::NO_NULL_TERMINATION);
#endif
}

template <typename Base, typename CharT>
class ExternalResource final : public Base {
 public:
    static ExternalResource* Create(size_t length) {
        void* mem = ::operator new(sizeof(ExternalResource) + length * sizeof(CharT));
        return new (mem) ExternalResource(length);
    }

    void Dispose() override {
        this->~ExternalResource();
        ::operator delete(this);
    }

    CharT* writable_data() {
        return reinterpret_cast<CharT*>(this + 1);
    }
    const CharT* data() const override {
        return reinterpret_cast<const CharT*>(this + 1);
    }
    size_t length() const override { return length_; }

 private:
    explicit ExternalResource(size_t length) : length_(length) {}
    size_t length_;
};

using OneByteResource = ExternalResource<v8::String::ExternalOneByteStringResource, char>;
using TwoByteResource = ExternalResource<v8::String::ExternalStringResource, uint16_t>;

}  // namespace

v8::Local<v8::String> NewExternalString(v8::Isolate* isolate, v8::Local<v8::Value> obj) {
    auto str = v8::Local<v8::String>::Cast(obj);
    int length = str->Length();
    if (length == 0) {
        return v8::String::Empty(isolate);
    }
    if (str->IsOneByte()) {
        auto* resource = OneByteResource::Create(static_cast<size_t>(length));
        WriteOneByte(isolate, str, reinterpret_cast<uint8_t*>(resource->writable_data()), length);
        return v8::String::NewExternalOneByte(isolate, resource).ToLocalChecked();
    }
    auto* resource = TwoByteResource::Create(static_cast<size_t>(length));
    WriteUtf16(isolate, str, resource->writable_data(), length);
    return v8::String::NewExternalTwoByte(isolate, resource).ToLocalChecked();
}

v8::Local<v8::String> NewStringInstanceForNewTaintedObject(v8::Isolate* isolate, v8::Local<v8::String> obj) {
    int len = obj->Length();
    if (len == 0) {
        return obj;
    }
    if (len == 1) {
        return NewExternalString(isolate, obj);
    }
    if (obj->IsOneByte()) {
        uint8_t stackBuf[512];
        if (len <= static_cast<int>(sizeof(stackBuf))) {
            WriteOneByte(isolate, obj, stackBuf, len);
            return v8::String::NewFromOneByte(
                    isolate, stackBuf, v8::NewStringType::kNormal, len).ToLocalChecked();
        }
        std::unique_ptr<uint8_t[]> heapBuf(new uint8_t[len]);
        WriteOneByte(isolate, obj, heapBuf.get(), len);
        return v8::String::NewFromOneByte(
                isolate, heapBuf.get(), v8::NewStringType::kNormal, len).ToLocalChecked();
    }
    uint16_t stackBuf[256];
    if (len <= static_cast<int>(sizeof(stackBuf) / sizeof(stackBuf[0]))) {
        WriteUtf16(isolate, obj, stackBuf, len);
        return v8::String::NewFromTwoByte(
                isolate, stackBuf, v8::NewStringType::kNormal, len).ToLocalChecked();
    }
    std::unique_ptr<uint16_t[]> heapBuf(new uint16_t[len]);
    WriteUtf16(isolate, obj, heapBuf.get(), len);
    return v8::String::NewFromTwoByte(
            isolate, heapBuf.get(), v8::NewStringType::kNormal, len).ToLocalChecked();
}
}  // namespace tainted
}  // namespace iast
