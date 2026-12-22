/**
* Unless explicitly stated otherwise all files in this repository are licensed under the Apache-2.0 License.
* This product includes software developed at Datadog (https://www.datadoghq.com/). Copyright 2022 Datadog, Inc.
**/
#ifndef SRC_CONTAINER_POOL_H_
#define SRC_CONTAINER_POOL_H_

#include <cstddef>
#include <cstdint>
#include <exception>
#include <iterator>
#include <memory>
#include <utility>

using std::size_t;

namespace iast {
namespace container {

class PoolBadAlloc : public std::exception {
};

template<class T, size_t N>
class Pool final {
 public:
    union Element {
        alignas(T) uint8_t storage[sizeof(T)];
        Element* next;
    };

    class iterator {
     public:
        using iterator_category = std::forward_iterator_tag;
        using difference_type   = size_t;
        using value_type        = Element*;
        using pointer           = Element**;
        using reference         = Element&;

        iterator(pointer p, pointer end) : _ptr(p), _end(end) {}
        T* operator *() const { return *_ptr ? reinterpret_cast<T*>(&(*_ptr)->storage) : nullptr; }
        T* operator ->() { return **this; }
        iterator& operator ++() {
            do {
                _ptr++;
            } while ((_ptr < _end) && !*_ptr);
            return *this;
        }
        friend bool operator ==(const iterator& a, const iterator& b) { return a._ptr == b._ptr; }
        friend bool operator !=(const iterator& a, const iterator& b) { return a._ptr != b._ptr; }

     private:
        pointer _ptr;
        pointer _end;
    };

    Pool() {
        _used[0] = nullptr;
    }

    Pool(const Pool&) = delete;
    Pool(Pool&&) = delete;
    ~Pool() {
        Clear();
    }

    void Clear() {
        for (size_t i = 0; i < _highWater; ++i) {
            if (_used[i]) {
                auto p = reinterpret_cast<T*>(&_pool[i].storage);
                _used[i] = nullptr;
                p->~T();
            }
        }
        _highWater = 0;
        _freeList = nullptr;
    }

    template<class ...Args>
    T* Pop(Args&& ...args) {
        Element* element;
        if (_freeList != nullptr) {
            element = _freeList;
            _freeList = element->next;
        } else if (_highWater < N) {
            element = &_pool[_highWater];
            _used[++_highWater] = nullptr;
        } else {
            throw PoolBadAlloc();
        }

        T* obj = new (&element->storage) T(std::forward<Args>(args)...);
        _used[element - &_pool[0]] = element;
        return obj;
    }

    void Push(T* p) noexcept {
        if (p == nullptr) {
            return;
        }

        auto element = reinterpret_cast<Element*>(p);
        if (element < &_pool[0] || element >= &_pool[_highWater]) {
            return;
        }

        size_t idx = static_cast<size_t>(element - &_pool[0]);
        if (_used[idx] != element) {
            return;
        }

        p->~T();
        element->next = _freeList;
        _freeList = element;
        _used[idx] = nullptr;
    }

    iterator begin() {
        auto first = &_used[0];
        auto last = &_used[_highWater];
        while (first < last && !*first) {
            first++;
        }
        return iterator(first, last);
    }

    iterator end() {
        return iterator(&_used[_highWater], &_used[_highWater]);
    }

    Pool& operator =(const Pool&) = delete;

    Pool& operator =(Pool&& other) noexcept {
        if (this == &other) {
            return *this;
        }

        Clear();
        _pool = std::move(other._pool);
        _used = std::move(other._used);
        _freeList = other._freeList;
        _highWater = other._highWater;

        other._freeList = nullptr;
        other._highWater = 0;
        return *this;
    }

 private:
    std::unique_ptr<Element[]> _pool{new Element[N]};
    std::unique_ptr<Element*[]> _used{new Element*[N + 1]};
    Element* _freeList = nullptr;
    size_t _highWater = 0;
};

}  // namespace container
}  // namespace iast
#endif  // SRC_CONTAINER_POOL_H_
