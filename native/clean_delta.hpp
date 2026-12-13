#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <system_error>
#include <vector>

namespace clean_delta {
namespace detail {

using std::uint8_t;
using std::uint32_t;
constexpr std::size_t max_bytes = 8 * 1024 * 1024;
constexpr uint32_t seed = 2166136261u;

inline bool valid(int w, int h, std::size_t bytes) {
    return w > 0 && h > 0 && w <= 40000000 / h &&
           bytes == std::size_t(w) * h * 3;
}

inline uint32_t hash(uint32_t value, const uint8_t* data, std::size_t size) {
    for (std::size_t i = 0; i < size; ++i)
        value = (value ^ data[i]) * 16777619u;
    return value;
}

inline uint32_t decode(const uint8_t* p) {
    return uint32_t(p[0]) | (uint32_t(p[1]) << 8) |
           (uint32_t(p[2]) << 16) | (uint32_t(p[3]) << 24);
}

// Reserve a private staging directory so a stale temp file cannot be truncated.
struct Staging {
    std::filesystem::path dir, file;
    bool owned = false;

    ~Staging() {
        if (!owned) return;
        std::error_code ec;
        std::filesystem::remove(file, ec);
        std::filesystem::remove(dir, ec);
    }
};

} // namespace detail

inline bool save(const std::filesystem::path& folder, int w, int h,
                 const std::vector<std::uint8_t>& original,
                 const std::vector<std::uint8_t>& cleaned) noexcept {
    try {
        if (!detail::valid(w, h, original.size()) || cleaned.size() != original.size())
            return false;
        const auto png = folder / "original.png";
        if (!std::filesystem::is_regular_file(png)) return false;
        const auto size = std::filesystem::file_size(png);
        if (size <= 16) return false;
        std::size_t remaining = (size > detail::max_bytes ? detail::max_bytes :
                                 static_cast<std::size_t>(size - 1)) - 16;

        detail::Staging tmp;
        tmp.dir = folder / (".cleaned.delta." + std::to_string(
            std::chrono::steady_clock::now().time_since_epoch().count()));
        tmp.file = tmp.dir / "cleaned.delta";
        tmp.owned = std::filesystem::create_directory(tmp.dir);
        if (!tmp.owned) return false;

        std::ofstream out;
        out.exceptions(std::ios::failbit | std::ios::badbit);
        out.open(tmp.file, std::ios::binary);
        auto checksum = detail::seed;
        auto write = [&](const std::uint8_t* p, std::size_t n) {
            out.write(reinterpret_cast<const char*>(p), n);
            checksum = detail::hash(checksum, p, n);
        };
        auto word = [&](std::uint32_t v) {
            std::uint8_t bytes[4];
            for (unsigned i = 0; i < 4; ++i)
                bytes[i] = static_cast<std::uint8_t>(v >> (8 * i));
            write(bytes, 4);
        };
        const std::uint8_t magic[] = {'M', 'C', 'D', '1'};
        write(magic, 4);
        word(w);
        word(h);
        const auto changed = [&](std::size_t offset) {
            return std::memcmp(original.data() + offset, cleaned.data() + offset, 3) != 0;
        };
        for (std::size_t pos = 0; pos < cleaned.size();) {
            if (!changed(pos)) {
                pos += 3;
                continue;
            }
            if (remaining < 11) return false;
            remaining -= 8;
            const auto start = pos;
            do {
                if (remaining < 3) return false;
                remaining -= 3;
                pos += 3;
            } while (pos < cleaned.size() && changed(pos));
            word(static_cast<std::uint32_t>(start / 3));
            word(static_cast<std::uint32_t>((pos - start) / 3));
            write(cleaned.data() + start, pos - start);
        }
        word(checksum);
        out.close();
        std::filesystem::rename(tmp.file, folder / "cleaned.delta");
        return true;
    } catch (...) {
        return false;
    }
}

inline void apply(const std::filesystem::path& folder, int w, int h,
                  std::vector<std::uint8_t>& rgb) {
    if (!detail::valid(w, h, rgb.size()))
        throw std::invalid_argument("Invalid RGB dimensions for cleaned.delta");
    const auto path = folder / "cleaned.delta";
    const auto size = std::filesystem::file_size(path);
    if (size < 16 || size > detail::max_bytes)
        throw std::runtime_error("Invalid cleaned.delta size");
    std::vector<std::uint8_t> data(static_cast<std::size_t>(size));
    std::ifstream in(path, std::ios::binary);
    if (!in.read(reinterpret_cast<char*>(data.data()), data.size()) ||
        in.peek() != std::char_traits<char>::eof() || in.bad())
        throw std::runtime_error("Cannot read cleaned.delta");

    const auto* end = data.data() + data.size() - 4;
    if (std::memcmp(data.data(), "MCD1", 4) != 0 ||
        detail::decode(data.data() + 4) != static_cast<std::uint32_t>(w) ||
        detail::decode(data.data() + 8) != static_cast<std::uint32_t>(h) ||
        detail::decode(end) != detail::hash(detail::seed, data.data(), data.size() - 4))
        throw std::runtime_error("Invalid cleaned.delta header or checksum");

    // Validate the entire snapshot before touching RGB, without copying the image.
    const auto pixels = rgb.size() / 3;
    for (int pass = 0; pass < 2; ++pass) {
        std::size_t previous_end = 0;
        const auto* p = data.data() + 12;
        while (p < end) {
            if (end - p < 8) throw std::runtime_error("Truncated cleaned.delta run");
            const std::size_t start = detail::decode(p);
            const std::size_t count = detail::decode(p + 4);
            p += 8;
            if (start < previous_end || start >= pixels || !count ||
                count > pixels - start || count > static_cast<std::size_t>(end - p) / 3)
                throw std::runtime_error("Invalid cleaned.delta run");
            if (pass) std::memcpy(rgb.data() + start * 3, p, count * 3);
            previous_end = start + count;
            p += count * 3;
        }
    }
}

} // namespace clean_delta
