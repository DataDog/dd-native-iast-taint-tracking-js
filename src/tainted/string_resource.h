/**
* Unless explicitly stated otherwise all files in this repository are licensed under the Apache-2.0 License.
* This product includes software developed at Datadog (https://www.datadoghq.com/). Copyright 2022 Datadog, Inc.
**/
#ifndef SRC_TAINTED_STRING_RESOURCE_H_
#define SRC_TAINTED_STRING_RESOURCE_H_
#include <node.h>

namespace iast {
namespace tainted {
v8::Local<v8::String> NewExternalString(v8::Isolate* isolate, v8::Local<v8::Value> obj);
v8::Local<v8::String> NewStringInstanceForNewTaintedObject(v8::Isolate* isolate, v8::Local<v8::String> obj);
}  // namespace tainted
}  // namespace iast
#endif  // SRC_TAINTED_STRING_RESOURCE_H_

