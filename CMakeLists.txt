cmake_minimum_required(VERSION 3.9)
cmake_policy(SET CMP0042 NEW)
set (CMAKE_CXX_STANDARD 20)
set (CMAKE_CXX_COMPILER clang++)

project(dd-native-iast-taint-tracking-js)

include_directories(${CMAKE_JS_INC})
include_directories($ENV{NVM_INC})

file(GLOB SOURCE_FILES
        "./src/**/*.cc")

add_library(${PROJECT_NAME} SHARED ${SOURCE_FILES} ${CMAKE_JS_SRC})
set_target_properties(${PROJECT_NAME} PROPERTIES PREFIX "" SUFFIX ".node")
add_definitions("-DNODE_VERSION_v18")
target_link_libraries(${PROJECT_NAME} ${CMAKE_JS_LIB})

